// chatbot/scripts/build_index.mjs – Index-Aufbau von der Kommandozeile (npm run build-index)
//
// Index und laufender Chatbot müssen dasselbe Embedding-Modell verwenden. Der Chatbot bekommt es vom Server aus
// server/.env; hier werden dieselben Werte gelesen – nur diese, keine Zugangsdaten. Gebaut wird mit dem lokalen
// Ollama. Laufen die Embeddings auf einem anderen Server, den Index im Adminpanel aufbauen („Ingest starten“).
import fs from "node:fs";
import { parseEnv } from "node:util";

const KEYS = ["LLM_EMBED_MODEL", "LLM_EMBED_NUM_GPU", "LLM_EMBED_TIMEOUT_MS", "LLM_BASE_URL", "RAG_DIM", "CHATBOT_PROFILE"];
const envFile = new URL("../../server/.env", import.meta.url);
if (fs.existsSync(envFile)) {
  const settings = parseEnv(fs.readFileSync(envFile, "utf8"));
  for (const key of KEYS) if (settings[key]) process.env[key] ??= settings[key];
}
process.env.EINFO_INGEST_EMBED_BASE_URL ??= process.env.LLM_BASE_URL || "http://127.0.0.1:11434";

const { buildIndex } = await import("../server/rag/index_builder.js"); // liest die Umgebung beim Laden
try {
  await buildIndex();
} catch (err) {
  console.error("Index-Aufbau fehlgeschlagen:", err.message);
  process.exitCode = 1;
}
