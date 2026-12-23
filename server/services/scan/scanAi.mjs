// server/services/scan/scanAi.mjs
//
// Meldezettel-Scan mit KI: die Handschrift-Ausschnitte eines eingelesenen Zettels mit einem Vision-Modell lesen.
// Aufgabe „scan“ der KI-Modell-Verwaltung (Modell, Parameter und Ollama-Server – lokal oder zweiter KI-Rechner).
// Das Ergebnis ist nur ein Vorschlag im Formular; die Meldestelle prüft und speichert selbst.
// Läuft im Hauptserver (nicht im Chatbot-Prozess) und unabhängig davon, ob der Chatbot gestartet ist.
// Immer nur ein Zettel gleichzeitig, damit das Vision-Modell nicht mit sich selbst um die GPU konkurriert.
import { createHash } from "node:crypto";
import { JobQueue } from "../../utils/jobQueue.js";
import { longWaitDispatcher } from "../../utils/longWaitDispatcher.mjs";
import { decodeImage, encodePng, inkMask, paperLevel, resizeGray } from "./imageOps.mjs";

const MAX_TEXT = 2000;
// Ausschnitte für das Vision-Modell höchstens so groß (Pixel, längere Seite): Bildtokens wachsen mit der Fläche –
// ein Informationsfeld mit 200 dpi (ca. 1500 × 800 px) füllt sonst fast den ganzen Kontext und kostet viel Zeit.
export const AI_MAX_IMAGE_PX = 1024;
// Schrifthöhe, auf die kleine Ausschnitte vergrößert werden (kurze Felder wie Datum: Ziffern gut erkennbar)
const AI_MIN_HEIGHT_PX = 96;
const AI_MARGIN_PX = 16;
const MAX_LINE_ATTEMPTS = 8;

/**
 * Ausschnitt für die KI aufbereiten (die Anzeige für die Meldestelle bleibt unverändert):
 *  1. auf den beschriebenen Bereich zuschneiden – im großen Informationsfeld steht die Schrift oft nur oben,
 *     der leere Rest macht sie beim Verkleinern unnötig klein
 *  2. Kontrast spreizen: Papier weiß, Tinte dunkel (heller Kugelschreiber, graues Fotopapier)
 *  3. Größe: längere Seite ≤ AI_MAX_IMAGE_PX, kurze Felder auf mindestens AI_MIN_HEIGHT_PX Höhe
 */
