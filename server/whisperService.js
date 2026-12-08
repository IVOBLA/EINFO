// server/whisperService.js
//
// Steuert den Whisper-Dienst (whisper.cpp `whisper-server`) als Kindprozess des Servers:
//   - an/aus über die Konfiguration (Adminpanel), Autostart beim Serverstart
//   - niedrige Priorität, damit Server und KI-Analysen nicht ausgebremst werden
//   - Warteschlange (1 Auftrag gleichzeitig) für die Transkription
// Pfade kommen NICHT aus der API: WHISPER_DIR (Standard ~/whisper.cpp) bzw. WHISPER_BIN.

import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { DEFAULT_SPEECH_CONFIG, buildWhisperPrompt, inferenceTimeoutMs, sanitizeSpeechConfig, whisperNeedsRestart } from "./utils/speechConfig.js";
import {createConfigModuleStore} from "./services/configModuleStore.mjs";
import { JobQueue } from "./utils/jobQueue.js";
import { cleanWhisperText } from "./utils/whisperText.js";

const READY_TIMEOUT_MS = 90_000;   // Modell laden kann dauern
const MAX_RESTARTS = 3;

const fail = (status, message) => Object.assign(new Error(message), { status });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createWhisperService({ env = process.env, logger = console, spawnFn = spawn, fetchFn = fetch,configStore=createConfigModuleStore("speech") }={}) {
  const whisperDir = env.WHISPER_DIR || path.join(os.homedir(), "whisper.cpp");
  const binary = env.WHISPER_BIN
    || path.join(whisperDir, "build", "bin", process.platform === "win32" ? "whisper-server.exe" : "whisper-server");

  let config = sanitizeSpeechConfig(DEFAULT_SPEECH_CONFIG);
  const queue = new JobQueue({ concurrency: 1, maxQueue: config.whisper.maxQueue });
  let child = null;
  let status = "stopped"; // stopped | starting | running | error
  let lastError = "";
  let startedAt = null;
  let stopping = false;
  let restarts = [];
  let startPromise = null;
  let configTail=Promise.resolve();
  let loaded=false;
  const serialize=fn=>{const result=configTail.then(fn,fn);configTail=result.catch(()=>{});return result;};

  const modelPath = (cfg = config) => path.join(whisperDir, "models", `ggml-${cfg.whisper.model}.bin`);
  // Installierte Modelle (models/ggml-<name>.bin) – das Adminpanel bietet nur diese zur Auswahl an.
  // Dateien wie "for-tests-ggml-*.bin" aus dem whisper.cpp-Repo zählen nicht.
  const installedModels = () => {
    try {
      return fs.readdirSync(path.join(whisperDir, "models"))
        .map((f) => /^ggml-([A-Za-z0-9][A-Za-z0-9._-]*)\.bin$/.exec(f))
        .filter(Boolean)
        .map((m) => {
          let bytes = 0;
          try { bytes = fs.statSync(path.join(whisperDir, "models", m[0])).size; } catch { /* weg */ }
          return { name: m[1], mb: Math.round(bytes / 1048576) };
        })
        .filter((m) => m.mb >= 1) // abgebrochene/leere Downloads ausblenden
        .sort((a, b) => a.mb - b.mb || a.name.localeCompare(b.name));
    } catch { return []; }
  };
  const installed = (cfg = config) => ({
    binary: fs.existsSync(binary),
    model: fs.existsSync(modelPath(cfg)),
    models: installedModels(),
  });

  async function applyRuntime(next){
    const previous=config,changed=!loaded||JSON.stringify(previous)!==JSON.stringify(next);
    config=next;loaded=true;
    queue.maxQueue=next.whisper.maxQueue;
    if(!changed)return null;
    try{
      if(!next.whisper.enabled){if(child)await stop();}
      else if(status!=="running"&&status!=="starting")await start();
      else if(whisperNeedsRestart(previous,next)){await stop();await start();}
      return null;
    }catch(error){return error.message;}
  }
  async function readVerified(){
    try{
      const raw=await configStore.get();
      if(raw?.version!==1||typeof raw?.whisper?.enabled!=="boolean"||!raw.roles||typeof raw.roles!=="object"||Array.isArray(raw.roles))
        throw fail(503,"Spracheingabe-Konfiguration ungültig");
      return sanitizeSpeechConfig(raw);
    }catch(error){
      // No prior permission remains valid after an unavailable configuration.
      config=sanitizeSpeechConfig(DEFAULT_SPEECH_CONFIG);loaded=false;
      if(child)await stop();
      throw error;
    }
  }
  function loadConfig(){
    return serialize(async()=>{const next=await readVerified();await applyRuntime(next);return config;});
  }

  const baseUrl = () => `http://127.0.0.1:${config.whisper.port}`;

  async function waitReady(proc) {
    const until = Date.now() + READY_TIMEOUT_MS;
    while (Date.now() < until) {
      if (proc.exitCode !== null || proc.killed) throw new Error("Whisper-Prozess wurde beendet");
      try {
        const r = await fetchFn(`${baseUrl()}/`, { signal: AbortSignal.timeout(1500) });
        if (r) return;
      } catch { /* noch nicht bereit */ }
      await sleep(400);
    }
    throw new Error("Whisper-Dienst wurde nicht rechtzeitig bereit");
  }

  function doStart() {
    const inst = installed();
    if (!inst.binary) throw fail(412, `whisper-server nicht gefunden (${binary}) – Installation: script/install_whisper.sh`);
    if (!inst.model) throw fail(412, `Whisper-Modell fehlt (${modelPath()}) – Installation: script/install_whisper.sh --nur-modell ${config.whisper.model}`);

    status = "starting"; lastError = ""; stopping = false;
    const w = config.whisper;
    const proc = spawnFn(binary, [
      "-m", modelPath(), "-l", w.language, "-t", String(w.threads),
      "--host", "127.0.0.1", "--port", String(w.port),
    ], { stdio: ["ignore", "pipe", "pipe"], cwd: whisperDir });
    child = proc;
    try { os.setPriority(proc.pid, 10); } catch { /* ohne Berechtigung egal */ }

    let tail = "";
    const keep = (d) => { tail = (tail + d.toString()).slice(-600); };
    proc.stdout?.on("data", keep);
    proc.stderr?.on("data", keep);
    proc.on("error", (e) => { lastError = e.message; status = "error"; });
    proc.on("exit", (code, sig) => {
      if (child === proc) child = null;
      startedAt = null;
      if (stopping) { status = "stopped"; return; }
      lastError = `Whisper-Prozess beendet (Code ${code ?? sig}). ${tail.trim().split("\n").slice(-2).join(" ")}`.trim();
      status = "error";
      logger.warn?.("[speech]", lastError);
      const now = Date.now();
      restarts = restarts.filter((t) => now - t < 5 * 60_000);
      if (config.whisper.enabled && restarts.length < MAX_RESTARTS) {
        restarts.push(now);
        setTimeout(() => { if (config.whisper.enabled && !child) restart().catch(() => {}); }, 3000);
      }
    });

    return waitReady(proc).then(() => {
      status = "running"; startedAt = new Date().toISOString();
      logger.log?.(`[speech] Whisper-Dienst läuft (Port ${w.port}, Modell ${w.model}, ${w.threads} Threads)`);
    }).catch(async (e) => {
      lastError = e.message; status = "error";
      await stop();
      status = "error";
      throw e;
    });
  }

  function start() {
    if (status === "running") return Promise.resolve();
    if (startPromise) return startPromise;
    try { startPromise = doStart(); } catch (e) { status = "error"; lastError = e.message; return Promise.reject(e); }
    return startPromise.finally(() => { startPromise = null; });
  }

  async function stop() {
    const proc = child;
    stopping = true;
    if (!proc) { status = status === "error" ? "error" : "stopped"; return; }
    await new Promise((resolve) => {
      const t = setTimeout(() => { try { proc.kill("SIGKILL"); } catch { /* weg */ } }, 5000);
      proc.once("exit", () => { clearTimeout(t); resolve(); });
      try { proc.kill("SIGTERM"); } catch { resolve(); }
    });
    child = null; status = "stopped"; startedAt = null;
  }

  function killSync() { try { child?.kill("SIGKILL"); } catch { /* weg */ } }

  /** Neue Konfiguration speichern und den Dienst passend an/aus/neu starten */
  function applyConfig(input,actor) {
    return serialize(async()=>{
      const next=await configStore.update(()=>sanitizeSpeechConfig(input),actor);
      const startError=await applyRuntime(sanitizeSpeechConfig(next));
      return {config,startError};
    });
  }

  function restart() {
    return serialize(async()=>{
      const next=await readVerified();
      await stop();
      config=next;loaded=true;queue.maxQueue=next.whisper.maxQueue;
      if(config.whisper.enabled)await start();
    });
  }

  async function transcribe(wav, { signal, low = false, authorize, context = "" } = {}) {
    async function checkPermission(){
      const verified=await loadConfig();
      if(authorize&&!authorize(verified))throw fail(403,"Spracheingabe ist für Ihre Rolle nicht mehr freigegeben");
    }
    await checkPermission();
    if (!config.whisper.enabled || status !== "running") throw fail(503, "Whisper-Dienst läuft nicht");
    return queue.push(async () => {
      await checkPermission();
      if (!config.whisper.enabled || status !== "running") throw fail(503, "Whisper-Dienst läuft nicht");
      const w = config.whisper;
      const form = new FormData();
      form.append("file", new Blob([wav], { type: "audio/wav" }), "audio.wav");
      form.append("response_format", "json");
      form.append("temperature", "0.0");
      form.append("language", w.language);
      // Live-Blöcke: bisher erkannter Text als Kontext -> einheitliche Schreibweise über Blockgrenzen
      const prompt = buildWhisperPrompt(w.prompt, context);
      if (prompt) form.append("prompt", prompt);
      const timeout = AbortSignal.timeout(inferenceTimeoutMs(w.maxSeconds));
      const res = await fetchFn(`${baseUrl()}/inference`, {
        method: "POST", body: form,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (!res.ok) throw fail(502, `Whisper-Dienst antwortete mit ${res.status}`);
      const data = await res.json().catch(() => null);
      if (!data || typeof data.text !== "string") throw fail(502, "Unerwartete Antwort des Whisper-Dienstes");
      // Phantomtexte bei Stille ("Danke.", "[MUSIK]" …) verwerfen
      return cleanWhisperText(data.text);
    }, { low });
  }

  function getStatus() {
    return {
      status, lastError, startedAt, pid: child?.pid ?? null,
      installed: installed(), queue: queue.stats, whisperDir,
    };
  }

  return { loadConfig, getConfig: loadConfig, applyConfig, start, stop, restart, killSync, transcribe, getStatus };
}
