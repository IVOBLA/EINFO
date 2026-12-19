// chatbot/server/model_runtime.js
// Gemeinsame Angaben für alle Ollama-Anfragen: Denkmodus und die Optionen, von denen das geladene Modell abhängt.

import {optionsForThinking} from "../../server/utils/llmTaskConfig.mjs";
import { CONFIG } from "./config.js";
import { logError, logInfo } from "./logger.js";

/**
 * Optionen, bei denen Ollama das Modell neu lädt, sobald ein Wert von der vorherigen Anfrage abweicht.
 * Hilfsaufrufe auf dem Modell einer Aufgabe (Websuche-Entscheidung, Adressnamen) müssen deshalb dieselben
 * Werte schicken wie die Aufgabe selbst – sonst wird gemma4:26b (18 GB) bei jeder Lagefrage zweimal geladen.
 */
export function runnerOptions(taskConfig) {
  return {
    num_ctx: taskConfig?.numCtx || CONFIG.llmNumCtx,
    num_batch: CONFIG.llmNumBatch || 512,
    ...(Number.isFinite(taskConfig?.numGpu) ? { num_gpu: taskConfig.numGpu } : {})
  };
}

// Fähigkeiten je Server und Modell kurz merken; ein neu geladenes Modell wird nach spätestens 10 min erkannt
const CAPABILITY_TTL_MS = 10 * 60 * 1000;
const thinkingSupport = new Map();

async function supportsThinking(model, baseUrl) {
  const key = `${baseUrl}|${model}`;
  const known = thinkingSupport.get(key);
  if (known && Date.now() - known.at < CAPABILITY_TTL_MS) return known.supported;
  let supported = false;
  try {
    const res = await fetch(`${baseUrl}/api/show`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model }),
      signal: AbortSignal.timeout(10000)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const details = await res.json();
    supported = Array.isArray(details.capabilities) && details.capabilities.includes("thinking");
  } catch (err) {
    logError("Denkmodus: Modellfähigkeiten nicht abfragbar, Anfrage läuft ohne Denkmodus", { model, baseUrl, error: String(err) });
    return false; // nicht merken, damit die nächste Anfrage erneut prüft
  }
  thinkingSupport.set(key, { supported, at: Date.now() });
  if (!supported) logInfo("Denkmodus eingestellt, aber vom Modell nicht unterstützt – Anfragen laufen ohne", { model, baseUrl });
  return supported;
}

/**
 * Setzt das Feld "think" der Ollama-Anfrage (Denkmodus je Aufgabe, Adminpanel → KI-Modell-Verwaltung).
 * Immer ausdrücklich mitschicken: Fehlt das Feld, überlegen denkfähige Modelle (gemma4, qwen3 …) vor jeder
 * Antwort. Das kostet Zeit und zählt zu Max Tokens. true nur, wenn das Modell den Denkmodus beherrscht,
 * sonst lehnt Ollama die Anfrage mit HTTP 400 ab.
 * @param {object} body - Anfrage an /api/chat (wird ergänzt)
 * @param {boolean} [requested] - Einstellung der Aufgabe
 * @param {string|null} [baseUrl] - Ollama-Server der Aufgabe; leer = lokal
 */
export async function applyThink(body, requested, baseUrl) {
  body.think = requested === true && await supportsThinking(body.model, baseUrl || CONFIG.llmBaseUrl);
  // Codeblöcke kommen im Denktext vor: Als Stoppwort würden sie die Antwort abbrechen, bevor sie beginnt
  if (body.options) body.options=optionsForThinking(body.options,body.think);
}
