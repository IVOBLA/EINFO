// server/services/scan/scanAi.mjs
//
// Meldezettel-Scan mit KI: die Handschrift-Ausschnitte eines eingelesenen Zettels mit einem Vision-Modell lesen.
// Aufgabe „scan“ der KI-Modell-Verwaltung (Modell, Parameter und Ollama-Server – lokal oder zweiter KI-Rechner).
// Das Ergebnis ist nur ein Vorschlag im Formular; die Meldestelle prüft und speichert selbst.
// Läuft im Hauptserver (nicht im Chatbot-Prozess) und unabhängig davon, ob der Chatbot gestartet ist.
// Immer nur ein Zettel gleichzeitig, damit das Vision-Modell nicht mit sich selbst um die GPU konkurriert.
import { JobQueue } from "../../utils/jobQueue.js";
import { decodeImage, encodePng, inkMask, paperLevel, resizeGray } from "./imageOps.mjs";

const MAX_TEXT = 2000;
// Ausschnitte für das Vision-Modell höchstens so groß (Pixel, längere Seite): Bildtokens wachsen mit der Fläche –
// ein Informationsfeld mit 200 dpi (ca. 1500 × 800 px) füllt sonst fast den ganzen Kontext und kostet viel Zeit.
export const AI_MAX_IMAGE_PX = 1024;
// Schrifthöhe, auf die kleine Ausschnitte vergrößert werden (kurze Felder wie Datum: Ziffern gut erkennbar)
const AI_MIN_HEIGHT_PX = 96;
const AI_MARGIN_PX = 16;

/**
 * Ausschnitt für die KI aufbereiten (die Anzeige für die Meldestelle bleibt unverändert):
 *  1. auf den beschriebenen Bereich zuschneiden – im großen Informationsfeld steht die Schrift oft nur oben,
 *     der leere Rest macht sie beim Verkleinern unnötig klein
 *  2. Kontrast spreizen: Papier weiß, Tinte dunkel (heller Kugelschreiber, graues Fotopapier)
 *  3. Größe: längere Seite ≤ AI_MAX_IMAGE_PX, kurze Felder auf mindestens AI_MIN_HEIGHT_PX Höhe
 */
export function prepareImageForAi(png, maxPx = AI_MAX_IMAGE_PX) {
  let img;
  try { img = decodeImage(png); } catch { return png; }
  if (!img.w || !img.h) return png;
  const bg = paperLevel(img), ink = inkMask(img, bg);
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
  inkRatio = Math.min(inkRatio, 0.85);
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const crop = { w, h, data: new Uint8Array(w * h) };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y + y0) * img.w + x + x0;
      const r = img.data[i] / Math.max(1, bg[i]);
      crop.data[y * w + x] = Math.max(0, Math.min(255, Math.round(((r - inkRatio) / (1 - inkRatio)) * 255)));
    }
  }
  let scale = Math.min(1, maxPx / Math.max(w, h));
  if (h * scale < AI_MIN_HEIGHT_PX) scale = Math.min(AI_MIN_HEIGHT_PX / h, maxPx / Math.max(w, h));
  const out = Math.abs(scale - 1) < 0.01 ? crop : resizeGray(crop, w * scale, h * scale);
  return encodePng(out);
}

/** @deprecated Name bis 12/2026 – heute prepareImageForAi */
export const limitImageForAi = prepareImageForAi;

// Hinweise je Feld: Format bzw. erwartete Inhalte (verbessert die Treffsicherheit bei kurzen Feldern deutlich)
const FIELD_HINTS = {
  datum: "Ein Datum. Antworte im Format TT.MM.JJJJ.",
  zeit: "Eine Uhrzeit. Antworte im Format HH:MM.",
  nr: "Eine Protokollnummer (nur Ziffern).",
  zu: "Eine Protokollnummer, auf die sich die Meldung bezieht (nur Ziffern).",
  anvon: "Absender oder Empfänger, z. B. eine Feuerwehr, Behörde, Person oder Stabsstelle.",
  kanal: "Übermittlungskanal, z. B. Funk, Telefon, E-Mail, Bote, mit Kanal- oder Rufnummer.",
  information: "Ein Meldungstext einer Feuerwehr-Einsatzleitung (mehrere Zeilen möglich).",
  rueckmeldung1: "Eine kurze Rückmeldung zu einer Meldung.",
  ergehtAnText: "Ein externer Empfänger (Organisation oder Person).",
};
const ROLE_HINT = "Eine verantwortliche Stelle, meist eine Abkürzung wie S1, S2, S3, S4, S5, S6, LtStb, EL oder MS, oder ein Name.";
const hintFor = (key) => FIELD_HINTS[key]
  || (/^m\d\.massnahme$/.test(key) ? "Eine Maßnahme (kurzer Auftrag)." : /^m\d\.verantwortlich$/.test(key) ? ROLE_HINT : "Handschriftlicher Text.");

