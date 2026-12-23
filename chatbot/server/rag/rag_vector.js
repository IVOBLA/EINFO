// chatbot/server/rag/rag_vector.js
// Vector-RAG ohne native Module (pure JS):
// - lädt meta.json + embeddings.json
// - berechnet Cosine-Similarity in JS
// - liefert Top-K Chunks als Knowledge-Kontext

import fs from "fs";
import fsPromises from "fs/promises";
import path from "path";
import { createHash } from "crypto";
import { fileURLToPath } from "url";
import { CONFIG } from "../config.js";
import { embedText } from "./embedding.js";
import { activeIndexPaths, indexEmbedModel, indexFitsModel, writeIndexFiles } from "../../../server/utils/knowledgeIndex.mjs";
import { logDebug, logError } from "../logger.js";
import { normalizeStreet } from "./jsonl_utils.js";
import { glossaryDigest, staffGlossaryMatches } from "./staff_glossary.js";
import { findMunicipalityInQuery, getMunicipalityIndex } from "./geo_search.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Corrected source documents are authoritative even for an installed index
// built before AP3. Existing vectors remain search aids until normal reindexing.
const correctedRoleFiles=new Set(["rollen_S2_Lage.json","rollen_S3_Einsatz.json"]);
const correctedRoleText=new Map();
export function currentKnowledgeChunkText(chunk){
  if(!correctedRoleFiles.has(chunk?.fileName))return chunk?.text??"";
  if(!correctedRoleText.has(chunk.fileName)){
    try{
      const data=JSON.parse(fs.readFileSync(path.resolve(__dirname,CONFIG.knowledgeDir,chunk.fileName),"utf8"));
      correctedRoleText.set(chunk.fileName,[data.summary,...data.responsibilities].join(" "));
    }catch{correctedRoleText.set(chunk.fileName,"");}
  }
  return correctedRoleText.get(chunk.fileName);
}


let meta = null;
let vectors = null; // Array<Array<number>>
let loadedMetaPath = null; // aus welchem Verzeichnis (lokal aufgebaut oder ausgeliefert)
let lastMetaMtimeMs = 0;
let lastEmbeddingsMtimeMs = 0;
let entityIndex = null;
let lastEntityMtimeMs = 0;
// true, solange dieser Prozess die Index-Dateien schreibt: Leser verwenden dann den
// (neueren) Stand im Speicher und laden NICHT ein halb geschriebenes Datei-Paar.
let indexWriting = false;
// true, wenn das zuletzt gelesene Datei-Paar nicht zusammenpasst (z.B. Absturz zwischen
// den beiden Renames). Schreiber verweigern dann, um den Mischzustand nicht zu verfestigen.
let indexInconsistent = false;
// Bis zum Neuaufbau liefert die Suche dann nur strukturierte Treffer (Stichworte, Straßen, Namen).
const INDEX_MODEL_MISMATCH = "Vector-Index wurde mit einem anderen Embedding-Modell aufgebaut – bitte Index neu aufbauen " +
  "(Adminpanel → Knowledge-Basis (RAG) → „Ingest starten“ oder npm run build-index)";

// Ohne Vektoren passt der Index zu jedem Modell
const emptyMeta = () => ({ dim: CONFIG.rag.dim, embedModel: CONFIG.llmEmbedModel, chunks: [] });

