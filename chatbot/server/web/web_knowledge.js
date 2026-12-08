// chatbot/server/web/web_knowledge.js
// Übernahme von Web-Ergebnissen in den Offline-Bestand, sobald der Benutzer eine
// Antwort als "Hilfreich" bewertet:
//   - nicht zeitgebundene Inhalte -> chatbot/knowledge/web/*.md + sofort ins Vector-RAG
//   - gefundene Adressen          -> PostGIS einfo_local.web_places
// Zeitgebundene Inhalte (Wetter, Pegel, "heute" ...) werden verworfen.

import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { CONFIG, getTaskConfig } from "../config.js";
import { logError, logInfo } from "../logger.js";
import { chunkText } from "../rag/chunk.js";
import { addManyToVectorRAG } from "../rag/rag_vector.js";
import { saveAddressesFromWebResults } from "../geo/local_places.js";
import {getWebConfig} from "./web_config.js";
import { buildSafeQuery } from "./web_search.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PENDING_DIR = path.resolve(__dirname, "../../data/web_pending");
// knowledgeDir ist relativ zu chatbot/server/rag/ definiert
const KNOWLEDGE_WEB_DIR = path.resolve(__dirname, "../rag", CONFIG.knowledgeDir, "web");
const PENDING_TTL_MS = 24 * 60 * 60 * 1000;

function safeId(id) {
  return String(id || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
}

function slugify(text) {
  return String(text || "seite")
    .toLowerCase()
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60) || "seite";
}

/**
 * Merkt sich die Web-Ergebnisse einer Antwort bis zum Feedback (max. 24 h).
 * Persistiert auf Platte, damit ein Chatbot-Neustart nichts verliert.
 */
export async function rememberWebResults(questionId, question, results) {
  if (!questionId || !Array.isArray(results) || !results.length) return;
  try {
    await fs.mkdir(PENDING_DIR, { recursive: true });
    await fs.writeFile(
      path.join(PENDING_DIR, `${safeId(questionId)}.json`),
      // Frage nicht ablegen (Einsatzdetails) – nur das Thema aus der Positivliste
      JSON.stringify({ questionId, topic: buildSafeQuery(question,await getWebConfig()), results, createdAt: Date.now() }),
      "utf8"
    );
    void cleanupPending();
  } catch (err) {
    logError("Web: Zwischenspeichern fehlgeschlagen", { questionId, error: String(err) });
  }
}

/** Liefert die zwischengespeicherten Web-Ergebnisse (oder null). */
export async function getPendingWebResults(questionId) {
  try {
    const raw = await fs.readFile(path.join(PENDING_DIR, `${safeId(questionId)}.json`), "utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function discardWebResults(questionId) {
  await fs.unlink(path.join(PENDING_DIR, `${safeId(questionId)}.json`)).catch(() => {});
}

async function cleanupPending() {
  try {
    const files = await fs.readdir(PENDING_DIR);
    const now = Date.now();
    for (const f of files) {
      const full = path.join(PENDING_DIR, f);
      const stat = await fs.stat(full).catch(() => null);
      if (stat && now - stat.mtimeMs > PENDING_TTL_MS) await fs.unlink(full).catch(() => {});
    }
  } catch {
    // Verzeichnis existiert evtl. noch nicht
  }
}

/**
 * Übernimmt bestätigte Web-Ergebnisse in RAG und PostGIS.
 * @returns {Promise<{ragFiles:number, ragChunks:number, addresses:number, zeitgebundenVerworfen:number}>}
 */
export async function commitWebKnowledge(questionId, { confirmedBy = "unknown" } = {}) {
  const pending = await getPendingWebResults(questionId);
  if (!pending) return { ragFiles: 0, ragChunks: 0, addresses: 0, zeitgebundenVerworfen: 0 };

  const durable = pending.results.filter((r) => !r.zeitgebunden && r.content && r.content.trim().length > 200);
  const zeitgebundenVerworfen = pending.results.filter((r) => r.zeitgebunden).length;
  let ragFiles = 0;
  let ragChunks = 0;

  await fs.mkdir(KNOWLEDGE_WEB_DIR, { recursive: true });

  for (const r of durable) {
    const hash = crypto.createHash("sha1").update(r.url).digest("hex").slice(0, 10);
    const fileName = `${new Date().toISOString().slice(0, 10)}_${slugify(r.title)}_${hash}.md`;
    const header =
      `# ${r.title}\n\n` +
      `Quelle: ${r.sourceName || ""} – ${r.url}\n` +
      `Abgerufen: ${r.retrievedAt}\n` +
      // Die Frage selbst wird NICHT gespeichert (kann Einsatzdetails enthalten) –
      // nur das Thema aus der Positivliste.
      `Bestätigt von: ${confirmedBy}\n` +
      `Thema: ${pending.topic || "-"}\n\n`;
    try {
      // 1. Datei -> überlebt einen kompletten Neuaufbau des Index (npm run build-index)
      await fs.writeFile(path.join(KNOWLEDGE_WEB_DIR, fileName), header + r.content, "utf8");
      ragFiles++;

      // 2. Sofort ins laufende Vector-RAG (ohne Neuaufbau, Index wird einmal geschrieben)
      const chunks = chunkText(r.content.replace(/\s+/g, " ").trim(), 1000, 200);
      const res = await addManyToVectorRAG(
        chunks.map((chunk, i) => ({ text: `Quelle: ${r.title} (${r.url})\n${chunk}`, id: `web_${hash}_${i}` })),
        { fileName: `web/${fileName}` }
      );
      ragChunks += res.added;
    } catch (err) {
      logError("Web: RAG-Übernahme fehlgeschlagen", { url: r.url, error: String(err) });
    }
  }

  let addresses = 0;
  try {
    const taskCfg = await getTaskConfig("situation-question");
    const model = taskCfg?.model || null;
    // Namenszuordnung auf demselben Ollama-Server wie die Lagefrage (dort ist das Modell installiert)
    const res = await saveAddressesFromWebResults(durable, { confirmedBy, model, baseUrl: taskCfg?.baseUrl || null });
    addresses = res.saved;
  } catch (err) {
    logError("Web: Adress-Übernahme fehlgeschlagen", { error: String(err) });
  }

  await discardWebResults(questionId);

  const summary = { ragFiles, ragChunks, addresses, zeitgebundenVerworfen };
  logInfo("Web: bestätigte Ergebnisse übernommen", { questionId, ...summary });
  return summary;
}
