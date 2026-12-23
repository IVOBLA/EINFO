import {operationalChildren} from "./utils/operationalChildren.mjs";
// server/chatbotRunner.js
// Runner für Chatbot-Server und Worker (ähnlich wie ffRunner.js)

import { spawn, execSync } from "child_process";
import path from "path";
import fs from "fs";
import fsp from "fs/promises";
import { fileURLToPath } from "url";
import { chatbotDatabaseEnvironment } from "./db/workerEnvironment.mjs";
import { chatbotIngestEnvironment } from "./utils/chatbotIngestEnvironment.mjs";
import { normalizeTaskConfig } from "./utils/llmTaskConfig.mjs";
import { createConfigModuleStore } from "./services/configModuleStore.mjs";
import { describeIndexFiles, embeddingEnvironment, embeddingReloaded, embeddingSettings, indexEmbedModel, indexFitsModel, installedModelDigest } from "./utils/knowledgeIndex.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Chatbot-Verzeichnis
const CHATBOT_DIR = path.resolve(__dirname, "..", "chatbot");
const CHATBOT_SERVER_SCRIPT = path.join(CHATBOT_DIR, "server", "index.js");
const WORKER_SCRIPT = path.join(__dirname, "chatbot_worker.js");
// RAG index_builder.js erstellt meta.json + embeddings.json (korrektes Format für RAG-System)
const INGEST_SCRIPT = path.join(CHATBOT_DIR, "server", "rag", "index_builder.js");
const KNOWLEDGE_DIR = path.join(CHATBOT_DIR, "knowledge");

// Prozess-Referenzen
let chatbotProcess = null;
let workerProcess = null;
let chatbotStarting = false;
let workerStarting = false;
let chatbotStopping = false;
let workerStopping = false;
let lastChatbotStart = null;
let lastWorkerStart = null;
let chatbotEmbedModel = null; // Embedding-Modell, mit dem der laufende Chatbot gestartet wurde
let chatbotEmbedEnv = {};
let operationalCore=false;
// Select once in the parent runtime before launching either subprocess.
export function configureChatbotOperationalCore(enabled){
  if(processIsAlive(chatbotProcess)||processIsAlive(workerProcess))throw Error("Chatbot-Betriebsart nur vor Prozessstart umschaltbar");
  operationalCore=enabled===true;
}

const CHATBOT_BASE_URL = process.env.CHATBOT_BASE_URL
  || `http://127.0.0.1:${process.env.CHATBOT_PORT || "3100"}`;

// Health-Check: Prüft ob der Chatbot-Server tatsächlich auf Port 3100 antwortet
async function checkChatbotHealth() {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2000);
    const res = await fetch(`${CHATBOT_BASE_URL}/api/health`, {
      method: "GET",
      signal: controller.signal,
    });
    clearTimeout(timeout);
    return res.ok;
  } catch {
    return false;
  }
}

function processIsAlive(proc) {
  if (!proc) return false;

  // Prüfe zuerst ob der Prozess bereits als beendet markiert ist
  if (proc.killed || proc.exitCode !== null) return false;

  try {
    // Signal 0 sendet kein Signal, prüft nur ob Prozess existiert
    // Funktioniert auf Unix-Systemen zuverlässig
    process.kill(proc.pid, 0);
    return true;
  } catch (err) {
    // ESRCH: Prozess existiert nicht
    // EPERM: Keine Berechtigung (Prozess existiert aber)
    if (err.code === "EPERM") return true;
    return false;
  }
}

export async function waitForChatbotReady({ timeoutMs = 20000, intervalMs = 750 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = chatbotStatus();
    if (!status.chatbot.running) {
      return {
        ok: false,
        error: "Chatbot-Prozess wurde direkt nach dem Start beendet.",
        status: await chatbotStatusWithHealth().catch(() => status),
      };
    }

    const ready = await checkChatbotHealth();
    if (ready) {
      return {
        ok: true,
        status: await chatbotStatusWithHealth().catch(() => status),
      };
    }

    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }

  const status = await chatbotStatusWithHealth().catch(() => chatbotStatus());
  return {
    ok: false,
    error: "Chatbot-Healthcheck innerhalb des Zeitlimits nicht erreichbar.",
    status,
  };
}

// ===================== STATUS =====================

export function chatbotStatus() {
  return {
    chatbot: {
      running: processIsAlive(chatbotProcess),
      starting: chatbotStarting,
      stopping: chatbotStopping,
      pid: chatbotProcess?.pid || null,
      lastStart: lastChatbotStart,
    },
    worker: {
      running: processIsAlive(workerProcess),
      starting: workerStarting,
      stopping: workerStopping,
      pid: workerProcess?.pid || null,
      lastStart: lastWorkerStart,
    },
  };
}