async function ensureLoaded() {
  if (indexWriting && meta && vectors) return;
  const { metaPath, embeddingsPath } = activeIndexPaths(CONFIG);
  const metaExists = fs.existsSync(metaPath);
  const embExists = fs.existsSync(embeddingsPath);
  if (!metaExists || !embExists) {
    logError("Vector-Index oder Embeddings nicht gefunden", {
      metaPath,
      embeddingsPath
    });
    meta = emptyMeta();
    vectors = [];
    lastMetaMtimeMs = 0;
    lastEmbeddingsMtimeMs = 0;
    return;
  }

  const [metaStat, embStat] = await Promise.all([
    fsPromises.stat(metaPath),
    fsPromises.stat(embeddingsPath)
  ]);

  if (
    meta &&
    vectors &&
    loadedMetaPath === metaPath &&
    lastMetaMtimeMs === metaStat.mtimeMs &&
    lastEmbeddingsMtimeMs === embStat.mtimeMs
  ) {
    return;
  }

  try {
    const [rawMeta, rawEmb] = await Promise.all([
      fsPromises.readFile(metaPath, "utf8"),
      fsPromises.readFile(embeddingsPath, "utf8")
    ]);

    const newMeta = JSON.parse(rawMeta);
    const embData = JSON.parse(rawEmb);

    if (!Array.isArray(embData.vectors)) {
      throw new Error("Embeddings-Datei hat kein gültiges Format");
    }

    // Beide Dateien müssen zur selben Generation gehören (von writeIndexFiles gesetzt).
    // Ohne Generation (ausgelieferter Index) zählt nur die Längengleichheit.
    const genMismatch = (newMeta.generation || embData.generation) && newMeta.generation !== embData.generation;
    const lenMismatch = !Array.isArray(newMeta.chunks) || newMeta.chunks.length !== embData.vectors.length;
    if (genMismatch || lenMismatch) {
      logError("Vector-Index: meta.json und embeddings.json passen nicht zusammen", {
        chunks: newMeta.chunks?.length,
        vectors: embData.vectors.length,
        metaGeneration: newMeta.generation || null,
        embeddingsGeneration: embData.generation || null
      });
      indexInconsistent = true;
      if (meta && vectors) return; // letzten konsistenten Stand behalten, später erneut prüfen
      meta = newMeta;
      vectors = embData.vectors;
      return; // mtimes NICHT übernehmen -> nächster Aufruf liest erneut
    }

    meta = newMeta;
    vectors = embData.vectors;
    indexInconsistent = false;
    loadedMetaPath = metaPath;
    lastMetaMtimeMs = metaStat.mtimeMs;
    lastEmbeddingsMtimeMs = embStat.mtimeMs;

    logDebug("Vector-Index (JS) geladen", {
      elements: meta.chunks.length,
      dim: meta.dim,
      embedModel: indexEmbedModel(meta)
    });
    if (!indexFitsModel(meta, CONFIG.llmEmbedModel)) {
      logError("Vektorsuche aus: " + INDEX_MODEL_MISMATCH, { index: indexEmbedModel(meta), eingestellt: CONFIG.llmEmbedModel });
    }
  } catch (error) {
    logError("Fehler beim Laden des Vector-Index", { error: String(error) });
    meta = emptyMeta();
    vectors = [];
    lastMetaMtimeMs = 0;
    lastEmbeddingsMtimeMs = 0;
  }
}

async function ensureEntityIndexLoaded() {
  const { entityIndexPath } = activeIndexPaths(CONFIG);
  if (!fs.existsSync(entityIndexPath)) {
    entityIndex = null;
    lastEntityMtimeMs = 0;
    return;
  }

  const stat = await fsPromises.stat(entityIndexPath);
  if (entityIndex && lastEntityMtimeMs === stat.mtimeMs) return;

  try {
    const raw = await fsPromises.readFile(entityIndexPath, "utf8");
    const parsed = JSON.parse(raw);
    entityIndex = parsed && typeof parsed === "object" ? parsed : null;
    lastEntityMtimeMs = stat.mtimeMs;
  } catch (error) {
    logError("Entity-Index konnte nicht geladen werden", { error: String(error) });
    entityIndex = null;
    lastEntityMtimeMs = 0;
  }
}

