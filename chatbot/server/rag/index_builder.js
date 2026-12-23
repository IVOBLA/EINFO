// chatbot/server/rag/index_builder.js
// Build-Script für Vector-RAG ohne native Module (pure JS)
//
// - Liest knowledge/ (txt, md, pdf)
// - extrahiert Text
// - chunked Text
// - Embeddings per LLM-Embedding-API
// - schreibt meta.json + embeddings.json

import fs from "fs";
import fsPromises from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import pdfParse from "pdf-parse";
import readline from "readline";
import crypto from "crypto";
import { CONFIG, GEO_RAG_EXCLUDE_DOC_TYPES, getEmbeddingBaseUrl } from "../config.js";
import { logInfo, logError, logWarn } from "../logger.js";
import { chunkText } from "./chunk.js";
import { embedText, embedTextBatch } from "./embedding.js";
import { activeIndexPaths, installedModelDigest, toIndexVector, writeIndexFiles } from "../../../server/utils/knowledgeIndex.mjs";
import { buildChunkMetadata } from "./jsonl_utils.js";
import { validateAndNormalizeJsonlRecord } from "./jsonl_schema_validator.js";
import {
  buildDedupeKey,
  buildStreetStatsRecords,
  createIngestReport,
  ensureFileReport,
  recordWarning,
  updateEntityIndex,
  updateStreetAggregation
} from "./ingest_helpers.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const knowledgeDir = path.resolve(__dirname, CONFIG.knowledgeDir);
// Adressen, POI und Gebäude (rund 24.000 Datensätze) liefert PostGIS. In den Index kommen sie nur, wenn eine Aufgabe
// sie laut Einstellung „geoSource“ dort sucht. Das übergibt der Server (chatbotIngestEnvironment.mjs: "1" oder "0").
// Ohne Angabe (npm run build-index) bleibt es wie im bisherigen Index.
const GEO_SETTING = process.env.EINFO_INGEST_GEO;
// Für Abfragen rechnet das Embedding-Modell je nach Einstellung auf der CPU (LLM_EMBED_NUM_GPU=0), damit der
// Grafikspeicher dem Chat-Modell bleibt. Für den Aufbau darf es kurz auf die GPU, sonst dauert er ein Vielfaches.
const USE_GPU_FOR_BUILD = CONFIG.llmEmbedNumGpu === 0;
const EMBED_OPTIONS = { timeoutMs: 120000, ...(USE_GPU_FOR_BUILD ? { numGpu: 99 } : {}) };

async function loadFiles() {
  if (!fs.existsSync(knowledgeDir)) {
    logInfo("Knowledge-Verzeichnis existiert nicht", { dir: knowledgeDir });
    return [];
  }

  const allowedExt = new Set([
    ".txt",
    ".md",
    ".pdf",
    ".json",
    ".jsonl",
    ".mp4",
    ".mkv",
    ".mov",
    ".avi",
    ".webm"
  ]);
  const files = [];

  async function walk(dir) {
    const entries = await fsPromises.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!allowedExt.has(ext)) continue;
      const relativeName = path.relative(knowledgeDir, fullPath);
      files.push({ name: relativeName, path: fullPath, ext });
    }
  }

  await walk(knowledgeDir);
  return files;
}

const VIDEO_EXTS = new Set([".mp4", ".mkv", ".mov", ".avi", ".webm"]);

async function extractText(file) {
  if (file.ext === ".pdf") {
    const buf = await fsPromises.readFile(file.path);
    const data = await pdfParse(buf);
    return data.text || "";
  }
  if (file.ext === ".json") {
    const raw = await fsPromises.readFile(file.path, "utf8");
    try {
      const parsed = JSON.parse(raw);
      return JSON.stringify(parsed, null, 2);
    } catch (err) {
      logError("JSON konnte nicht geparsed werden, verwende Rohinhalt", {
        file: file.name,
        error: String(err)
      });
      return raw;
    }
  }
  if (VIDEO_EXTS.has(file.ext)) {
    return await extractVideoText(file);
  }
  const raw = await fsPromises.readFile(file.path, "utf8");
  return raw;
}