// Async version mit Health-Check
export async function chatbotStatusWithHealth() {
  const status = chatbotStatus();
  status.chatbot.ready = status.chatbot.running ? await checkChatbotHealth() : false;
  return status;
}

// ===================== KI EIN/AUS =====================
// EINFO_AI_ENABLED=0 in server/.env -> System läuft vollständig ohne KI
// (kein Chatbot-/Worker-Start, Client blendet KI-Funktionen aus).
export function isAiEnabled() {
  const v = String(process.env.EINFO_AI_ENABLED ?? "1").trim().toLowerCase();
  return !(v === "0" || v === "false" || v === "nein" || v === "off");
}

function assertAiEnabled() {
  if (!isAiEnabled()) {
    throw new Error("KI-Funktionen sind deaktiviert (EINFO_AI_ENABLED=0 in server/.env).");
  }
}

// ===================== CHATBOT SERVER =====================

async function readLlmConfig() {
  return normalizeTaskConfig(await createConfigModuleStore("llmTasks").get());
}

// Eine Wartungssperre prüft operationalChildren.start() vor dem Start erneut
async function readEmbeddingConfig() {
  return operationalChildren.prepare(readLlmConfig).catch((err) => {
    console.warn("[CHATBOT] KI-Konfiguration nicht lesbar, Embedding-Modell laut server/.env:", err?.message || err);
    return null;
  });
}

export async function chatbotServerStart() {
  assertAiEnabled();
  if (chatbotStarting) throw new Error("Chatbot-Start läuft bereits…");
  if (chatbotStopping) throw new Error("Chatbot-Stop läuft noch – bitte kurz warten.");
  if (processIsAlive(chatbotProcess)) throw new Error("Chatbot läuft bereits.");

  chatbotStarting = true;
  try {
    const llmConfig = await readEmbeddingConfig();
    const embedEnv = embeddingEnvironment(llmConfig);
    const childEnv = {
      ...chatbotDatabaseEnvironment(),
      ...embedEnv,
      EINFO_CORE_CHATBOT: operationalCore ? "1" : "0",
      OLLAMA_NUM_GPU: process.env.OLLAMA_NUM_GPU || "99",
      CUDA_VISIBLE_DEVICES: process.env.CUDA_VISIBLE_DEVICES || "0",
      LLM_BASE_URL: process.env.LLM_BASE_URL || "http://127.0.0.1:11434",
      LLM_CHAT_MODEL: process.env.LLM_CHAT_MODEL || "llama3.1:8b",
      LLM_CHAT_TIMEOUT_MS: process.env.LLM_CHAT_TIMEOUT_MS || "60000",
      LLM_SIM_TIMEOUT_MS: process.env.LLM_SIM_TIMEOUT_MS || "300000",
      LLM_EMBED_TIMEOUT_MS: process.env.LLM_EMBED_TIMEOUT_MS || "30000",
      LLM_NUM_CTX: process.env.LLM_NUM_CTX || "8192",
      LLM_NUM_BATCH: process.env.LLM_NUM_BATCH || "512",
      RAG_DIM: process.env.RAG_DIM || "1024",
      RAG_TOP_K: process.env.RAG_TOP_K || "5",
      RAG_MAX_CTX: process.env.RAG_MAX_CTX || "2500",
      RAG_SCORE_THRESHOLD: process.env.RAG_SCORE_THRESHOLD || "0.35",
      CHATBOT_DEBUG: process.env.CHATBOT_DEBUG || "1",
      CHATBOT_PROFILE: process.env.CHATBOT_PROFILE || "llama_8b_gpu",
      CHATBOT_PORT: process.env.CHATBOT_PORT || "3100",
      CHATBOT_HOST: process.env.CHATBOT_HOST || "127.0.0.1",
    };

    chatbotProcess = operationalChildren.start(process.execPath, [CHATBOT_SERVER_SCRIPT], {
      env: childEnv,
      cwd: path.join(CHATBOT_DIR, "server"),
      stdio: ["ignore", "inherit", "inherit"],
      detached: false,
      windowsHide: true,
    });

    lastChatbotStart = new Date().toISOString();
    chatbotEmbedModel = embeddingSettings(llmConfig).model;
    chatbotEmbedEnv = embedEnv;

    chatbotProcess.once("exit", (code, signal) => {
      chatbotProcess = null;
      chatbotStarting = false;
      chatbotStopping = false;
      console.log(`[CHATBOT] Server beendet (code=${code}, sig=${signal})`);
    });

    console.log(`[CHATBOT] Server gestartet (PID=${chatbotProcess.pid})`);
    return chatbotStatus();
  } finally {
    chatbotStarting = false;
  }
}

