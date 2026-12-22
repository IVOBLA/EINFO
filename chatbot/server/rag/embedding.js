// chatbot/server/rag/embedding.js

import { CONFIG, getEmbeddingBaseUrl } from "../config.js";
import { logDebug, logError, logInfo } from "../logger.js";

const embeddingCache = new Map();

function rememberEmbedding(key, value) {
  if (CONFIG.embeddingCacheSize <= 0) return;
  if (embeddingCache.has(key)) {
    embeddingCache.delete(key);
  }
  embeddingCache.set(key, value);
  if (embeddingCache.size > CONFIG.embeddingCacheSize) {
    const oldestKey = embeddingCache.keys().next().value;
    embeddingCache.delete(oldestKey);
  }
}

function fetchWithTimeout(url, options, timeoutMs, signal) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  const finalOptions = { ...options, signal: signal ? AbortSignal.any([controller.signal, signal]) : controller.signal };

  return fetch(url, finalOptions).finally(() => {
    clearTimeout(id);
  });
}

/** Eine Anfrage an den Embedding-Server. null = kein brauchbarer Vektor für diesen Text */
async function requestEmbedding(text, { numGpu, timeoutMs, baseUrl: fixedBaseUrl, signal }) {
  const body = {
    model: CONFIG.llmEmbedModel,
    input: text,
    ...(Number.isFinite(numGpu) ? { options: { num_gpu: numGpu } } : {})
  };

  // Embedding-Server laut Adminpanel (Standard: lokaler Ollama). Index und Anfragen müssen dasselbe
  // Embedding-Modell verwenden – der Server darf wechseln, das Modell (LLM_EMBED_MODEL) nur mit neuem Index.
  // /api/embed kürzt Texte über der Modellgrenze (mxbai: 512 Tokens); das ältere /api/embeddings lehnt sie ab.
  const baseUrl = fixedBaseUrl || await getEmbeddingBaseUrl();
  let resp;
  try {
    resp = await fetchWithTimeout(
      `${baseUrl}/api/embed`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      },
      timeoutMs || CONFIG.llmRequestTimeoutMs,
      signal
    );
  } catch (error) {
    logError("Embedding-HTTP-Fehler", { error: String(error), baseUrl });
    throw error;
  }

  if (!resp.ok) {
    const t = await resp.text().catch(() => "");
    if (/\bNaN\b/.test(t)) return null;
    logError("Embedding-HTTP-Fehler", {
      status: resp.status,
      statusText: resp.statusText,
      body: t.slice(0, 200)
    });
    throw new Error(`Embedding error: ${resp.status} ${resp.statusText}`);
  }

  const json = await resp.json();
  const vec = json.embeddings?.[0];
  
  if (!Array.isArray(vec)) {
    logError("Ungültige Embedding-Antwort", { json });
    throw new Error("Invalid embedding response");
  }
  
  // Dimension prüfen
  if (vec.length !== CONFIG.rag.dim) {
    logDebug("Embedding-Dimension weicht ab", { 
      expected: CONFIG.rag.dim, 
      actual: vec.length 
    });
  }
  
  const arr = Float32Array.from(vec);
  return arr.some((value) => value !== 0) && arr.every(Number.isFinite) ? arr : null;
}

// bge-m3 liefert in Ollama für einzelne Texte keinen brauchbaren Vektor: Ältere Versionen melden NaN als Fehler,
// neuere können stattdessen lauter Nullen zurückgeben (ollama/ollama#13572, #15582). Auslöser ist der genaue Wortlaut.
// Deshalb den Text in Hälften einbetten und die Vektoren mitteln, sonst wäre er über die Vektorsuche nicht auffindbar.
const MAX_SPLITS = 3;

async function embedInParts(text, options, splits = 0) {
  const vector = await requestEmbedding(text, options);
  const words = text.split(/\s+/);
  if (vector || splits === MAX_SPLITS || words.length < 4) return vector;

  const middle = Math.ceil(words.length / 2);
  const parts = [];
  for (const half of [words.slice(0, middle), words.slice(middle)]) {
    const part = await embedInParts(half.join(" "), options, splits + 1);
    if (part) parts.push(part);
  }
  if (!parts.length) return null;
  if (splits === 0) logInfo("Embedding aus Textteilen gemittelt, Ollama lieferte für den ganzen Text keinen gültigen Vektor");
  const sum = parts[0].map((_, i) => parts.reduce((total, part) => total + part[i], 0));
  const length = Math.hypot(...sum) || 1;
  return sum.map((value) => value / length);
}

/**
 * @param {string} text
 * @param {object} [options] - Abweichungen: numGpu (Schichten auf der GPU) und timeoutMs für den Index-Aufbau,
 *   für den KI-Modellbenchmark baseUrl (bereits bestätigter Embedding-Server), cacheScope (Server- und Modellidentität,
 *   damit nie ein Vektor eines früheren Modellstands wiederverwendet wird) und signal (Abbruch des Laufs)
 */
export async function embedText(text, { numGpu = CONFIG.llmEmbedNumGpu, timeoutMs = CONFIG.llmEmbedTimeoutMs, baseUrl, cacheScope = "", signal } = {}) {
  signal?.throwIfAborted();
  // Limitiere Text-Länge um Timeouts zu vermeiden
  const normalized = text.trim().slice(0, 2000);
  const cacheKey = cacheScope ? `${cacheScope}\u0000${normalized}` : normalized;

  if (CONFIG.embeddingCacheSize > 0 && embeddingCache.has(cacheKey)) {
    const cached = embeddingCache.get(cacheKey);
    logDebug("Embedding aus Cache", { dim: cached.length });
    return cached;
  }

  const vector = await embedInParts(normalized, { numGpu, timeoutMs, baseUrl, signal });
  if (!vector) throw new Error(`Embedding-Modell ${CONFIG.llmEmbedModel} liefert für diesen Text keinen gültigen Vektor`);
  rememberEmbedding(cacheKey, vector);
  logDebug("Embedding erzeugt", { dim: vector.length });
  return vector;
}

/**
 * Batch-Embedding für mehrere Texte
 * @param {string[]} texts - Array von Texten
 * @param {number} batchSize - Parallele Anfragen (default: 4)
 * @param {object} [options] - siehe embedText
 * @returns {Promise<Float32Array[]>}
 */
export async function embedTextBatch(texts, batchSize = 4, options = {}) {
  const results = [];
  
  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);
    
    const embeddings = await Promise.all(
      batch.map(text => 
        embedText(text, options).catch(err => {
          logError("Batch-Embedding-Fehler", { error: String(err) });
          return new Float32Array(CONFIG.rag.dim);
        })
      )
    );
    
    results.push(...embeddings);
    
    // Kleine Pause zwischen Batches
    if (i + batchSize < texts.length) {
      await new Promise(r => setTimeout(r, 100));
    }
  }
  
  return results;
}