const SYSTEM_PROMPT = [
  "Du liest handschriftliche Einträge auf Meldezetteln eines Feuerwehr-Stabes in Österreich.",
  "Gib ausschließlich den geschriebenen Text wieder – genau so, wie er dasteht, in deutscher Rechtschreibung.",
  "Nichts erfinden, nichts ergänzen, nichts erklären, keine Anführungszeichen.",
  "Unleserliche Stellen markierst du mit [?]. Ist das Feld leer oder nur durchgestrichen, antworte mit LEER.",
].join(" ");

/** Antwort des Modells bereinigen und bei Datum/Uhrzeit vereinheitlichen */
export function cleanTranscription(key, raw) {
  let text = String(raw ?? "").replace(/\r/g, "").trim();
  text = text.replace(/^```[a-z]*\n?|```$/g, "").trim();
  text = text.replace(/^(text|antwort|transkription)\s*:\s*/i, "").replace(/^["„“'«»]+|["„“'«»]+$/g, "").trim();
  if (!text || /^leer\.?$/i.test(text)) return "";
  if (key === "datum") {
    const m = /(\d{1,2})\s*[./-]\s*(\d{1,2})\s*[./-]\s*(\d{2,4})/.exec(text);
    if (m) {
      const year = m[3].length === 2 ? `20${m[3]}` : m[3];
      return `${m[1].padStart(2, "0")}.${m[2].padStart(2, "0")}.${year}`;
    }
  }
  if (key === "zeit") {
    const m = /(\d{1,2})\s*[:.h]\s*(\d{2})/.exec(text) || /^(\d{2})(\d{2})$/.exec(text);
    if (m) return `${m[1].padStart(2, "0")}:${m[2]}`;
  }
  if (key === "nr" || key === "zu") {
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

export function createScanAi({ loadTaskConfig, localBaseUrl, fetchFn = fetch, logger = console, queue = new JobQueue({ concurrency: 1, maxQueue: 50 }) }) {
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
      if (!res.ok) return;
      const data = await res.json().catch(() => ({}));
      const others = (Array.isArray(data.models) ? data.models : [])
        .map((m) => m.name || m.model).filter((name) => name && modelKey(name) !== modelKey(model));
      for (const name of others) {
        try {
          await unload(baseUrl, name);
          logger.info?.("[scan-ki]", "Modell entladen (Vorrang Scan)", name);
        } catch (err) {
          logger.warn?.("[scan-ki]", "Entladen fehlgeschlagen", name, err?.message || err);
        }
      }
    } catch (err) {
      logger.warn?.("[scan-ki]", "Geladene Modelle nicht abfragbar", err?.message || err);
    }
  }

  async function transcribeField({ baseUrl, task, key, png, noThinking }) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), task.timeout || 180000);
    try {
      const res = await fetchFn(`${baseUrl}/api/chat`, {
        method: "POST", signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: task.model, stream: false,
          // Denkende Modelle (z. B. qwen3-vl) überlegen sonst vor jeder Antwort ausführlich – beim bloßen Ablesen
          // eines Feldes unnötig, kostet Minuten und verbraucht die Max-Tokens, bevor überhaupt Text kommt.
          ...(noThinking ? { think: false } : {}),
          options: {
            temperature: task.temperature ?? 0, num_ctx: task.numCtx, num_predict: task.maxTokens,
            top_p: task.topP, top_k: task.topK, repeat_penalty: task.repeatPenalty,
            ...(Number.isFinite(task.numGpu) ? { num_gpu: task.numGpu } : {}),
          },
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: `Feld: ${hintFor(key)} Was steht im Bild?`, images: [prepareImageForAi(png).toString("base64")] },
          ],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || `Ollama HTTP ${res.status}`);
      return cleanTranscription(key, data?.message?.content);
    } catch (err) {
      if (err?.name === "AbortError") throw new Error("Zeitüberschreitung des Vision-Modells");
      throw err;
    } finally {
      clearTimeout(timer);
    }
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
    let noThinking = false;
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
        noThinking = Array.isArray(details.capabilities) && details.capabilities.includes("thinking");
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
        const text = await transcribeField({ baseUrl, task, key, png: await readCrop(key), noThinking });
        suggestions[key] = { text };
      } catch (err) {
        failed++; lastError = `${context}: ${err?.message || String(err)}`;
        logger.warn?.("[scan-ki]", "Feld fehlgeschlagen", context, key);
        suggestions[key] = { text: "", error: lastError };
        // Server nicht erreichbar/Modell fehlt: restliche Felder nicht mehr versuchen
        if (/ECONNREFUSED|fetch failed|not found|nicht gefunden|Zeitüberschreitung/i.test(lastError)) break;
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