export function prepareImageForAi(png, maxPx = AI_MAX_IMAGE_PX, sensitive = false) {
  let img;
  try { img = decodeImage(png); } catch { return png; }
  if (!img.w || !img.h) return png;
  const bg = paperLevel(img), ink = inkMask(img, bg);
  // Zweiter Durchgang: schwache Striche einbeziehen, die im normalen Tintenmasken-Schwellwert fehlen.
  if (sensitive) for (let i = 0; i < ink.length; i++) {
    if (bg[i] - img.data[i] >= Math.max(9, bg[i] * 0.045)) ink[i] = 1;
  }
  // Gedruckten Feldrahmen und Tabellenlinien nicht mitzählen: schmaler Rand und lange gerade Linien
  // (Zeile bzw. Spalte zu mehr als der Hälfte dunkel) werden ausgeblendet
  const edge = Math.max(4, Math.round(Math.min(img.w, img.h) * 0.015));
  const lineRow = new Uint8Array(img.h), lineCol = new Uint8Array(img.w);
  for (let y = 0; y < img.h; y++) { let c = 0; for (let x = 0; x < img.w; x++) c += ink[y * img.w + x]; lineRow[y] = c > img.w * 0.5 ? 1 : 0; }
  for (let x = 0; x < img.w; x++) { let c = 0; for (let y = 0; y < img.h; y++) c += ink[y * img.w + x]; lineCol[x] = c > img.h * 0.5 ? 1 : 0; }
  const rows = new Uint32Array(img.h), cols = new Uint32Array(img.w), ratioHist = new Uint32Array(256);
  let inkCount = 0;
  for (let y = edge; y < img.h - edge; y++) {
    if (lineRow[y] || lineRow[y - 1] || lineRow[y + 1]) continue;
    for (let x = edge; x < img.w - edge; x++) {
      if (lineCol[x] || lineCol[x - 1] || lineCol[x + 1]) continue;
      const i = y * img.w + x;
      if (!ink[i]) continue;
      rows[y]++; cols[x]++; inkCount++;
      ratioHist[Math.min(255, Math.round((img.data[i] / Math.max(1, bg[i])) * 255))]++;
    }
  }
  // beschriebener Bereich: Zeilen/Spalten mit mindestens 2 Tintenpixeln (einzelne Staubpunkte zählen nicht)
  const first = (arr) => arr.findIndex((v) => v >= 2), last = (arr) => arr.length - 1 - [...arr].reverse().findIndex((v) => v >= 2);
  let x0 = 0, y0 = 0, x1 = img.w - 1, y1 = img.h - 1;
  if (first(rows) >= 0 && first(cols) >= 0) {
    x0 = Math.max(0, first(cols) - AI_MARGIN_PX); x1 = Math.min(img.w - 1, last(cols) + AI_MARGIN_PX);
    y0 = Math.max(0, first(rows) - AI_MARGIN_PX); y1 = Math.min(img.h - 1, last(rows) + AI_MARGIN_PX);
  }
  // Kontrast relativ zum örtlichen Papier: Papier → weiß, kräftigste Tinte (5. Perzentil) → schwarz
  let inkRatio = 0.5;
  if (inkCount) { const k = Math.floor(inkCount * 0.05); let acc = 0; for (let v = 0; v < 256; v++) { acc += ratioHist[v]; if (acc > k) { inkRatio = v / 255; break; } } }
  inkRatio = Math.min(inkRatio, sensitive ? 0.92 : 0.85);
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const crop = { w, h, data: new Uint8Array(w * h) };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y + y0) * img.w + x + x0;
      const r = img.data[i] / Math.max(1, bg[i]);
      // Rahmen am Feldrand ausblenden; keine Linien im Inneren der Handschrift entfernen.
      const sy = y + y0, sx = x + x0;
      const border = (sy < edge * 2 || sy >= img.h - edge * 2) && lineRow[sy]
        || (sx < edge * 2 || sx >= img.w - edge * 2) && lineCol[sx];
      const contrast = Math.max(0, Math.min(1, (r - inkRatio) / (1 - inkRatio)));
      crop.data[y * w + x] = border ? 255 : Math.round((sensitive ? contrast ** 1.6 : contrast) * 255);
    }
  }
  let scale = Math.min(1, maxPx / Math.max(w, h));
  if (h * scale < AI_MIN_HEIGHT_PX) scale = Math.min(AI_MIN_HEIGHT_PX / h, maxPx / Math.max(w, h));
  const out = Math.abs(scale - 1) < 0.01 ? crop : resizeGray(crop, w * scale, h * scale);
  return encodePng(out);
}

/**
 * Nur klar getrennte Schriftzeilen des aufbereiteten Meldungstexts ausschneiden.
 * Kleine Lücken (Punkte/Oberlängen) verbinden; bei uneindeutiger Segmentierung
 * bleibt die Gesamterkennung maßgeblich. Alle Ausschnitte in Leserichtung.
 */