async function extractVideoText(file) {
  const baseName = file.path.replace(path.extname(file.path), "");
  const sidecarCandidates = [".txt", ".jsonl", ".json"].map((ext) => `${baseName}${ext}`);
  for (const sidecarPath of sidecarCandidates) {
    if (fs.existsSync(sidecarPath)) {
      const sidecarExt = path.extname(sidecarPath).toLowerCase();
      if (sidecarExt === ".jsonl") {
        return await extractJsonlChunks(sidecarPath, file.name, { sidecar: true });
      }
      if (sidecarExt === ".json") {
        const raw = await fsPromises.readFile(sidecarPath, "utf8");
        try {
          const parsed = JSON.parse(raw);
          return JSON.stringify(parsed, null, 2);
        } catch (err) {
          logError("Video-Sidecar JSON konnte nicht geparsed werden, verwende Rohinhalt", {
            file: file.name,
            error: String(err)
          });
          return raw;
        }
      }
      return await fsPromises.readFile(sidecarPath, "utf8");
    }
  }

  const stats = await fsPromises.stat(file.path);
  return [
    `Video: ${file.name}`,
    `Größe: ${stats.size} Bytes`,
    `Geändert: ${stats.mtime.toISOString()}`
  ].join("\n");
}

async function extractJsonlChunks(
  filePath,
  fileName,
  { sidecar = false, includeGeo = false, report, seenKeys, streetStats, entityIndex } = {}
) {
  const chunks = [];
  const stream = fs.createReadStream(filePath, { encoding: "utf8" });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let lineNumber = 0;
  const fileReport = report ? ensureFileReport(report, fileName) : null;

  for await (const line of rl) {
    lineNumber += 1;
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (fileReport) {
      fileReport.lines += 1;
      report.totals.lines += 1;
    }

    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      logError("JSONL-Zeile konnte nicht geparsed werden, überspringe", {
        file: fileName,
        line: lineNumber,
        error: String(err)
      });
      if (fileReport) {
        fileReport.skipped += 1;
        report.totals.skipped += 1;
      }
      continue;
    }

    // Die landesweiten OSM-Dateien (karnten_addresses/_pois/_buildings.jsonl) tragen keinen doc_type. Ohne ihn
    // zählten ihre Datensätze als allgemeines Wissen und stünden doppelt neben denen aus gemeinden/.
    // Zeilen ohne Objekt (42, "Text", null) verwirft die Prüfung danach.
    if (parsed && typeof parsed === "object") parsed.doc_type ??= /_(addresses|pois|buildings)\.jsonl$/.exec(fileName)?.[1];

    const hasDocId = Boolean(parsed?.doc_id);
    const result = validateAndNormalizeJsonlRecord(parsed, {
      filePath: fileName,
      lineNo: lineNumber
    });
    if (!result.ok) {
      logWarn(`[JSONL] skip ${fileName}:${lineNumber} - ${result.error}`);
      if (fileReport) {
        fileReport.skipped += 1;
        report.totals.skipped += 1;
      }
      continue;
    }

    if (result.warnings?.length) {
      logWarn("JSONL-Zeile normalisiert mit Warnungen", {
        file: fileName,
        line: lineNumber,
        warnings: result.warnings
      });
      if (fileReport) {
        for (const warning of result.warnings) {
          recordWarning(report, fileReport, warning);
        }
      }
    }

    const record = result.record;
    if (!includeGeo && GEO_RAG_EXCLUDE_DOC_TYPES.includes(record.doc_type)) continue;
    if (seenKeys) {
      const dedupeKey = buildDedupeKey(record, { preferDocId: hasDocId });
      if (seenKeys.has(dedupeKey)) {
        if (fileReport) {
          fileReport.deduped += 1;
          report.totals.deduped += 1;
        }
        continue;
      }
      seenKeys.add(dedupeKey);
    }

    if (fileReport) {
      fileReport.ok += 1;
      report.totals.ok += 1;
    }

    if (streetStats) {
      updateStreetAggregation(record, streetStats);
    }
    if (entityIndex) {
      updateEntityIndex(record, entityIndex);
    }

    const baseMeta = {
      ...buildChunkMetadata(record),
      source_file: fileName,
      is_sidecar: sidecar
    };

    const contentChunks =
      record.content.length > 1200
        ? chunkText(record.content, 1000, 200).slice(0, 3)
        : [record.content];

    contentChunks.forEach((text, idx) => {
      const meta = {
        ...baseMeta,
        chunk_index: idx,
        chunk_total: contentChunks.length
      };
      chunks.push({ text, meta });
    });
  }

  return chunks;
}

function buildFallbackId(fileName, index) {
  const hash = crypto.createHash("sha1").update(`${fileName}:${index}`).digest("hex");
  return `file:${fileName}:chunk:${hash}`;
}

// Bestätigte Antworten und Korrekturen (/api/situation/question/feedback) stehen nur im Index, nicht in knowledge/.
// Ohne Übernahme gingen sie bei jedem Neuaufbau verloren.
const USER_SOURCES = ["verified_answers", "user_corrections"];

