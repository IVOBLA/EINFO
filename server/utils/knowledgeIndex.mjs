// Ablage des Vektor-Index (meta.json + embeddings.json, dazu entity_index.json und ingest_report.json) –
// gemeinsam für Aufbau und Suche im Chatbot und für das Adminpanel im Hauptserver. Liegt deshalb hier: Der Hauptserver
// muss ohne den Chatbot-Ordner starten können.
//
//   knowledgeIndexLocalDir  am Gerät aufgebauter Index. Liegt außerhalb des Repositorys und übersteht Updates.
//   knowledgeIndexDir       mit ESAS ausgelieferter Index. Gilt nur, solange kein eigener aufgebaut wurde.

import fs from "fs";
import fsPromises from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

// Verzeichnisse in chatbot/server/config.js sind relativ zu chatbot/server/rag/ angegeben
const RAG_DIR = fileURLToPath(new URL("../../chatbot/server/rag/", import.meta.url));

function indexPaths(dir) {
  const file = (name) => path.resolve(RAG_DIR, dir, name);
  return {
    metaPath: file("meta.json"), embeddingsPath: file("embeddings.json"),
    entityIndexPath: file("entity_index.json"), ingestReportPath: file("ingest_report.json")
  };
}

/** Pfade des gültigen Index. */
export function activeIndexPaths({ knowledgeIndexDir, knowledgeIndexLocalDir }) {
  const local = indexPaths(knowledgeIndexLocalDir);
  return fs.existsSync(local.metaPath) && fs.existsSync(local.embeddingsPath) ? local : indexPaths(knowledgeIndexDir);
}

/**
 * Angaben zum gültigen Index für das Adminpanel. builtAt: Ende des letzten Ingests an diesem Gerät. Ältere Indizes tragen
 * keinen Zeitpunkt, dort gilt die Zeit des Berichts, den nur der Aufbau schreibt. null = mit ESAS ausgelieferter Index.
 */
export async function describeIndexFiles({ knowledgeIndexDir, knowledgeIndexLocalDir }) {
  const paths = activeIndexPaths({ knowledgeIndexDir, knowledgeIndexLocalDir });
  const meta = JSON.parse(await fsPromises.readFile(paths.metaPath, "utf8"));
  const local = paths.metaPath === indexPaths(knowledgeIndexLocalDir).metaPath;
  let builtAt = null;
  if (local) {
    builtAt = meta.builtAt || await fsPromises.stat(paths.ingestReportPath).then((stat) => stat.mtime.toISOString(), () => null);
  }
  const files = new Set(meta.chunks.map((chunk) => chunk.fileName || "")
    .filter((name) => name && !name.startsWith("generated:") && !["verified_answers", "user_corrections"].includes(name)));
  return { meta, builtAt, files: files.size, chunks: meta.chunks.length };
}

/** Vektor für die JSON-Ablage. Sechs Nachkommastellen genügen für normierte Vektoren und halbieren die Datei. */
export function toIndexVector(embedding) {
  return Array.from(embedding, (value) => Math.round(value * 1e6) / 1e6);
}

async function writeFileAtomic(target, content) {
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  await fsPromises.writeFile(tmp, content, "utf8");
  await fsPromises.rename(tmp, target);
}

/**
 * Schreibt den Index in das lokale Verzeichnis. Beide Dateien tragen dieselbe Generation: Leser (auch andere
 * Prozesse) erkennen daran ein halb veröffentlichtes Paar und verwerfen es (rag_vector.js, ensureLoaded).
 */
export async function writeIndexFiles({ knowledgeIndexLocalDir }, meta, vectors) {
  const paths = indexPaths(knowledgeIndexLocalDir);
  meta.generation = `${Date.now()}_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
  meta.embedModel = indexEmbedModel(meta);
  await fsPromises.mkdir(path.dirname(paths.metaPath), { recursive: true });
  await writeFileAtomic(paths.embeddingsPath, JSON.stringify({ dim: meta.dim, generation: meta.generation, vectors }));
  await writeFileAtomic(paths.metaPath, JSON.stringify(meta, null, 2));
  return paths;
}

// Embedding-Modell des ausgelieferten Index und damit Standard, solange LLM_EMBED_MODEL nicht gesetzt ist.
// Dieser Index und ältere Stände tragen keine Modellangabe.
export const SHIPPED_INDEX_MODEL = "mxbai-embed-large";
const bareName = (name) => String(name || "").replace(/:latest$/, "");

/**
 * Gültiges Embedding-Modell: Auswahl im Adminpanel vor LLM_EMBED_MODEL (server/.env) vor dem Modell des ausgelieferten
 * Index. numGpu: LLM_EMBED_NUM_GPU gilt immer. Fehlt der Wert, rechnet ein im Adminpanel gewähltes Modell auf der CPU
 * (wie bei Einrichtung durch den Installer), damit der Grafikspeicher dem Sprachmodell bleibt.
 */
export function embeddingSettings(config, env = process.env) {
  const chosen = config?.embedding?.model || null;
  const numGpu = env.LLM_EMBED_NUM_GPU ? Number(env.LLM_EMBED_NUM_GPU) : chosen ? 0 : null;
  return { chosen, model: chosen || env.LLM_EMBED_MODEL || SHIPPED_INDEX_MODEL, numGpu };
}

/** Umgebung für Chatbot und Index-Aufbau. Ohne Auswahl im Adminpanel leer, dann gilt server/.env. */
export function embeddingEnvironment(config, env = process.env) {
  const { chosen, model, numGpu } = embeddingSettings(config, env);
  return chosen ? { LLM_EMBED_MODEL: model, LLM_EMBED_NUM_GPU: String(numGpu) } : {};
}

/** Kennung (Digest) eines installierten Modells. null: nicht installiert oder Server nicht erreichbar. */
export async function installedModelDigest(baseUrl, model, { fetchFn = fetch, timeoutMs = 3000 } = {}) {
  try {
    const response = await fetchFn(`${baseUrl.replace(/\/+$/, "")}/api/tags`, { signal: AbortSignal.timeout(timeoutMs), redirect: "error" });
    const { models } = response.ok ? await response.json() : {};
    return models?.find((entry) => bareName(entry?.name) === bareName(model))?.digest || null;
  } catch {
    return null;
  }
}

/** Nach „ollama pull“ kann unter gleichem Namen ein anderes Modell liegen. Indizes ohne Kennung gelten weiter. */
export const EMBEDDING_RELOADED = "Embedding-Modell wurde neu geladen, bitte Ingest starten";
export const embeddingReloaded = (indexDigest, installedDigest) => Boolean(indexDigest && installedDigest && indexDigest !== installedDigest);

/** Embedding-Modell, mit dem der Index aufgebaut wurde. */
export function indexEmbedModel(meta) {
  return meta?.embedModel || SHIPPED_INDEX_MODEL;
}

/**
 * Passt der Index zum eingestellten Embedding-Modell? Vektoren verschiedener Modelle sind nicht vergleichbar, auch
 * nicht bei gleicher Dimension: mxbai-embed-large und bge-m3 liefern beide 1024 Werte, die Treffer wären Zufall.
 */
export function indexFitsModel(meta, embedModel) {
  return bareName(indexEmbedModel(meta)) === bareName(embedModel);
}