// ERSETZEN: Optimierte Version mit Loop-Unrolling
function cosineSimilarity(a, b) {
  const len = Math.min(a.length, b.length);
  let dot = 0.0;
  let na = 0.0;
  let nb = 0.0;
  
  // Loop-Unrolling für bessere Performance
  const unrollLen = len - (len % 4);
  let i = 0;
  
  for (; i < unrollLen; i += 4) {
    dot += a[i] * b[i] + a[i+1] * b[i+1] + a[i+2] * b[i+2] + a[i+3] * b[i+3];
    na += a[i] * a[i] + a[i+1] * a[i+1] + a[i+2] * a[i+2] + a[i+3] * a[i+3];
    nb += b[i] * b[i] + b[i+1] * b[i+1] + b[i+2] * b[i+2] + b[i+3] * b[i+3];
  }
  
  // Rest
  for (; i < len; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function heapPush(heap, item) {
  heap.push(item);
  let i = heap.length - 1;
  while (i > 0) {
    const parent = Math.floor((i - 1) / 2);
    if (heap[parent].s <= item.s) break;
    heap[i] = heap[parent];
    i = parent;
  }
  heap[i] = item;
}

function heapReplaceRoot(heap, item) {
  let i = 0;
  const length = heap.length;
  const half = length >> 1;
  while (i < half) {
    let left = (i << 1) + 1;
    let right = left + 1;
    let smallest = left;
    if (right < length && heap[right].s < heap[left].s) {
      smallest = right;
    }
    if (heap[smallest].s >= item.s) break;
    heap[i] = heap[smallest];
    i = smallest;
  }
  heap[i] = item;
}

// ============================================================
// NEU: Funktion für RAG mit Quellenangaben
// ============================================================

/**
 * Wie getKnowledgeContextVector, aber mit detaillierten Quelleninfos
 * @param {string} query - Suchanfrage
 * @param {object} options - Optionen
 * @returns {Promise<{context: string, sources: Array}>}
 */
/** Wie getKnowledgeContextVector mit Quellenangaben. Zusatzoptionen des KI-Benchmarks (onChunks, strict, embedding) siehe dort. */
export async function getKnowledgeContextWithSources(query, options = {}) {
  const topK = options.topK || CONFIG.rag.topK || 5;
  const maxChars = options.maxChars || CONFIG.rag.maxContextChars || 2500;
  const threshold = options.threshold ?? CONFIG.rag.scoreThreshold ?? 0.35;
  const filters = options.filters || {};

  await ensureLoaded();
  await ensureEntityIndexLoaded();

  if (options.strict) assertUsableIndex();
  if (!meta || !vectors || !meta.chunks?.length || !vectors.length) {
    logDebug("RAG nicht geladen - kein Kontext", null);
    return { context: "", sources: [] };
  }

  const structured = await getStructuredMatches(query, options, filters, meta.chunks);
  const candidateIndices = filterChunkIndices(meta.chunks, structured.filters);
  const structuredIndices = structured.matches.map((hit) => hit.index);
  const structuredIndexSet = new Set(structuredIndices);

  let embeddingResults = [];
  // Embedding-Fehler (Ollama nicht erreichbar, Modell nicht geladen) dürfen den Chat nicht
  // abbrechen – wie in getKnowledgeContextVector: ohne Vektorsuche weiter, nur strukturierte Treffer.
  let queryEmbedding = null;
  if (structured.matches.length < topK && indexFitsModel(meta, CONFIG.llmEmbedModel)) {
    try {
      queryEmbedding = await embedText(query, options.embedding);
    } catch (error) {
      if (options.strict) throw error;
      logError("RAG: Embedding für Query fehlgeschlagen – nur strukturierte Treffer", { error: String(error) });
    }
  }
  if (queryEmbedding) {
    const results = [];

    for (const i of candidateIndices) {
      if (structuredIndexSet.has(i)) continue;
      const docVec = vectors[i];
      const score = cosineSimilarity(queryEmbedding, docVec);

      if (score >= threshold) {
        results.push({
          index: i,
          score,
          text: currentKnowledgeChunkText(meta.chunks[i]),
          fileName: meta.chunks[i]?.fileName || "unbekannt"
        });
      }
    }

    results.sort((a, b) => b.score - a.score);
    embeddingResults = results.slice(0, Math.max(0, topK - structured.matches.length));
  }

  const mergedResults = [
    ...structured.matches.map((hit) => ({
      index: hit.index,
      score: hit.score ?? 1,
      text: currentKnowledgeChunkText(meta.chunks[hit.index]),
      fileName: meta.chunks[hit.index]?.fileName || "unbekannt",
      structured: true,
      reason: hit.reason
    })),
    ...embeddingResults
  ].slice(0, topK);

  // Context aufbauen
  let context = "";
  let charCount = 0;
  const sources = [], used = [];

  for (const r of mergedResults) {
    if (charCount + r.text.length > maxChars) break;
    
    context += r.text + "\n\n";
    charCount += r.text.length;
    used.push({ id: String(meta.chunks[r.index].id), fileName: r.fileName, text: r.text, score: r.score ?? 1, structured: Boolean(r.structured), reason: r.reason || null });
    
    sources.push({
      fileName: r.fileName,
      score: Math.round((r.score ?? 1) * 100),
      preview: r.text.slice(0, 100) + "...",
      structured: Boolean(r.structured),
      reason: r.reason
    });
  }

  logDebug("RAG mit Quellen", { 
    query: query.slice(0, 50), 
    resultsFound: mergedResults.length,
    sourcesUsed: sources.length,
    structuredHits: structured.matches.length
  });

  options.onChunks?.(used);
  return { context: context.trim(), sources };
}

function assertUsableIndex() {
  if (indexInconsistent || !meta?.chunks?.length || !vectors?.length || !indexFitsModel(meta, CONFIG.llmEmbedModel))
    throw new Error("Wissensindex fehlt, ist inkonsistent oder passt nicht zum Embedding-Modell");
}

let indexDescription = null; // zuletzt berechnete Beschreibung samt zugehörigem Indexstand

/**
 * Stand des geladenen Wissensindex für einen Fingerabdruck. Der Digest umfasst alles, was die Suche beeinflusst: je
 * Abschnitt Kennung, Quelldatei, verwendeten Text, Metadaten (Filter) und Vektor (Reihung) sowie den Namensindex und das Glossar der
 * Stabsbegriffe. Kein Text verlässt diese Funktion.
 * @returns {Promise<{usable:boolean, embedModel:string, embedDigest:string|null, configuredModel:string, documents:number, chunks:number, digest:string|null}>}
 */
export async function describeKnowledgeIndex() {
  await ensureLoaded();
  await ensureEntityIndexLoaded();
  const embedModel = indexEmbedModel(meta);
  const usable = !indexInconsistent && meta.chunks.length > 0 && meta.chunks.length === vectors.length &&
    indexFitsModel(meta, CONFIG.llmEmbedModel);
  if (indexDescription?.meta !== meta || indexDescription.vectors !== vectors || indexDescription.entityIndex !== entityIndex || indexDescription.length !== meta.chunks.length) {
    const hash = createHash("sha256");
    for (const [i, chunk] of meta.chunks.entries()) {
      const text = createHash("sha256").update(currentKnowledgeChunkText(chunk)).digest("hex");
      hash.update(JSON.stringify([String(chunk.id), chunk.fileName || "", text, chunk.meta ?? null]) + "\n");
      if (Array.isArray(vectors[i])) hash.update(new Uint8Array(Float64Array.from(vectors[i]).buffer));
    }
    hash.update(JSON.stringify(entityIndex));
    hash.update(glossaryDigest());
    indexDescription = { meta, vectors, entityIndex, length: meta.chunks.length, digest: hash.digest("hex"),
      documents: new Set(meta.chunks.map((chunk) => chunk.fileName || "")).size };
  }
  return { usable, embedModel, embedDigest: meta.embedDigest || null, configuredModel: CONFIG.llmEmbedModel, documents: indexDescription.documents,
    chunks: meta.chunks.length, digest: usable ? indexDescription.digest : null };
}

/**
 * Liefert einen String mit Knowledge-Kontext (Top-K Chunks).
 *   glossary   true: Stichwortsuche zusätzlich mit den Fachbegriffen aus staff_glossary.json (nur Stabschat)
 * Zusätzliche Optionen für den KI-Modellbenchmark (gleiche Suche, nur nachvollziehbar):
 *   onChunks   erhält die tatsächlich in den Kontext übernommenen Abschnitte
 *   strict     Fehler beim Index oder Embedding abbrechen lassen, statt ohne Treffer weiterzumachen
 *   embedding  Optionen für embedText (bestätigter Server, Zeitlimit)
 */
export async function getKnowledgeContextVector(query, options = {}) {
  await ensureLoaded();
  await ensureEntityIndexLoaded();
  if (options.strict) assertUsableIndex();
  if (!meta || !vectors || !meta.chunks.length || !vectors.length) return "";

  let qEmb;
  const n = Math.min(vectors.length, CONFIG.rag.indexMaxElements);
  const topK = options.topK || CONFIG.rag.topK;
  const maxChars = options.maxChars || CONFIG.rag.maxContextChars;
  const scoreThreshold = options.threshold ?? CONFIG.rag.scoreThreshold ?? 0.3;
  const k = Math.min(topK, n);
  
  if (k === 0) return "";

  const structured = await getStructuredMatches(query, options, options.filters || {}, meta.chunks);
  const candidateIndices = filterChunkIndices(meta.chunks, structured.filters);
  const structuredIndices = structured.matches.map((hit) => hit.index);
  const structuredIndexSet = new Set(structuredIndices);

  let sims = [];
  if (structured.matches.length < k && indexFitsModel(meta, CONFIG.llmEmbedModel)) {
    try {
      qEmb = await embedText(query, options.embedding);
    } catch (error) {
      logError("Embedding für Query fehlgeschlagen", { error: String(error) });
      if (options.strict) throw error;
      return "";
    }
    const qArr = Array.from(qEmb);
    const heap = [];

    for (const i of candidateIndices) {
      if (structuredIndexSet.has(i)) continue;
      const v = vectors[i];
      const s = cosineSimilarity(qArr, v);
      
      // Score-Threshold prüfen
      if (s < scoreThreshold) continue;
      
      const entry = { idx: i, s };

      if (heap.length < k) {
        heapPush(heap, entry);
        continue;
      }

      if (s > heap[0].s) {
        heapReplaceRoot(heap, entry);
      }
    }

    sims = heap.sort((a, b) => b.s - a.s);
  }

  const structuredSorted = structured.matches
    .slice(0, k)
    .map((hit) => ({ idx: hit.index, s: hit.score ?? 1, structured: true, reason: hit.reason }));

  const parts = [];
  const used = [];
  const record = (ch, hit, text) => used.push({ id: String(ch.id), fileName: ch.fileName || "unbekannt", text,
    score: hit.s, structured: Boolean(hit.structured), reason: hit.reason || null });
  let remaining = maxChars;
  const combined = [...structuredSorted, ...sims].slice(0, k);

  for (let i = 0; i < combined.length; i++) {
    const { idx, s, structured: isStructured, reason } = combined[i];
    const ch = meta.chunks[idx];
    if (!ch) continue;
    
    // Kompakteres Format
    const header = isStructured
      ? `[${ch.fileName}|structured${reason ? `:${reason}` : ""}]\n`
      : `[${ch.fileName}|${s.toFixed(2)}]\n`;
    const text = currentKnowledgeChunkText(ch);
    const need = header.length + text.length + 2;
    
    if (need > remaining) {
      if (remaining <= header.length + 10) break;
      const cut = text.slice(0, remaining - header.length - 2);
      parts.push(header + cut);
      record(ch, combined[i], cut);
      break;
    }
    
    parts.push(header + text);
    record(ch, combined[i], text);
    remaining -= need;
    if (remaining <= 0) break;
  }

  const ctx = parts.join("\n\n");
  options.onChunks?.(used);

  logDebug("Vector-Knowledge-Kontext erzeugt", {
    length: ctx.length,
    parts: parts.length,
    topScore: combined[0]?.s?.toFixed(3) || "N/A",
    structuredHits: structured.matches.length
  });

  return ctx;
}

function filterChunkIndices(chunks, filters = {}) {
  const {
    doc_type: docTypeFilter,
    category: categoryFilter,
    municipality,
    bbox,
    useMunicipalityOrBbox,
    bboxDocTypes,
    excludeDocTypes
  } = filters;

  const docTypes = normalizeFilterValues(docTypeFilter);
  const excludedDocTypes = normalizeFilterValues(excludeDocTypes);
  const categories = normalizeFilterValues(categoryFilter);
  const bboxApplyDocTypes = normalizeFilterValues(bboxDocTypes);

  const indices = [];
  for (let i = 0; i < chunks.length; i++) {
    const ch = chunks[i];
    const metaInfo = ch?.meta || {};

    if (excludedDocTypes.length && excludedDocTypes.includes(metaInfo.doc_type)) {
      continue; // geoSource="db": Geo-Dokumente nicht aus dem RAG
    }

    if (docTypes.length) {
      if (!docTypes.includes(metaInfo.doc_type)) continue;
    }

    if (categories.length) {
      if (!categories.includes(metaInfo.category)) continue;
    }

    let municipalityMatch = true;
    let bboxMatch = true;

    if (municipality) {
      const muni = metaInfo.address?.municipality || metaInfo.address?.city || "";
      municipalityMatch = muni.toLowerCase() === municipality.toLowerCase();
    }

    if (bbox && Array.isArray(bbox) && bbox.length === 4) {
      // Only apply bbox to chunks whose doc_type is in bboxDocTypes.
      // Non-geo content (PDFs, text without doc_type match) passes through.
      if (bboxApplyDocTypes.length > 0 && !bboxApplyDocTypes.includes(metaInfo.doc_type)) {
        bboxMatch = true;
      } else {
        const [minLon, minLat, maxLon, maxLat] = bbox.map(Number);
        if (metaInfo.geo?.lat !== undefined && metaInfo.geo?.lon !== undefined) {
          const { lat, lon } = metaInfo.geo;
          bboxMatch = !(lat < minLat || lat > maxLat || lon < minLon || lon > maxLon);
        } else if (Array.isArray(metaInfo.geo?.bbox) && metaInfo.geo.bbox.length === 4) {
          const [bMinLon, bMinLat, bMaxLon, bMaxLat] = metaInfo.geo.bbox;
          bboxMatch = !(bMaxLon < minLon || bMinLon > maxLon || bMaxLat < minLat || bMinLat > maxLat);
        } else {
          bboxMatch = false;
        }
      }
    }

    if (municipality || bbox) {
      if (useMunicipalityOrBbox) {
        if (!(municipalityMatch || bboxMatch)) continue;
      } else if (!municipalityMatch || !bboxMatch) {
        continue;
      }
    }

    indices.push(i);
  }

  if (bbox && process.env.CHATBOT_DEBUG === "1") {
    logDebug("filterChunkIndices: BBOX-Filter angewendet", {
      totalChunks: chunks.length,
      afterFilter: indices.length,
      bbox,
      bboxDocTypes: bboxApplyDocTypes
    });
  }

  return indices;
}

function normalizeFilterValues(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value.filter(Boolean);
  return [value];
}

export { filterChunkIndices };

function normalizeQueryText(value) {
  if (!value || typeof value !== "string") return "";
  return value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.,;:!?]+$/g, "");
}

