// server/services/scan/scanAi.mjs
//
// Meldezettel-Scan mit KI: die Handschrift-Ausschnitte eines eingelesenen Zettels mit einem Vision-Modell lesen.
// Aufgabe „scan“ der KI-Modell-Verwaltung (Modell, Parameter und Ollama-Server – lokal oder zweiter KI-Rechner).
// Das Ergebnis ist nur ein Vorschlag im Formular; die Meldestelle prüft und speichert selbst.
// Läuft im Hauptserver (nicht im Chatbot-Prozess) und unabhängig davon, ob der Chatbot gestartet ist.
// Immer nur ein Zettel gleichzeitig, damit das Vision-Modell nicht mit sich selbst um die GPU konkurriert.
import { JobQueue } from "../../utils/jobQueue.js";
import { decodeImage, encodePng, downscale } from "./imageOps.mjs";

const MAX_TEXT = 2000;
// Ausschnitte für das Vision-Modell höchstens so groß (Pixel, längere Seite): Bildtokens wachsen mit der Fläche –
// ein Informationsfeld mit 200 dpi (ca. 1500 × 800 px) füllt sonst fast den ganzen Kontext und kostet viel Zeit.
export const AI_MAX_IMAGE_PX = 1024;

/** PNG für die KI verkleinern (ganzzahlig, Mittelwert), falls größer als maxPx */
export function limitImageForAi(png, maxPx = AI_MAX_IMAGE_PX) {
  try {
    const img = decodeImage(png);
    const factor = Math.ceil(Math.max(img.w, img.h) / maxPx);
    return factor > 1 ? encodePng(downscale(img, factor)) : png;
  } catch {
    return png;
  }
}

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

export function createScanAi({ loadTaskConfig, localBaseUrl, fetchFn = fetch, logger = console, queue = new JobQueue({ concurrency: 1, maxQueue: 50 }) }) {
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
            { role: "user", content: `Feld: ${hintFor(key)} Was steht im Bild?`, images: [limitImageForAi(png).toString("base64")] },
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
        const normalize = (value) => {
          const name = String(value || "");
          return name.lastIndexOf(":") > name.lastIndexOf("/") ? name : `${name}:latest`;
        };
        if (!Array.isArray(data.models) || !data.models.some(m => normalize(m.name || m.model) === normalize(task.model))) {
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
    for (const key of keys) {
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

  /** In die Warteschlange stellen (ein Zettel nach dem anderen) */
  function enqueue(work) {
    return queue.push(work).catch((err) => { logger.warn?.("[scan-ki]", err?.message || err); throw err; });
  }

  return Object.freeze({ transcribe, enqueue, stats: () => queue.stats });
}