function informationLineBands(png) {
  let img;
  try { img = decodeImage(png); } catch { return { lines: [] }; }
  const { w, h, data } = img;
  const edge = Math.max(3, Math.round(Math.min(w, h) * 0.02));
  const rows = new Uint32Array(h);
  for (let y = edge; y < h - edge; y++) {
    let count = 0;
    for (let x = edge; x < w - edge; x++) if (data[y * w + x] < 205) count++;
    if (count < w * 0.55) rows[y] = count;
  }
  const groups = [];
  const gap = Math.max(5, Math.round(w * 0.012));
  for (let y = edge; y < h - edge; y++) {
    if (rows[y] < 3) continue;
    const prev = groups.at(-1);
    if (prev && y - prev.end <= gap) { prev.end = y; prev.ink += rows[y]; }
    else groups.push({ start: y, end: y, ink: rows[y] });
  }
  const lines = groups.filter(g => g.end - g.start >= 5 && g.ink >= 30);
  // Kleine isolierte Striche nicht stillschweigend verwerfen, wenn sie nicht
  // zu einer Schriftzeile gehören könnten: dann ist die Trennung unsicher.
  if (lines.length < 2 || lines.length > MAX_LINE_ATTEMPTS ||
      groups.some(g => !lines.includes(g) && g.ink >= 15)) return { lines: [] };
  return { img, lines };
}

function encodeInformationLines({ img, lines }) {
  if (!lines.length) return [];
  const { w, h, data } = img;
  return lines.map((g, i) => {
    const top = Math.max(i ? Math.floor((lines[i - 1].end + g.start) / 2) + 1 : 0, g.start - AI_MARGIN_PX);
    const bottom = Math.min(i + 1 < lines.length ? Math.floor((g.end + lines[i + 1].start) / 2) : h - 1, g.end + AI_MARGIN_PX);
    const crop = { w, h: bottom - top + 1, data: data.slice(top * w, (bottom + 1) * w) };
    return prepareImageForAi(encodePng(crop), AI_MAX_IMAGE_PX, true);
  });
}

export const informationLineImages = png => encodeInformationLines(informationLineBands(png));

/** @deprecated Name bis 12/2026 – heute prepareImageForAi */
export const limitImageForAi = prepareImageForAi;

// Hinweise je Feld: Format bzw. erwartete Inhalte (verbessert die Treffsicherheit bei kurzen Feldern deutlich)
const FIELD_HINTS = {
  datum: "Ein Datum. Antworte im Format TT.MM.JJJJ.",
  zeit: "Eine Uhrzeit. Antworte im Format HH:MM.",
  zu: "Eine Protokollnummer, auf die sich die Meldung bezieht (nur Ziffern).",
  anvon: "Absender oder Empfänger, z. B. eine Feuerwehr, Behörde, Person oder Stabsstelle.",
  kanal: "Übermittlungskanal, z. B. Funk, Telefon, E-Mail, Bote, mit Kanal- oder Rufnummer.",
  information: "Ein handschriftlicher Meldungstext. Lies alle Zeilen in Reihenfolge, erhalte Nummerierung und Zeilenumbrüche, auch bei Schreibschrift.",
  informationAddition: "Nur die handschriftliche Ergänzung unter dem gedruckten Meldungstext. Lies alle Zeilen in Reihenfolge und erhalte die Zeilenumbrüche.",
  rueckmeldung1: "Eine kurze Rückmeldung zu einer Meldung.",
  ergehtAnText: "Ein externer Empfänger (Organisation oder Person).",
};
const ROLE_HINT = "Eine verantwortliche Stelle, meist eine Abkürzung wie S1, S2, S3, S4, S5, S6, LtStb, EL oder MS, oder ein Name.";
const hintFor = (key) => FIELD_HINTS[key]
  || (/^m\d\.massnahme$/.test(key) ? "Eine Maßnahme (kurzer Auftrag)." : /^m\d\.verantwortlich$/.test(key) ? ROLE_HINT : "Handschriftlicher Text.");

const SYSTEM_PROMPT = [
  "Du liest handschriftliche Einträge auf Meldezetteln eines Feuerwehr-Stabes in Österreich.",
  "Gib ausschließlich den geschriebenen Text wieder – genau so, wie er dasteht, ohne Zusammenfassung oder Korrektur.",
  "Nichts erfinden, nichts ergänzen, nichts erklären, keine Anführungszeichen.",
  "Auch sehr helle oder teilweise leserliche Handschrift ablesen. Unleserliche Stellen markierst du mit [?]. Nur bei tatsächlich leerem Feld antworte mit LEER.",
].join(" ");