function detectStructuredFilters(query) {
  const lower = query.toLowerCase();
  const docTypes = [];
  let category = null;

  const wantsStreetStats =
    /(wieviele|wie viele|anzahl)/i.test(lower) &&
    /(gebäude|gebaeude)/i.test(lower) &&
    /(straße|strasse|weg|gasse)/i.test(lower);

  if (wantsStreetStats) {
    docTypes.push("street_stats");
  }

  if (/adresse|wo ist/i.test(lower)) {
    docTypes.push("address", "poi");
  }

  if (/krankenhaus/i.test(lower)) {
    category = "amenity:hospital";
  }

  return {
    docTypes,
    category,
    wantsStreetStats
  };
}

function extractStreetCandidate(query) {
  const patterns = [
    /\bam\s+([A-Za-zÄÖÜäöüß0-9.\-\s]+?)\b/i,
    /\bin der\s+([A-Za-zÄÖÜäöüß0-9.\-\s]+?)\b/i,
    /\bin\s+([A-Za-zÄÖÜäöüß0-9.\-\s]+?)\b/i,
    /\bauf dem\s+([A-Za-zÄÖÜäöüß0-9.\-\s]+?)\b/i
  ];

  for (const pattern of patterns) {
    const match = query.match(pattern);
    if (match?.[1]) {
      return match[1].trim();
    }
  }
  return "";
}