export async function chatbotServerStop() {
  if (!processIsAlive(chatbotProcess)) {
    chatbotProcess = null;
    return { ok: true, note: "Chatbot läuft nicht." };
  }
  if (chatbotStopping) return { ok: true, note: "Stop läuft bereits…" };

  chatbotStopping = true;
  const pid = chatbotProcess.pid;

  const waitForExit = (ms) =>
    new Promise((resolve) => {
      const done = () => resolve(true);
      const to = setTimeout(() => resolve(false), ms);
      chatbotProcess.once("exit", () => {
        clearTimeout(to);
        done();
      });
    });

  try {
    try {
      chatbotProcess.kill("SIGTERM");
    } catch {}
    const soft = await waitForExit(2000);
    if (soft) {
      chatbotProcess = null;
      chatbotStopping = false;
      return { ok: true, mode: "soft" };
    }

    // Hard kill
    if (process.platform === "win32") {
      await new Promise((res) => {
        const killer = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
          windowsHide: true,
          stdio: "ignore",
        });
        killer.on("close", () => res());
        killer.on("error", () => res());
      });
    } else {
      try {
        process.kill(pid, "SIGKILL");
      } catch {}
    }

    await waitForExit(500);
    return { ok: true, mode: "hard" };
  } finally {
    chatbotProcess = null;
    chatbotStopping = false;
  }
}

// ===================== WORKER =====================

export async function workerStart() {
  assertAiEnabled();
  if (workerStarting) throw new Error("Worker-Start läuft bereits…");
  if (workerStopping) throw new Error("Worker-Stop läuft noch – bitte kurz warten.");
  if (processIsAlive(workerProcess)) throw new Error("Worker läuft bereits.");

  workerStarting = true;
  try {
    // Der Worker schreibt und sucht Erinnerungen der Simulation. Seine Vektoren müssen zum laufenden Chatbot passen,
    // auch wenn im Adminpanel schon ein anderes Modell gespeichert, der Index aber noch nicht neu aufgebaut ist.
    const embedEnv = processIsAlive(chatbotProcess) ? chatbotEmbedEnv : embeddingEnvironment(await readEmbeddingConfig());
    const childEnv = { ...chatbotDatabaseEnvironment(process.env, { geoAccess: false }), ...embedEnv };
    childEnv.EINFO_CORE_CHATBOT=operationalCore?"1":"0";

    workerProcess = operationalChildren.start(process.execPath, [WORKER_SCRIPT], {
      env: childEnv,
      cwd: __dirname,
      stdio: ["ignore", "inherit", "inherit"],
      detached: false,
      windowsHide: true,
    });

    lastWorkerStart = new Date().toISOString();

    workerProcess.once("exit", (code, signal) => {
      workerProcess = null;
      workerStarting = false;
      workerStopping = false;
      console.log(`[CHATBOT-WORKER] beendet (code=${code}, sig=${signal})`);
    });

    console.log(`[CHATBOT-WORKER] gestartet (PID=${workerProcess.pid})`);
    return chatbotStatus();
  } finally {
    workerStarting = false;
  }
}

export async function workerStop() {
  if (!processIsAlive(workerProcess)) {
    workerProcess = null;
    return { ok: true, note: "Worker läuft nicht." };
  }
  if (workerStopping) return { ok: true, note: "Stop läuft bereits…" };

  workerStopping = true;
  const pid = workerProcess.pid;

  const waitForExit = (ms) =>
    new Promise((resolve) => {
      const done = () => resolve(true);
      const to = setTimeout(() => resolve(false), ms);
      workerProcess.once("exit", () => {
        clearTimeout(to);
        done();
      });
    });

  try {
    try {
      workerProcess.kill("SIGTERM");
    } catch {}
    const soft = await waitForExit(2000);
    if (soft) {
      workerProcess = null;
      workerStopping = false;
      return { ok: true, mode: "soft" };
    }

    // Hard kill
    if (process.platform === "win32") {
      await new Promise((res) => {
        const killer = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
          windowsHide: true,
          stdio: "ignore",
        });
        killer.on("close", () => res());
        killer.on("error", () => res());
      });
    } else {
      try {
        process.kill(pid, "SIGKILL");
      } catch {}
    }

    await waitForExit(500);
    return { ok: true, mode: "hard" };
  } finally {
    workerProcess = null;
    workerStopping = false;
  }
}