// Benchmark identity follows the actual production prompt for this field.
export function scanPromptVersion(key){
  return "scan-"+createHash("sha256").update(JSON.stringify([SYSTEM_PROMPT,`Feld: ${hintFor(key)} Was steht im Bild?`])).digest("hex");
}
export function isScanBenchmarkField(key){
  return typeof key==="string"&&(Object.hasOwn(FIELD_HINTS,key)||/^m[0-4]\.(massnahme|verantwortlich)$/.test(key));
}

/** Antwort des Modells bereinigen und bei Datum/Uhrzeit vereinheitlichen */
export function cleanTranscription(key, raw) {
  let text = String(raw ?? "").replace(/\r/g, "").trim();
  text = text.replace(/^```[a-z]*\n?|```$/g, "").trim();
  text = text.replace(/^(text|antwort|transkription)\s*:\s*/i, "").replace(/^["„“'«»]+|["„“'«»]+$/g, "").trim();
  if (!text || /^(?:leer|unleserlich|nicht (?:lesbar|erkennbar)|keine handschrift)[.!]?$/i.test(text)) return "";
  if (key === "datum") {
    const m = /(\d{1,2})(?:\s*[./-]\s*|\s+)(\d{1,2})(?:\s*[./-]\s*|\s+)(\d{2,4})/.exec(text);
    if (m) {
      const year = m[3].length === 2 ? `20${m[3]}` : m[3];
      const day = +m[1], month = +m[2];
      const date = new Date(Date.UTC(+year, month - 1, day));
      if (year.length === 4 && date.getUTCFullYear() === +year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day)
        return `${m[1].padStart(2, "0")}.${m[2].padStart(2, "0")}.${year}`;
    }
    return "";
  }
  if (key === "zeit") {
    const m = /(\d{1,2})\s*[:.h]\s*(\d{2})/.exec(text) || /^(\d{2})(\d{2})$/.exec(text);
    if (m && +m[1] < 24 && +m[2] < 60) return `${m[1].padStart(2, "0")}:${m[2]}`;
    return "";
  }
  if (key === "nr") return ""; // Die neue Protokollnummer wird ausschließlich serverseitig vergeben.
  if (key === "zu") {
    const m = /\d{1,9}/.exec(text);
    return m ? m[0] : "";
  }
  return text.slice(0, MAX_TEXT);
}

// Modellnamen vergleichbar machen ("modell" = "modell:latest")
const modelKey = (value) => {
  const name = String(value || "");
  return name.lastIndexOf(":") > name.lastIndexOf("/") ? name : `${name}:latest`;
};

export function createScanAi({ loadTaskConfig, localBaseUrl, fetchFn = fetch, logger = console, report = () => {}, exclusiveModelOnly = false, queue = new JobQueue({ concurrency: 1, maxQueue: 50 }) }) {
  let lastUse = null; // { baseUrl, model } – zum Entladen nach dem letzten Zettel

  async function unload(baseUrl, model) {
    const res = await fetchFn(`${baseUrl}/api/generate`, {
      method: "POST", signal: AbortSignal.timeout(15000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, keep_alive: 0 }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  }

  /**
   * Grafikspeicher für das Vision-Modell freimachen: alle anderen auf diesem Ollama-Server geladenen Modelle
   * (Chat, Lageanalyse, Embeddings) entladen. Der Scan hat Vorrang; die anderen Modelle lädt Ollama bei der
   * nächsten Anfrage selbst wieder. Ohne das legt Ollama das Vision-Modell neben dem Chat-Modell teilweise auf die
   * CPU (8 GB VRAM) – dann dauert ein Feld Minuten.
   */
  async function freeVram(baseUrl, model) {
    try {
      const res = await fetchFn(`${baseUrl}/api/ps`, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) {
        if(exclusiveModelOnly)throw Error("Ollama-Speicherstatus nicht verfügbar");
        return;
      }
      const data = await res.json().catch(() => ({}));
      if(exclusiveModelOnly&&(!Array.isArray(data.models)||data.models.some(m=>!m||typeof(m.name||m.model)!=="string"||!(m.name||m.model).trim())))throw Error("Ollama-Speicherstatus nicht verfügbar");
      const others = (Array.isArray(data.models) ? data.models : [])
        .map((m) => m.name || m.model).filter((name) => name && modelKey(name) !== modelKey(model));
      if(exclusiveModelOnly&&others.length)throw Error("Andere Modelle auf dem Benchmark-Server geladen");
      for (const name of others) {
        try {
          await unload(baseUrl, name);
          logger.info?.("[scan-ki]", "Modell entladen (Vorrang Scan)", name);
        } catch (err) {
          logger.warn?.("[scan-ki]", "Entladen fehlgeschlagen", name, err?.message || err);
        }
      }
    } catch (err) {
      if(exclusiveModelOnly)throw err;
      logger.warn?.("[scan-ki]", "Geladene Modelle nicht abfragbar", err?.message || err);
    }
  }

  async function transcribeField({ baseUrl, task, key, png, think, strategy, deadline }) {
    const controller = new AbortController();
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error("Zeitüberschreitung des Vision-Modells");
    const started = Date.now();
    let outcome = "error";
    let tokens;
    const timer = setTimeout(() => controller.abort(), remaining);
    try {
      const res = await fetchFn(`${baseUrl}/api/chat`, {
        method: "POST", signal: controller.signal, dispatcher: longWaitDispatcher(),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: task.model, stream: false,
          // Denkende Modelle (z. B. qwen3-vl) überlegen sonst vor jeder Antwort ausführlich – beim bloßen Ablesen
          // eines Feldes unnötig, kostet Minuten und verbraucht die Max-Tokens, bevor überhaupt Text kommt.
          // Deshalb aus, solange der Denkmodus der Aufgabe „Scan“ nicht im Adminpanel eingeschaltet ist.
          ...(think === undefined ? {} : { think }),
          options: {
            temperature: task.temperature ?? 0, num_ctx: task.numCtx, num_predict: task.maxTokens,
            top_p: task.topP, top_k: task.topK, repeat_penalty: task.repeatPenalty,
            ...(Number.isFinite(task.numGpu) ? { num_gpu: task.numGpu } : {}),
          },
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: `Feld: ${hintFor(key)} Was steht im Bild?`, images: [png.toString("base64")] },
          ],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || `Ollama HTTP ${res.status}`);
      if (think && data?.message?.thinking && !String(data.message.content || "").trim()) {
        throw new Error("Denkmodus ohne Antwort – Max Tokens der Aufgabe „Scan“ erhöhen oder Denkmodus ausschalten");
      }
      const text = cleanTranscription(key, data?.message?.content);
      tokens = data?.eval_count;
      outcome = data?.done_reason === "length" ? "truncated"
        : !text || !/[\p{L}\p{N}]/u.test(text) ? "unreadable" : "read";
      return { text, outcome };
    } catch (err) {
      if (err?.name === "AbortError") throw new Error("Zeitüberschreitung des Vision-Modells");
      throw err;
    } finally {
      clearTimeout(timer);
      // Keine Meldungsinhalte, Bilder, IDs oder Modellantworten protokollieren.
      try { report({ field: key, strategy, outcome, durationMs: Date.now() - started, count: tokens }); } catch { /* Diagnose darf den Scan nicht blockieren */ }
    }
  }

  async function recognizeField(args) {
    const deadline = Date.now() + (args.task.timeout || 180000);
    const primary = prepareImageForAi(args.png);
    const second = () => prepareImageForAi(args.png, AI_MAX_IMAGE_PX, true);
    const ask = (png, strategy) => transcribeField({ ...args, png, strategy, deadline });
    const longText = ["information", "informationAddition", "rueckmeldung1"].includes(args.key);
    const primaryBands = longText ? informationLineBands(primary) : { lines: [] };
    const complete = (result, lines) => result.outcome === "read" &&
      !result.text.includes("[?]") &&
      (lines.length < 2 || result.text.split(/\n+/).filter(t => t.trim()).length >= lines.length);
    const first = await ask(primary, "normal");
    if (complete(first, primaryBands.lines)) return first.text;
    const alternative = second();
    const alternativeBands = longText ? informationLineBands(alternative) : { lines: [] };
    const bands = alternativeBands.lines.length >= primaryBands.lines.length ? alternativeBands : primaryBands;
    let retry;
    try {
      retry = await ask(alternative, "sensitive");
    } catch (err) {
      // Bereits erkannten Text als Teilvorschlag behalten (z. B. Zeitüberschreitung im zweiten Versuch).
      if (first.outcome === "read") err.partial = first.text;
      throw err;
    }
    if (complete(retry, bands.lines)) return retry.text;
    const best = [first, retry].filter(r => r.outcome === "read")
      .sort((a, b) => b.text.length - a.text.length)[0]?.text;
    if (longText) {
      const lineImages = encodeInformationLines(bands);
      if (lineImages.length) {
        const results = [];
        for (const png of lineImages) {
          let line;
          try {
            line = await ask(png, "line");
          } catch (err) {
            // Gelesene Zeilen behalten, fehlende kenntlich machen; ist der Gesamttext länger, gilt dieser.
            const read = results.filter(t => t !== "[?]").join("\n");
            const lines = [...results, ...Array(lineImages.length - results.length).fill("[?]")].join("\n").slice(0, MAX_TEXT);
            const partial = read.length > (best?.length ?? 0) ? lines : best;
            if (partial) err.partial = partial;
            throw err;
          }
          results.push(line.outcome === "read" ? line.text : "[?]");
        }
        // Unleserliche Zeilen keinesfalls stillschweigend weglassen.
        if (results.every(t => !t.includes("[?]")) && results.join("\n").length <= MAX_TEXT) return results.join("\n");
        if (results.some(t => t !== "[?]")) {
          const err = new Error("Nicht alle Schriftzeilen erkannt – bitte mit dem Scan vergleichen");
          err.partial = results.join("\n").slice(0, MAX_TEXT);
          throw err;
        }
      }
    }
    const err = new Error("Keine vollständige Handschrift erkannt – bitte mit dem Scan vergleichen");
    if (best) err.partial = best;
    throw err;
  }

  /**
   * Alle Handschrift-Felder eines Scans lesen.
   * @param keys     Feldschlüssel mit Handschrift
   * @param readCrop async key → PNG-Buffer
   * @param onProgress async ({suggestions, done, total}) – Zwischenstände (Formular zeigt Vorschläge sofort)
   */
  async function transcribe({ keys, readCrop, onProgress = async () => {} }) {
    const task = await loadTaskConfig();
    const baseUrl = (task.baseUrl || localBaseUrl).replace(/\/+$/, "");
    const context = `Ollama ${task.server || "local"} (${baseUrl}), Modell ${task.model}`;
    const startedAt = Date.now();
    logger.info?.("[scan-ki]", "Start", context, "Felder:", keys.length);
    let think; // nur denkfähige Modelle bekommen die Angabe
    if (keys.length) {
      try {
        const res = await fetchFn(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(10000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!Array.isArray(data.models) || !data.models.some(m => modelKey(m.name || m.model) === modelKey(task.model))) {
          throw new Error("Modell nicht installiert");
        }
        const show = await fetchFn(`${baseUrl}/api/show`, {
          method: "POST", signal: AbortSignal.timeout(10000),
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model: task.model }),
        });
        if (!show.ok) throw new Error(`Modellprüfung HTTP ${show.status}`);
        const details = await show.json();
        // Ältere Ollama-Versionen liefern keine capabilities; dann den bisherigen Ablauf verwenden.
        if (Array.isArray(details.capabilities) && !details.capabilities.includes("vision")) {
          throw new Error("Modell unterstützt keine Bilder (Vision). Bitte ein Vision-Modell für Scan auswählen.");
        }
        if (Array.isArray(details.capabilities) && details.capabilities.includes("thinking")) think = task.think === true;
      } catch (err) {
        const error = `${context}: ${err?.message || String(err)}`;
        logger.warn?.("[scan-ki]", "Vorprüfung fehlgeschlagen", error);
        return { model: task.model, server: task.server || "local", suggestions: {}, failed: 1, error };
      }
    }
    const suggestions = {};
    let failed = 0, lastError = null;
    if (keys.length) lastUse = { baseUrl, model: task.model };
    for (const key of keys) {
      // vor jedem Feld: zwischenzeitlich (z. B. von der Lageanalyse) nachgeladene Modelle wieder entladen
      await freeVram(baseUrl, task.model);
      try {
        const text = await recognizeField({ baseUrl, task, key, png: await readCrop(key), think });
        suggestions[key] = { text };
      } catch (err) {
        failed++; lastError = `${context}: ${err?.message || String(err)}`;
        logger.warn?.("[scan-ki]", "Feld fehlgeschlagen", context, key);
        suggestions[key] = { text: err.partial || "", error: lastError };
        // Server nicht erreichbar/Modell fehlt: restliche Felder nicht mehr versuchen
        if (/ECONNREFUSED|fetch failed|not found|nicht gefunden|Zeitüberschreitung/i.test(lastError)) {
          await onProgress({ suggestions, done: Object.keys(suggestions).length, total: keys.length });
          break;
        }
      }
      await onProgress({ suggestions, done: Object.keys(suggestions).length, total: keys.length });
    }
    logger.info?.("[scan-ki]", "Ende", context, "Dauer ms:", Date.now() - startedAt, "Fehler:", failed);
    return { model: task.model, server: task.server || "local", suggestions, failed, error: failed ? lastError : null };
  }

  /**
   * In die Warteschlange stellen (ein Zettel nach dem anderen). Nach dem letzten Zettel wird das Vision-Modell
   * entladen, damit Chat und Lageanalyse den Grafikspeicher sofort zurückbekommen (sonst hält Ollama es bis zu
   * OLLAMA_KEEP_ALIVE = 30 min).
   */
  function enqueue(work) {
    return queue.push(async () => {
      try {
        return await work();
      } finally {
        const { running, waiting } = queue.stats;
        if (lastUse && running <= 1 && waiting === 0) {
          const { baseUrl, model } = lastUse;
          lastUse = null;
          await unload(baseUrl, model)
            .then(() => logger.info?.("[scan-ki]", "Vision-Modell entladen (Warteschlange leer)", model))
            .catch((err) => logger.warn?.("[scan-ki]", "Vision-Modell nicht entladen", model, err?.message || err));
        }
      }
    }).catch((err) => { logger.warn?.("[scan-ki]", err?.message || err); throw err; });
  }

  /**
   * Für den Chatbot (GPU-Vorrang): laufen oder warten Scan-Aufträge, und welches Modell auf welchem Ollama-Server
   * nutzt der Scan? Der Chatbot wartet mit seinen Anfragen, solange busy, und entlädt danach das Scan-Modell.
   */
  async function status() {
    const { running, waiting } = queue.stats;
    let task = null;
    try { task = await loadTaskConfig(); } catch { /* Konfiguration nicht lesbar: nur busy melden */ }
    return {
      busy: running + waiting > 0,
      model: task?.model || null,
      baseUrl: (task?.baseUrl || localBaseUrl || "").replace(/\/+$/, "") || null,
    };
  }

  return Object.freeze({ transcribe, enqueue, status, stats: () => queue.stats });
}