function extractEntityQuery(query) {
  const quotedMatch = query.match(/["„“”']([^"„“”']+)["„“”']/);
  if (quotedMatch?.[1]) return quotedMatch[1].trim();
  const firmaMatch = query.match(/firma\s+([^\n,.!?]+)/i);
  if (firmaMatch?.[1]) return firmaMatch[1].trim();
  return "";
}

function mergeFilterValue(existing, incoming) {
  if (!incoming || (Array.isArray(incoming) && incoming.length === 0)) return existing;
  if (!existing || (Array.isArray(existing) && existing.length === 0)) return incoming;
  const existingArr = Array.isArray(existing) ? existing : [existing];
  const incomingArr = Array.isArray(incoming) ? incoming : [incoming];
  return Array.from(new Set([...existingArr, ...incomingArr]));
}

async function getStructuredMatches(query, options, baseFilters, chunks) {
  const normalizedQuery = normalizeQueryText(query);
  const detected = detectStructuredFilters(query);
  const filters = {
    ...baseFilters
  };

  if (!filters.doc_type && detected.docTypes.length) {
    filters.doc_type = detected.docTypes;
  } else if (filters.doc_type && detected.docTypes.length) {
    filters.doc_type = mergeFilterValue(filters.doc_type, detected.docTypes);
  }

  if (!filters.category && detected.category) {
    filters.category = detected.category;
  }

  const explicitMunicipality = filters.municipality;
  if (!explicitMunicipality && !filters.bbox) {
    const municipalityHit = await findMunicipalityInQuery(query);
    if (municipalityHit) {
      filters.municipality = municipalityHit.municipality;
      filters.bbox = municipalityHit.bbox;
      filters.useMunicipalityOrBbox = true;
    }
  } else if (explicitMunicipality && !filters.bbox) {
    const index = await getMunicipalityIndex();
    const entry = index.find(
      (item) => item.municipality?.toLowerCase() === explicitMunicipality.toLowerCase()
    );
    if (entry?.bbox) {
      filters.bbox = entry.bbox;
      filters.useMunicipalityOrBbox = true;
    }
  }

  const candidateIndices = filterChunkIndices(chunks, filters);
  const matches = new Map();

  const streetCandidate = extractStreetCandidate(query);
  if (streetCandidate) {
    const streetNorm = normalizeStreet(streetCandidate);
    for (const idx of candidateIndices) {
      const ch = chunks[idx];
      const street = ch?.meta?.address?.street_norm || "";
      if (street && street === streetNorm) {
        matches.set(idx, {
          index: idx,
          score: 1.2,
          reason: "street"
        });
      } else if (streetCandidate) {
        const title = normalizeQueryText(ch?.meta?.title || "");
        if (title.includes(normalizeQueryText(streetCandidate))) {
          matches.set(idx, {
            index: idx,
            score: 1.1,
            reason: "street_title"
          });
        }
      }
    }
  }

  const entityQuery = extractEntityQuery(query);
  const normalizedEntity = normalizeQueryText(entityQuery);
  if (normalizedEntity) {
    if (entityIndex && entityIndex[normalizedEntity]) {
      const docIds = entityIndex[normalizedEntity];
      for (const idx of candidateIndices) {
        const ch = chunks[idx];
        if (docIds.includes(ch?.meta?.doc_id)) {
          matches.set(idx, {
            index: idx,
            score: 1.5,
            reason: "entity_index"
          });
        }
      }
    } else {
      for (const idx of candidateIndices) {
        const ch = chunks[idx];
        const title = normalizeQueryText(ch?.meta?.title || "");
        const name = normalizeQueryText(ch?.meta?.name || "");
        if (title.includes(normalizedEntity) || name.includes(normalizedEntity)) {
          matches.set(idx, {
            index: idx,
            score: 1.3,
            reason: "entity_match"
          });
        }
      }
    }
  }

  const queryTokens = normalizedQuery.split(/\s+/).filter((token) => token.length > 2);
  if (queryTokens.length) {
    for (const idx of candidateIndices) {
      const ch = chunks[idx];
      if (!ch?.text) continue;
      const text = normalizeQueryText(ch.text);
      const hasAll = queryTokens.every((token) => text.includes(token));
      if (hasAll) {
        const existing = matches.get(idx);
        const score = (existing?.score || 1) + 0.3;
        matches.set(idx, {
          index: idx,
          score,
          reason: existing?.reason || "keyword"
        });
      }
    }
  }

  // Fachbegriffe der Stabsarbeit: wenige zusätzliche Stichworttreffer, wörtliche Treffer bleiben davor.
  if (options.glossary) {
    for (const idx of staffGlossaryMatches(query, chunks, candidateIndices, { textOf: currentKnowledgeChunkText })) {
      if (!matches.has(idx)) matches.set(idx, { index: idx, score: 1.3, reason: "keyword" });
    }
  }

  const sorted = Array.from(matches.values()).sort((a, b) => b.score - a.score);
  return {
    matches: sorted,
    filters
  };
}