async function readPreviousIndex() {
  const { metaPath } = activeIndexPaths(CONFIG);
  if (!fs.existsSync(metaPath)) return { userEntries: [], geo: false };
  try {
    const { chunks, geo } = JSON.parse(await fsPromises.readFile(metaPath, "utf8"));
    return { userEntries: chunks.filter((chunk) => USER_SOURCES.includes(chunk.fileName) && chunk.text), geo: geo === true };
  } catch (err) {
    // Der Neuaufbau ist auch der Weg, einen beschädigten Index zu reparieren
    logWarn("Bisheriger Index nicht lesbar, bestätigte Antworten daraus fehlen", { metaPath, error: String(err) });
    return { userEntries: [], geo: false };
  }
}

// Grafikspeicher sofort freigeben; Ollama behält das Modell sonst geladen und das Chat-Modell bekäme weniger Platz
async function unloadEmbeddingModel() {
  try {
    await fetch(`${await getEmbeddingBaseUrl()}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: CONFIG.llmEmbedModel, keep_alive: 0 }),
      signal: AbortSignal.timeout(15000)
    });
  } catch (err) {
    logWarn("Embedding-Modell nicht entladen", { error: String(err) });
  }
}

async function buildIndex() {
  const files = await loadFiles();
  if (!files.length) {
    logInfo("Keine Knowledge-Files gefunden", null);
    return;
  }

  logInfo("Knowledge-Files gefunden", { count: files.length });

  // Zuerst prüfen, ob das Embedding-Modell antwortet. Fehlt es am Ollama-Server, entstünde sonst ein Index aus
  // Null-Vektoren, der den brauchbaren ersetzt.
  let dim;
  try {
    dim = (await embedText("Feuerwehr Einsatzstab", EMBED_OPTIONS)).length;
  } catch (err) {
    throw new Error(`Embedding-Modell ${CONFIG.llmEmbedModel} antwortet nicht (${err.message}) – bestehender Index bleibt unverändert`);
  }
  const includeGeo = GEO_SETTING ? GEO_SETTING === "1" : (await readPreviousIndex()).geo;
  logInfo("Adressen, POI und Gebäude", { imIndex: includeGeo, quelle: GEO_SETTING ? "Einstellung der KI-Aufgaben" : "wie bisheriger Index" });
  const maxElements = CONFIG.rag.indexMaxElements;

  const meta = {
    dim,
    embedModel: CONFIG.llmEmbedModel,
    embedDigest: await installedModelDigest(await getEmbeddingBaseUrl(), CONFIG.llmEmbedModel, { timeoutMs: 15000 }), // erkennt ein später neu geladenes Modell
    builtAt: null, // Ende des Aufbaus. Später ergänzte bestätigte Antworten ändern den Zeitpunkt nicht
    geo: includeGeo,
    files: [],
    chunks: [] // { id, fileName, text }
  };

  const vectors = []; // Array von Float32Array / Arrays

  let curId = 0;
  let failed = 0;
  let failedInARow = 0;

  // Abschnitte einer Quelle paketweise (8 parallel) einbetten und aufnehmen. Wortgleiche Dokumentabschnitte nur
  // einmal: Einige Dokumente liegen doppelt vor und würden sonst zwei Trefferplätze belegen.
  const BATCH_SIZE = 8;
  const seenTexts = new Set();
  async function addChunks(fileName, chunks) {
    const entries = chunks.filter(({ text, meta: info }) => info?.doc_type || (!seenTexts.has(text) && seenTexts.add(text)));
    meta.files.push({ name: fileName, chunks: entries.length });
    for (let i = 0; i < entries.length; i += BATCH_SIZE) {
      if (curId >= maxElements) {
        logInfo("MaxElements erreicht, breche ab", { maxElements });
        return;
      }
      const batch = entries.slice(i, i + Math.min(BATCH_SIZE, maxElements - curId));
      logInfo("Embedde Batch", { file: fileName, batch: `${i + 1}-${i + batch.length}/${entries.length}` });
      const embeddings = await embedTextBatch(batch.map((entry) => entry.text), BATCH_SIZE, EMBED_OPTIONS);
      batch.forEach((entry, j) => {
        const vector = toIndexVector(embeddings[j]);
        const valid = vector.some((value) => value !== 0); // sonst Platzhalter nach fehlgeschlagenem Embedding
        if (!valid) failed++;
        failedInARow = valid ? 0 : failedInARow + 1;
        meta.chunks.push({ id: curId, ...entry, fileName });
        vectors.push(vector);
        curId++;
      });
      // Einzelne Ausfälle hinnehmen, aber nicht bei jedem weiteren Abschnitt auf einen ausgefallenen Server warten
      if (failedInARow >= 3 * BATCH_SIZE) {
        throw new Error(`Embedding-Server antwortet nicht mehr (${failedInARow} Abschnitte in Folge) – bestehender Index bleibt unverändert`);
      }
    }
  }

  const report = createIngestReport();
  const seenKeys = new Set();
  const streetStats = new Map();
  const entityIndex = new Map();

  for (const file of files) {
    logInfo("Verarbeite Knowledge-Datei", { file: file.name });
    let chunksWithMeta = [];
    if (file.ext === ".jsonl") {
      chunksWithMeta = await extractJsonlChunks(file.path, file.name, {
        includeGeo,
        report,
        seenKeys,
        streetStats,
        entityIndex
      });
    } else if (VIDEO_EXTS.has(file.ext)) {
      const extracted = await extractText(file);
      if (Array.isArray(extracted)) {
        chunksWithMeta = extracted;
      } else {
        const text = extracted.replace(/\s+/g, " ").trim();
        if (!text) continue;
        chunksWithMeta = chunkText(text, 1000, 200).map((chunk, idx) => ({
          text: chunk,
          meta: { fallback_id: buildFallbackId(file.name, idx) }
        }));
      }
    } else {
      const text = (await extractText(file)).replace(/\s+/g, " ").trim();
      if (!text) continue;
      chunksWithMeta = chunkText(text, 1000, 200).map((chunk, idx) => ({
        text: chunk,
        meta: { fallback_id: buildFallbackId(file.name, idx) }
      }));
    }

    if (chunksWithMeta.length) await addChunks(file.name, chunksWithMeta);
  }

  const streetStatsRecords = buildStreetStatsRecords(streetStats);
  if (streetStatsRecords.length) {
    const streetStatsChunks = [];
    for (const record of streetStatsRecords) {
      const contentChunks =
        record.content.length > 1200
          ? chunkText(record.content, 1000, 200).slice(0, 3)
          : [record.content];

      contentChunks.forEach((text, idx) => {
        const metaInfo = {
          ...buildChunkMetadata(record),
          source_file: "generated:street_stats",
          is_generated: true,
          chunk_index: idx,
          chunk_total: contentChunks.length
        };
        streetStatsChunks.push({ text, meta: metaInfo });
      });
    }

    if (streetStatsChunks.length) await addChunks("generated:street_stats", streetStatsChunks);
  }

  // Erst jetzt lesen: Der Aufbau dauert Minuten, inzwischen bestätigte Antworten sollen nicht verloren gehen
  const { userEntries } = await readPreviousIndex();
  for (const source of USER_SOURCES) {
    const entries = userEntries.filter((entry) => entry.fileName === source);
    if (entries.length) await addChunks(source, entries);
  }
  if (USE_GPU_FOR_BUILD) await unloadEmbeddingModel();

  if (failed > meta.chunks.length * 0.05) {
    throw new Error(`${failed} von ${meta.chunks.length} Abschnitten ohne Vektor – bestehender Index bleibt unverändert`);
  }
  if (failed) logWarn("Abschnitte ohne Vektor, nur über Stichworte auffindbar", { failed });

  meta.builtAt = new Date().toISOString();
  const { metaPath, embeddingsPath, entityIndexPath, ingestReportPath } = await writeIndexFiles(CONFIG, meta, vectors);

  try {
    await fsPromises.writeFile(ingestReportPath, JSON.stringify(report, null, 2), "utf8");
  } catch (err) {
    logWarn("Ingest-Report konnte nicht geschrieben werden", { error: String(err) });
  }

  // Auch leer schreiben, sonst gälte weiter der Namensindex eines früheren Aufbaus mit Adressdaten
  try {
    const entityPayload = Object.fromEntries(entityIndex.entries());
    await fsPromises.writeFile(entityIndexPath, JSON.stringify(entityPayload, null, 2), "utf8");
  } catch (err) {
    logWarn("Entity-Index konnte nicht geschrieben werden", { error: String(err) });
  }

  logInfo("Vector-Index (JS) gebaut", {
    dim,
    embedModel: meta.embedModel,
    elements: curId,
    metaPath,
    embeddingsPath
  });
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  buildIndex().catch((err) => {
    logError("Index-Build fehlgeschlagen", { error: String(err) });
    process.exit(1);
  });
}
export { buildIndex };
