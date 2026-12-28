// server/chatbot_worker.js – Takt der Übungssimulation. Läuft nur, solange eine Übung aktiv ist, und löst im eingestellten
// Abstand einen Schritt beim Chatbot aus. Regeln, Pausen und Schreibzugriffe liegen im Hauptserver (operationalScenarioRun.mjs).
import fs from "fs";
import fsPromises from "fs/promises";
import path from "path";
import { fetchWorkerConfig } from "./utils/workerConfig.mjs";
import { createWorkerConfigLoop } from "./utils/workerConfigLoop.mjs";
import { longWaitDispatcher } from "./utils/longWaitDispatcher.mjs";
import { writeFileAtomic } from "./utils/atomicFile.mjs";

const CHATBOT = `http://127.0.0.1:${process.env.CHATBOT_PORT || "3100"}/api/sim/`;
const LOG_DIR = path.join(process.cwd(), "logs");
fs.mkdirSync(LOG_DIR, { recursive: true });
const WORKER_LOG_FILE = path.join(LOG_DIR, "chatbot_worker.log"), REJECTED_LOG_FILE = path.join(LOG_DIR, "ops_verworfen.log");
const ACTION_HISTORY_FILE = path.join(process.cwd(), "data", "llm_action_history.json"), MAX_ACTION_HISTORY_ENTRIES = 500;

function log(...args) {
  const line = `[${new Date().toISOString()}] ${args.map((a) => typeof a === "string" ? a : JSON.stringify(a)).join(" ")}`;
  console.log("[chatbot-worker]", ...args);
  fsPromises.appendFile(WORKER_LOG_FILE, line + "\n").catch((err) => console.error("[chatbot-worker] Logdatei:", err.message));
}
/** Anzeige „Letzte Aktionen der Simulation“ im Adminpanel, neueste zuerst. */
async function recordActions(actions) {
  if (!actions?.length) return;
  const history = await fsPromises.readFile(ACTION_HISTORY_FILE, "utf8").then(JSON.parse).catch(() => []), timestamp = new Date().toISOString();
  const entries = actions.map((action) => ({ id: `a-${Math.random().toString(36).slice(2, 8)}`, timestamp, ...action }));
  await writeFileAtomic(ACTION_HISTORY_FILE, JSON.stringify([...entries, ...(Array.isArray(history) ? history : [])].slice(0, MAX_ACTION_HISTORY_ENTRIES), null, 2), "utf8");
}
async function recordRejected(rejected) {
  for (const { nr, antwort } of rejected ?? [])
    await fsPromises.appendFile(REJECTED_LOG_FILE, JSON.stringify({ ts: new Date().toISOString(), kind: "simulation.urteil", op: { nr, antwort }, reason: "Antwort entspricht nicht dem Format" }) + "\n");
}

let intervalMinutes = null, lastReason = null;
async function runOnce() {
  const { simulation } = await fetch(CHATBOT + "status", { signal: AbortSignal.timeout(15000) }).then((r) => r.ok ? r.json() : Promise.reject(Error(`HTTP ${r.status}`)));
  intervalMinutes = simulation.intervalMinutes;
  if (!simulation.running) return finish(simulation.paused ? "angehalten" : "beendet");
  // Der Schritt darf auf das Sprachmodell warten, länger als das Standard-Zeitlimit von fetch.
  const result = await fetch(CHATBOT + "step", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source: "worker" }), dispatcher: longWaitDispatcher() }).then((r) => r.json());
  if (result.ok) {
    lastReason = null;
    log(`Schritt ${result.step}, Übungsminute ${result.elapsedMinutes}, ${result.actions.length} Aktionen`);
    try { await recordActions(result.actions); await recordRejected(result.rejected); } catch (err) { log("Verlauf nicht gespeichert:", err.message); }
    if (result.finished) finish("beendet");
    return;
  }
  if (["not_running", "finished", "paused"].includes(result.reason)) return finish(result.reason);
  // Warten auf eine Anmeldung nicht bei jedem Takt neu melden.
  if (result.reason !== lastReason) log(result.reason === "waiting_for_roles" ? "Keine Stabsstelle angemeldet, die Übung wartet" : `Schritt nicht ausgeführt: ${result.error || result.reason}`);
  lastReason = result.reason;
}
function finish(reason) {
  log(`Übung ${reason}, Worker wird beendet`);
  workerLoop.stop();
  process.exitCode = 0;
  setTimeout(() => process.exit(0), 200);
}
const workerLoop = createWorkerConfigLoop({
  read: () => fetchWorkerConfig(),
  run: runOnce,
  // Solange niemand angemeldet ist, öfter nachsehen: Die Übung geht dann bald nach der Anmeldung weiter.
  getInterval: (config) => lastReason === "waiting_for_roles" ? 15000 : intervalMinutes ? Math.round(intervalMinutes * 60000) : config.intervalMs,
  onError: (err) => log("Worker-Konfiguration/Schritt nicht verfügbar:", err?.message || err)
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { log(`${signal} empfangen, Worker wird beendet`); workerLoop.stop(); process.exit(0); });
log("Chatbot-Worker gestartet");
await workerLoop.start();