// ============================================================
// Index-Schreibzugriffe serialisieren
// addToVectorRAG / addManyToVectorRAG / removeFromVectorRAG verändern dieselben
// Modul-Arrays (meta/vectors) und schreiben meta.json + embeddings.json komplett neu.
// Laufen zwei Aufrufe gleichzeitig (z.B. Web-Übernahme im Hintergrund + verifizierte
// Antwort), können sich die Schreibvorgänge überkreuzen. -> Warteschlange + atomares
// Schreiben (temp-Datei + rename).
// ============================================================
let indexWriteQueue = Promise.resolve();

function withIndexLock(fn) {
  const run = indexWriteQueue.then(fn, fn);
  indexWriteQueue = run.catch(() => {});
  return run;
}

async function saveIndex() {
  indexWriting = true;
  try {
    const { metaPath, embeddingsPath } = await writeIndexFiles(CONFIG, meta, vectors);
    const [metaStat, embStat] = await Promise.all([fsPromises.stat(metaPath), fsPromises.stat(embeddingsPath)]);
    loadedMetaPath = metaPath;
    lastMetaMtimeMs = metaStat.mtimeMs;
    lastEmbeddingsMtimeMs = embStat.mtimeMs;
  } finally {
    indexWriting = false;
  }
}

function assertIndexWritable() {
  if (indexInconsistent) {
    throw new Error("Vector-Index inkonsistent (meta/embeddings) – bitte Index neu aufbauen (npm run build-index)");
  }
  // Nie Vektoren zweier Modelle in einem Index mischen
  if (!indexFitsModel(meta, CONFIG.llmEmbedModel)) throw new Error(INDEX_MODEL_MISMATCH);
}