// ===================== BEIDE ZUSAMMEN =====================

export async function syncAiAnalysisLoop() {
  const status = chatbotStatus();
  if (!isAiEnabled()) {
    return { ok: false, skipped: "KI deaktiviert.", status };
  }
  if (!status.chatbot.running) {
    return { ok: false, skipped: "Chatbot läuft nicht.", status };
  }
  try {
    const res = await fetch(`${CHATBOT_BASE_URL}/api/situation/analysis-loop/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({})
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return { ok: false, error: text || `HTTP ${res.status}`, status };
    }
    const data = await res.json().catch(() => ({}));
    return { ok: true, data, status };
  } catch (err) {
    return { ok: false, error: err?.message || String(err), status };
  }
}

export async function startAll() {
  const results = { chatbot: null, worker: null };

  // Chatbot starten (Worker wird separat mit Simulation gestartet)
  if (!processIsAlive(chatbotProcess)) {
    try {
      results.chatbot = await chatbotServerStart();
    } catch (err) {
      results.chatbot = { error: err.message };
    }
  } else {
    results.chatbot = { note: "Chatbot läuft bereits" };
  }

  // Worker wird NICHT mehr automatisch gestartet - er startet mit der Simulation
  results.worker = { note: "Worker startet automatisch mit Simulation" };

  await syncAiAnalysisLoop();

  return { ok: true, results, status: chatbotStatus() };
}

export async function stopAll() {
  const results = { chatbot: null, worker: null };

  // Worker zuerst stoppen
  try {
    results.worker = await workerStop();
  } catch (err) {
    results.worker = { error: err.message };
  }

  // Dann Chatbot stoppen
  try {
    results.chatbot = await chatbotServerStop();
  } catch (err) {
    results.chatbot = { error: err.message };
  }

  return { ok: true, results, status: chatbotStatus() };
}

// ===================== INGEST =====================

// Der Index-Builder läuft ohne Config-Datenbankzugang (geoAccess:false entfernt die Zugangsdaten). Den im
// Adminpanel gewählten Embedding-Server daher hier auflösen und übergeben – sonst würde der Index still mit dem
// lokalen Ollama gebaut (fehlt dort das Embedding-Modell, entstünden Null-Vektoren im Index).
export async function runIngest() {
  const result = await operationalChildren.prepare(()=>runIngestPrepared());
  return { ...result, ...await switchChatbotEmbedding(result.embedModel) };
}

/** Neustart nach einem Modellwechsel nötig? Ein laufender Worker (Simulation) wird nie unterbrochen. */
export function embeddingSwitch({ running, workerRunning, current, next }) {
  if (!running || !next || indexFitsModel({ embedModel: current }, next)) return "none";
  return workerRunning ? "manual" : "restart";
}

// Der Chatbot übernimmt das Embedding-Modell beim Start. Bis zum fertigen Index sucht er mit altem Modell und altem
// Index weiter, erst danach wird umgeschaltet.
async function switchChatbotEmbedding(next) {
  const action = embeddingSwitch({ running: processIsAlive(chatbotProcess), workerRunning: processIsAlive(workerProcess),
    current: chatbotEmbedModel, next });
  if (action === "none") return {};
  const manual = "Knowledge-Index erfolgreich aktualisiert. Bitte den Chatbot neu starten, damit er das neue Embedding-Modell verwendet.";
  if (action === "manual") return { message: manual };
  try {
    await chatbotServerStop();
    await chatbotServerStart();
    return { message: "Knowledge-Index erfolgreich aktualisiert. Der Chatbot wurde mit dem neuen Embedding-Modell neu gestartet." };
  } catch (err) {
    console.error("[INGEST] Chatbot-Neustart nach Modellwechsel fehlgeschlagen:", err?.message || err);
    return { message: manual };
  }
}

async function runIngestPrepared() {
  let ingestEnv, embedModel;
  try {
    const llmConfig = await readLlmConfig();
    ingestEnv = chatbotIngestEnvironment(llmConfig);
    embedModel = embeddingSettings(llmConfig).model;
  } catch (err) {
    throw new Error(`Indexierung abgebrochen: Embedding-Server nicht ermittelbar (${err.message || err})`);
  }
  const embedBaseUrl=ingestEnv.EINFO_INGEST_EMBED_BASE_URL;

  return new Promise((resolve, reject) => {
    console.log("[INGEST] Starte Knowledge-Indexierung (RAG index_builder)…",
      embedBaseUrl ? `Embedding-Server: ${embedBaseUrl}` : "Embedding-Server: lokal");

    const ingestProcess = operationalChildren.start(process.execPath, [INGEST_SCRIPT], {
      cwd: path.join(CHATBOT_DIR, "server", "rag"),
      env: ingestEnv,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });

    let stdout = "";
    let stderr = "";

    ingestProcess.stdout.on("data", (data) => {
      stdout += data.toString();
    });

    ingestProcess.stderr.on("data", (data) => {
      stderr += data.toString();
    });

    ingestProcess.once("close", (code) => {
      if (code === 0) {
        console.log("[INGEST] Erfolgreich abgeschlossen");
        resolve({
          ok: true,
          code,
          embedModel,
          stdout: stdout.trim(),
          stderr: stderr.trim(),
        });
      } else {
        console.error("[INGEST] Fehlgeschlagen:", stderr || stdout);
        reject(new Error(`Ingest fehlgeschlagen (code=${code}): ${stderr || stdout}`));
      }
    });

    ingestProcess.once("error", (err) => {
      reject(err);
    });
  });
}

/** Passt der Index zum eingestellten Embedding-Modell? Sonst ist die Vektorsuche aus. null = kein lesbarer Index */
export async function knowledgeIndexStatus() {
  try {
    const { meta, ...details } = await describeIndexFiles({
      knowledgeIndexDir: path.join(CHATBOT_DIR, "knowledge_index"),
      knowledgeIndexLocalDir: path.join(CHATBOT_DIR, "data", "knowledge_index"),
    });
    const config = await readLlmConfig().catch(() => null), { model: embedModel } = embeddingSettings(config);
    const fits = indexFitsModel(meta, embedModel);
    // Gleicher Name, anderes Modell? Nur abfragen, wenn der Index eine Kennung trägt.
    const reloaded = fits && Boolean(config && meta.embedDigest) &&
      embeddingReloaded(meta.embedDigest, await installedModelDigest(chatbotIngestEnvironment(config).EINFO_INGEST_EMBED_BASE_URL, embedModel));
    return { builtWith: indexEmbedModel(meta), embedModel, fits, reloaded, ...details };
  } catch {
    return null;
  }
}

// ===================== KNOWLEDGE FILES =====================

/**
 * Resolve a relative path safely within KNOWLEDGE_DIR.
 * Prevents path traversal attacks (e.g. "../server/.env").
 */
export function safeResolveKnowledgePath(relPath) {
  const normalized = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/g, "");
  const abs = path.resolve(KNOWLEDGE_DIR, normalized);
  const base = path.resolve(KNOWLEDGE_DIR);
  if (!abs.startsWith(base + path.sep) && abs !== base) {
    throw Object.assign(new Error("Ungültiger Dateipfad: Zugriff außerhalb des Knowledge-Verzeichnisses"), { status: 400 });
  }
  return abs;
}

export async function listKnowledgeFiles() {
  await fsp.mkdir(KNOWLEDGE_DIR, { recursive: true });
  const files = [];

  async function walk(dir) {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      const relPath = path.relative(KNOWLEDGE_DIR, fullPath).replace(/\\/g, "/");
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile()) {
        const stat = await fsp.stat(fullPath);
        files.push({
          name: entry.name,
          relPath,
          ext: path.extname(entry.name).toLowerCase(),
          size: stat.size,
          modified: stat.mtime.toISOString(),
          isDir: false,
        });
      }
    }
  }

  await walk(KNOWLEDGE_DIR);
  return files.sort((a, b) => b.modified.localeCompare(a.modified));
}

export async function saveKnowledgeFile(filename, content, targetSubdir = "") {
  const safeName = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, "_");
  const relTarget = targetSubdir ? path.join(targetSubdir, safeName) : safeName;
  const filePath = safeResolveKnowledgePath(relTarget);

  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  await fsp.writeFile(filePath, content);

  const displayName = path.relative(KNOWLEDGE_DIR, filePath).replace(/\\/g, "/");
  console.log(`[KNOWLEDGE] Datei gespeichert: ${displayName}`);

  return { ok: true, filename: displayName, path: filePath };
}

export async function deleteKnowledgeFile(relPath) {
  const filePath = safeResolveKnowledgePath(relPath);

  await fsp.unlink(filePath);
  const displayName = path.relative(KNOWLEDGE_DIR, filePath).replace(/\\/g, "/");
  console.log(`[KNOWLEDGE] Datei gelöscht: ${displayName}`);

  return { ok: true, filename: displayName };
}

export { KNOWLEDGE_DIR };