// ============================================================
// Funktion zum Hinzufügen von Einträgen ins Vector-RAG
// ============================================================

/**
 * Fügt einen neuen Eintrag zum Vector-RAG hinzu (persistiert in meta.json + embeddings.json)
 * @param {string} text - Der Text für das Embedding
 * @param {object} options - Optionen
 * @param {string} options.fileName - Quellenname (z.B. "user_feedback")
 * @param {string} options.id - Optionale eindeutige ID zur Duplikat-Erkennung
 * @returns {Promise<{success: boolean, id?: string, error?: string}>}
 */
/**
 * Normalisiert ein Embedding zu einem normalen Array.
 * embedText() liefert Float32Array – Array.isArray() ist dafür immer false.
 * Leere oder reine Null-Vektoren (Fehler-Platzhalter von embedTextBatch) werden verworfen.
 * @returns {number[]|null}
 */
function toVector(embedding) {
  if (!embedding) return null;
  const arr = Array.isArray(embedding)
    ? embedding
    : (ArrayBuffer.isView(embedding) ? Array.from(embedding) : null);
  if (!arr || !arr.length || !arr.some((v) => v !== 0)) return null;
  return arr;
}

export function addToVectorRAG(text, options = {}) {
  return withIndexLock(() => addToVectorRAGUnlocked(text, options));
}

async function addToVectorRAGUnlocked(text, { fileName = "user_feedback", id = null } = {}) {
  if (!text || !text.trim()) {
    return { success: false, error: "Leerer Text" };
  }

  try {
    await ensureLoaded();
    assertIndexWritable();

    // Embedding generieren
    const embedding = toVector(await embedText(text.trim()));
    if (!embedding) {
      return { success: false, error: "Embedding fehlgeschlagen" };
    }

    // Duplikat-Check falls ID angegeben
    if (id) {
      const existingIndex = meta.chunks.findIndex(c => c.id === id);
      if (existingIndex >= 0) {
        logDebug("Vector-RAG: Eintrag existiert bereits", { id });
        return { success: true, id, duplicate: true };
      }
    }

    const entryId = id || `vrag_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

    // Zum Memory-Cache hinzufügen
    meta.chunks.push({
      id: entryId,
      text: text.trim(),
      fileName,
      addedAt: Date.now()
    });
    vectors.push(Array.from(embedding));

    // Persistieren
    await saveIndex();

    logDebug("Vector-RAG: Eintrag hinzugefügt", {
      id: entryId,
      fileName,
      totalChunks: meta.chunks.length
    });

    return { success: true, id: entryId };

  } catch (error) {
    logError("Vector-RAG: Fehler beim Hinzufügen", { error: String(error) });
    return { success: false, error: String(error) };
  }
}

/**
 * Fügt mehrere Einträge in einem Durchgang hinzu und schreibt den Index nur EINMAL.
 * (addToVectorRAG schreibt bei jedem Aufruf meta.json + embeddings.json komplett neu –
 * bei vielen Chunks einer Webseite wäre das unnötig teuer.)
 * @param {Array<{text:string, id?:string}>} entries
 * @param {object} options - { fileName }
 * @returns {Promise<{success:boolean, added:number, duplicates:number, failed:number, error?:string}>}
 */
export function addManyToVectorRAG(entries, options = {}) {
  return withIndexLock(() => addManyToVectorRAGUnlocked(entries, options));
}

async function addManyToVectorRAGUnlocked(entries, { fileName = "user_feedback" } = {}) {
  const list = (entries || []).filter((e) => e && typeof e.text === "string" && e.text.trim());
  if (!list.length) return { success: true, added: 0, duplicates: 0, failed: 0 };

  try {
    await ensureLoaded();
    assertIndexWritable();
    const existingIds = new Set(meta.chunks.map((c) => c.id));
    let added = 0;
    let duplicates = 0;
    let failed = 0;

    for (const entry of list) {
      if (entry.id && existingIds.has(entry.id)) {
        duplicates++;
        continue;
      }
      const embedding = toVector(await embedText(entry.text.trim()));
      if (!embedding) {
        failed++;
        continue;
      }
      const entryId = entry.id || `vrag_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
      meta.chunks.push({ id: entryId, text: entry.text.trim(), fileName, addedAt: Date.now() });
      vectors.push(Array.from(embedding));
      existingIds.add(entryId);
      added++;
    }

    if (added > 0) await saveIndex();

    logDebug("Vector-RAG: Einträge hinzugefügt", { fileName, added, duplicates, failed, totalChunks: meta.chunks.length });
    return { success: failed === 0, added, duplicates, failed };
  } catch (error) {
    logError("Vector-RAG: Fehler beim Hinzufügen (Batch)", { error: String(error) });
    return { success: false, added: 0, duplicates: 0, failed: list.length, error: String(error) };
  }
}

/**
 * Entfernt einen Eintrag aus dem Vector-RAG anhand der ID
 * @param {string} id - Die ID des Eintrags
 * @returns {Promise<{success: boolean, error?: string}>}
 */
export function removeFromVectorRAG(id) {
  return withIndexLock(() => removeFromVectorRAGUnlocked(id));
}

async function removeFromVectorRAGUnlocked(id) {
  if (!id) {
    return { success: false, error: "Keine ID angegeben" };
  }

  try {
    await ensureLoaded();
    assertIndexWritable();

    const index = meta.chunks.findIndex(c => c.id === id);
    if (index < 0) {
      logDebug("Vector-RAG: Eintrag nicht gefunden", { id });
      return { success: false, error: "Eintrag nicht gefunden" };
    }

    // Aus Memory-Cache entfernen
    meta.chunks.splice(index, 1);
    vectors.splice(index, 1);

    // Persistieren
    await saveIndex();

    logDebug("Vector-RAG: Eintrag entfernt", { id });

    return { success: true };

  } catch (error) {
    logError("Vector-RAG: Fehler beim Entfernen", { error: String(error) });
    return { success: false, error: String(error) };
  }
}
