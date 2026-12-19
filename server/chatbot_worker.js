import {createOperationalWorkerLink} from "./utils/operationalFetcherLink.mjs";
import { readEinfoInputs } from "../chatbot/server/einfo_io.js";
import {fetchWorkerConfig} from "./utils/workerConfig.mjs";
import {createWorkerConfigLoop} from "./utils/workerConfigLoop.mjs";
import { longWaitDispatcher } from "./utils/longWaitDispatcher.mjs";

// server/chatbot_worker.js

import fs from "fs";
import fsPromises from "fs/promises";
import path from "path";
import { writeFileAtomic } from "./utils/atomicFile.mjs";

import {
  addMemory,
  initMemoryStore,
  searchMemory
} from "../chatbot/server/memory_manager.js";

import { getGpuStatus } from "../chatbot/server/gpu_status.js";

import {
  transformLlmOperationsToJson } from

"../chatbot/server/field_mapper.js";

import {
  getScenarioIntervalMs,
  normalizeScenarioSimulation
} from "../chatbot/server/scenario_controls.js";

const CHATBOT_STEP_URL = "http://127.0.0.1:3100/api/sim/step";
const CHATBOT_SCENARIO_URL = "http://127.0.0.1:3100/api/sim/scenario";
const CHATBOT_STATUS_URL = "http://127.0.0.1:3100/api/sim/status";
const CHATBOT_WAITING_URL = "http://127.0.0.1:3100/api/sim/waiting-for-roles";
let isRunning = false; // <--- NEU
let cachedScenario = null;
let wasWaitingForRoles = false; // Tracking ob wir auf Rollen gewartet haben
// Pfad zu deinen echten Daten:
// Wir gehen davon aus, dass du den Worker IMMER aus dem server-Ordner startest:
//   cd C:\kanban41\server
//   node chatbot_worker.js
const dataDir = path.join(process.cwd(), "data");

// -------- NEU: Log-Verzeichnis und Worker-Logdatei --------
const LOG_DIR = path.join(process.cwd(), "logs");
if (!fs.existsSync(LOG_DIR)) {
  fs.mkdirSync(LOG_DIR, { recursive: true });
}
const WORKER_LOG_FILE = path.join(LOG_DIR, "chatbot_worker.log");

// -------- NEU: zusätzliches Log für verworfene Operationen --------
const OPS_VERWORFEN_LOG_FILE = path.join(LOG_DIR, "ops_verworfen.log");

// -------- NEU: Action-History für erfolgreich durchgeführte LLM-Aktionen --------
const ACTION_HISTORY_FILE = path.join(dataDir, "llm_action_history.json");
const MAX_ACTION_HISTORY_ENTRIES = 500; // Maximal gespeicherte Einträge

const RETRY_DELAY_MS = 5000;
const MAX_RETRIES = 10;

function appendOpsVerworfenLog(entry) {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    ...entry
  });
  fsPromises.appendFile(OPS_VERWORFEN_LOG_FILE, line + "\n").catch((err) => {
    console.error(
      "[chatbot-worker] Fehler beim Schreiben in ops_verworfen.log:",
      err
    );
  });
}

// -------- NEU: Action-History für erfolgreich durchgeführte LLM-Aktionen --------
async function appendActionHistory(actions) {
  if (!Array.isArray(actions) || actions.length === 0) return;

  try {
    let history = await safeReadJson(ACTION_HISTORY_FILE, []);
    if (!Array.isArray(history)) history = [];

    // Neue Aktionen an den Anfang hinzufügen
    history = [...actions, ...history];

    // Auf maximale Einträge begrenzen
    if (history.length > MAX_ACTION_HISTORY_ENTRIES) {
      history = history.slice(0, MAX_ACTION_HISTORY_ENTRIES);
    }

    await safeWriteJson(ACTION_HISTORY_FILE, history);
    log(`Action-History aktualisiert: ${actions.length} neue Einträge`);
  } catch (err) {
    console.error("[chatbot-worker] Fehler beim Schreiben der Action-History:", err);
  }
}

function buildActionHistoryEntry(type, category, data, relatedId = null) {
  return {
    id: `a-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: new Date().toISOString(),
    type,      // "create" | "update"
    category,  // "protokoll" | "aufgabe" | "einsatz"
    data,      // Die vollständigen Daten der Aktion
    relatedId  // ID des erstellten/bearbeiteten Objekts
  };
}
// -----------------------------------------------------------

function appendWorkerLog(line) {
  fsPromises.appendFile(WORKER_LOG_FILE, line + "\n").catch((err) => {
    // Wenn das Dateiloggen kaputt ist, nicht den Worker abstürzen lassen:
    console.error("[chatbot-worker] Fehler beim Schreiben in Logdatei:", err);
  });
}

// Zentrale Log-Funktion mit Zeitstempel + File-Log
function log(...args) {
  const ts = new Date().toISOString();
  const textParts = args.map((a) =>
    typeof a === "string" ? a : JSON.stringify(a)
  );
  const line = `[${ts}] ${textParts.join(" ")}`;

  // Konsole wie bisher
  console.log("[chatbot-worker]", ...args);
  // In Datei schreiben
  appendWorkerLog(line);
}

async function fetchActiveScenario() {
  try {
    const res = await fetch(CHATBOT_SCENARIO_URL);
    if (!res.ok) {
      log("Szenario-Check fehlgeschlagen:", res.status);
      return null;
    }
    const data = await res.json();
    return data?.scenario || null;
  } catch (err) {
    log("Fehler beim Laden des aktiven Szenarios:", err?.message || err);
    return null;
  }
}

/**
 * Prüft ob die Simulation aktuell läuft
 * @returns {Promise<{running: boolean, paused: boolean, stoppedReason: string|null, justStarted: boolean, stepCount: number}>}
 */
async function fetchSimulationStatus() {
  try {
    const res = await fetch(CHATBOT_STATUS_URL);
    if (!res.ok) {
      log("Status-Check fehlgeschlagen:", res.status);
      return {
        available: false,
        running: false,
        paused: false,
        stoppedReason: null,
        justStarted: false,
        stepCount: 0
      };
    }
    const data = await res.json();
    return {
      available: true,
      running: data?.simulation?.running || false,
      paused: data?.simulation?.paused || false,
      stoppedReason: data?.simulation?.stoppedReason || null,
      justStarted: data?.simulation?.justStarted || false,
      stepCount: data?.simulation?.stepCount || 0
    };
  } catch (err) {
    log("Fehler beim Laden des Simulationsstatus:", err?.message || err);
    return {
      available: false,
      running: false,
      paused: false,
      stoppedReason: null,
      justStarted: false,
      stepCount: 0
    };
  }
}

function limitIncidentCreates(ops, scenarioSimulation, boardCount) {
  if (!scenarioSimulation) return ops;

  const createOps = ops?.board?.createIncidentSites || [];
  if (!createOps.length) return ops;

  const maxNewPerStep = scenarioSimulation.incidentLimits?.maxNewPerStep;
  const maxTotal = scenarioSimulation.incidentLimits?.maxTotal;

  let allowed = null;
  if (Number.isFinite(maxNewPerStep)) {
    allowed = maxNewPerStep;
  }

  if (Number.isFinite(maxTotal)) {
    const remaining = Math.max(0, maxTotal - boardCount);
    allowed = allowed === null ? remaining : Math.min(allowed, remaining);
  }

  if (allowed === null) return ops;

  const limited = createOps.slice(0, Math.max(0, allowed));
  if (limited.length !== createOps.length) {
    log("Einsatz-Limit aktiv:", {
      allowed,
      requested: createOps.length,
      boardCount
    });
    const removed = createOps.slice(limited.length);
    const meta = {
      allowed,
      requested: createOps.length,
      boardCount,
      maxNewPerStep,
      maxTotal
    };
    for (const op of removed) {
      appendOpsVerworfenLog({
        kind: "board.create",
        op,
        reason: "limited_by_scenario",
        meta
      });
    }
  }

  return {
    ...ops,
    board: {
      ...ops.board,
      createIncidentSites: limited
    }
  };
}

// NEU: GPU-Status loggen
async function logGpuStatus() {
  try {
    const status = await getGpuStatus();
    if (status.available && status.gpus?.[0]) {
      const gpu = status.gpus[0];
      log(`GPU: ${gpu.name} | VRAM: ${gpu.memoryUsedMb}/${gpu.memoryTotalMb}MB | Temp: ${gpu.temperatureCelsius || "?"}°C`);
      if (status.warning) {
        log(`GPU-WARNUNG: ${status.warning}`);
      }
    }
  } catch (err) {
    // Ignorieren
  }
}
// -----------------------------------------------------------

// Debug
log("Worker dataDir:", dataDir);

async function safeReadJson(filePath, def) {
  try {
    const raw = await fsPromises.readFile(filePath, "utf8");
    return JSON.parse(raw);
  } catch (err) {
    return def;
  }
}
async function safeWriteJson(filePath, data) {
  // atomar schreiben, damit der Kanban-Server nie eine halbe Datei liest
  await writeFileAtomic(filePath, JSON.stringify(data, null, 2), "utf8");
}

async function readStateCounts() {

  const snapshot = await readEinfoInputs();
  return { boardCount: snapshot.board.length, aufgabenCount: snapshot.aufgaben.length, protokollCount: snapshot.protokoll.length };

}

function buildMemoryQueryFromState(state = {}) {
  const incidentCount = state.boardCount ?? 0;
  const taskCount = state.aufgabenCount ?? 0;
  const protocolCount = state.protokollCount ?? 0;

  return `Aktuelle Lage: ${incidentCount} Einsatzstellen, ${taskCount} offene Aufgaben, ${protocolCount} Protokolleinträge. Relevante frühere Entscheidungen zur Hochwasserlage und Stabsarbeit.`;
}

function buildMemorySummary({
  stateAfter = {},
  appliedBoardOps = {},
  appliedAufgabenOps = {},
  appliedProtokollOps = {}
}) {
  const incidentCount = stateAfter.boardCount ?? 0;
  const taskCount = stateAfter.aufgabenCount ?? 0;

  let text = `Simulationsschritt: ${incidentCount} Einsatzstellen aktiv, ${taskCount} offene Aufgaben.`;

  if (appliedBoardOps.createIncidentSites?.length) {
    const titles = appliedBoardOps.createIncidentSites
      .map((i) => i.title)
      .filter(Boolean);
    if (titles.length) {
      text += ` Neue Einsatzstellen: ${titles.join(", ")}.`;
    }
  }

  if (appliedAufgabenOps.create?.length) {
    const titles = appliedAufgabenOps.create
      .map((t) => t.title)
      .filter(Boolean);
    if (titles.length) {
      text += ` Neue Aufgaben: ${titles.join(", ")}.`;
    }
  }

  if (appliedProtokollOps.create?.length) {
    text += ` Neue Protokolleinträge: ${appliedProtokollOps.create.length}.`;
  }

  return text;
}

function resolveProtokollAnvon(op) {
  const candidates = [
    op?.anvon,
    op?.ab,
    op?.av,
    op?.von,
    op?.from,
    op?.sender,
    op?.r,
    op?.assignedBy,
    op?.responsible,
    op?.createdBy,
    op?.originRole,
    op?.fromRole
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) {
      return candidate.trim();
    }
  }
  // Default bei Statuswechsel oder wenn keine Rolle gefunden
  return "LTSTB";
}

/**
 * Sanitisiert Operations-Objekte um häufige LLM-Fehler zu korrigieren
 * BUGFIX: LLM verwendet manchmal falsche Feldnamen (from/sender statt anvon)
 */
function sanitizeOperations(ops) {
  if (!ops || typeof ops !== "object") return ops;

  // Sanitiere Board-Update-Operations
  if (ops.board?.updateIncidentSites) {
    ops.board.updateIncidentSites = ops.board.updateIncidentSites.map((op) => {
      const sanitized = { ...op };

      // BUGFIX E: LLM verwendet manchmal "id" statt "incidentId"
      if (op.id && !op.incidentId) {
        sanitized.incidentId = op.id;
        delete sanitized.id;
        log("Board update: id → incidentId normalisiert");
      }

      return sanitized;
    });
  }

  // Sanitiere Aufgaben-Update-Operations
  if (ops.aufgaben?.update) {
    ops.aufgaben.update = ops.aufgaben.update.map((op) => {
      const sanitized = { ...op };

      // BUGFIX E: LLM verwendet manchmal "id" statt "taskId"
      if (op.id && !op.taskId) {
        sanitized.taskId = op.id;
        delete sanitized.id;
        log("Aufgaben update: id → taskId normalisiert");
      }

      return sanitized;
    });
  }

  // Sanitiere Protokoll-Operations
  if (ops.protokoll?.create) {
    ops.protokoll.create = ops.protokoll.create.map((op) => {
      const sanitized = { ...op };

      // BUGFIX D: LLM verwendet manchmal from/sender statt anvon
      if (!sanitized.anvon && (op.from || op.sender || op.von || op.av)) {
        sanitized.anvon = resolveProtokollAnvon(op);
        log("Protokoll anvon sanitized:", {
          original: { from: op.from, sender: op.sender, von: op.von, av: op.av },
          sanitized: sanitized.anvon
        });
      }

      // BUGFIX C: Stelle sicher dass anvon nie null ist
      if (!sanitized.anvon) {
        sanitized.anvon = "LTSTB";
        log("Protokoll anvon fehlte - gesetzt auf LTSTB");
      }

      // BUGFIX: Stelle sicher dass richtung gesetzt ist
      if (!sanitized.richtung) {
        sanitized.richtung = "ein";
      }

      return sanitized;
    });
  }

  // Sanitiere Aufgaben-Operations
  if (ops.aufgaben?.create) {
    ops.aufgaben.create = ops.aufgaben.create.map((op) => {
      const sanitized = { ...op };

      // assignedBy ist immer LTSTB - Aufgaben werden vom Leiter Technischer Stab vergeben
      sanitized.assignedBy = "LTSTB";

      // BUGFIX: Stelle sicher dass responsible gesetzt ist
      if (!sanitized.responsible) {
        sanitized.responsible = "LTSTB";
      }

      return sanitized;
    });
  }

  return ops;
}

/**
 * Markiert einen Protokolleintrag anhand der bezugNr als beantwortet.
 * bezugNr hat absolute Priorität gegenüber Rollen-/Sender-Matching.
 */

/**
 * Markiert eine Frage als beantwortet durch Setzen von rueckmeldung1="answered".
 *
 * Wird aufgerufen wenn das LLM eine Antwort (Rückmeldung) erstellt.
 * Die Original-Frage wird über bezugNr oder Sender/Empfänger-Matching gefunden.
 */

// Nächste Protokollnummer: höchste vorhandene + 1 (wie der Kanban-Server).
// "prot.length + 1" erzeugt bei Lücken/Überschreibungen doppelte Nummern.

async function runOnce() {
  if (isRunning) {
    log("Vorheriger Worker-Durchlauf läuft noch – überspringe.");
    return;
  }

  // Prüfe ob Simulation aktiv ist - Worker wird nur für Simulation gebraucht
  const simStatus = await fetchSimulationStatus();
  if (!simStatus.running && !simStatus.paused) {
    // Simulation wurde beendet (timeout oder manuell) - Worker beenden
    if (simStatus.stoppedReason) {
      log(`Simulation wurde beendet (${simStatus.stoppedReason}) – Worker wird gestoppt.`);
      stopWorker();
      process.exit(0);
    }
    // Keine aktive Simulation - nichts zu tun
    return;
  }

  if (simStatus.paused) {
    // Simulation ist pausiert - nichts zu tun, aber loggen
    log("Simulation pausiert – überspringe Schritt.");
    return;
  }

  // Zuerst roles.json synchronisieren
  const { active, missing } = (await readEinfoInputs()).roles;

  // Prüfe ob activeRoles leer sind - wenn ja, pausiere Zeit und überspringe Schritt
  const noActiveRoles = !active || active.length === 0;
  const allowInitialStepWithoutRoles = noActiveRoles && simStatus.justStarted;

  if (noActiveRoles && !allowInitialStepWithoutRoles) {
    // Nur einmal loggen wenn Status wechselt
    if (!wasWaitingForRoles) {
      log("Keine aktiven Rollen vorhanden – warte auf Rollen, Zeit wird pausiert.");
      wasWaitingForRoles = true;
    }

    // Dem Server mitteilen, dass wir auf Rollen warten (pausiert die Zeit)
    try {
      await fetch(CHATBOT_WAITING_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ waiting: true })
      });
    } catch (err) {
      log("Fehler beim Setzen von waitingForRoles:", err?.message || err);
    }

    // Schritt überspringen, aber Worker weiter laufen lassen um auf Rollen zu warten
    return;
  }

  if (allowInitialStepWithoutRoles) {
    log("Keine aktiven Rollen vorhanden – initialer Simulationsschritt wird trotzdem ausgeführt.");
  }

  // Rollen sind wieder aktiv - Zeit wieder aktivieren wenn wir gewartet haben
  if (wasWaitingForRoles) {
    log("Rollen wieder aktiv – Simulation wird fortgesetzt.");
    wasWaitingForRoles = false;

    try {
      await fetch(CHATBOT_WAITING_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ waiting: false })
      });
    } catch (err) {
      log("Fehler beim Zurücksetzen von waitingForRoles:", err?.message || err);
    }
  }

  isRunning = true;
  const startTime = Date.now();

  try {
    await logGpuStatus();

    const scenario = await fetchActiveScenario();
    if (scenario?.id !== cachedScenario?.id) {
      log("Aktives Szenario geändert:", scenario?.id || "kein Szenario");
    }
    cachedScenario = scenario;

    log(`Starte Simulationsschritt | aktive Rollen: ${active.length}`);

    const stateCounts = await readStateCounts();
    const memoryQuery = buildMemoryQueryFromState(stateCounts);
    let memorySnippets = [];

    try {
      const memoryHits = await searchMemory({ query: memoryQuery, topK: 5 });
      memorySnippets = memoryHits.map((hit) => hit.text);
    } catch (err) {
      log("Fehler bei Memory-Suche:", err?.message || err);
    }

    let retries = 0;
    let success = false;

    while (retries < MAX_RETRIES && !success) {
      const res = await fetch(CHATBOT_STEP_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source: "worker", memorySnippets }),
        // Ein Schritt darf so lange dauern, wie es das Timeout der Aufgabe erlaubt – sonst ginge sein Ergebnis verloren
        dispatcher: longWaitDispatcher()
      });

      if (!res.ok) {
        let bodyText = "";
        try {bodyText = await res.text();} catch {}

        let errorJson = null;
        try {errorJson = JSON.parse(bodyText);} catch {}

        const reason = errorJson?.reason || errorJson?.error;

        if (res.status === 500 && reason === "step_in_progress") {
          retries++;
          log(`LLM läuft noch (${retries}/${MAX_RETRIES}) – warte ${RETRY_DELAY_MS}ms...`);
          await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
          continue;
        }

        // BUGFIX: Auch bei HTTP-Fehler auf Timeout prüfen und Worker beenden
        // Der Server gibt HTTP 500 mit reason="timeout" zurück wenn die Zeit abgelaufen ist
        if (reason === "timeout" || reason === "not_running") {
          log(`Simulation beendet (${reason}) – Worker wird beendet.`);
          stopWorker();
          process.exit(0);
        }

        log("HTTP-Fehler:", res.status, bodyText.slice(0, 200));
        break; // Fehler: Verlasse Schleife korrekt
      }

      const data = await res.json();

      if (!data.ok) {
        if (data.reason === "step_in_progress") {
          retries++;
          log(`LLM läuft noch (${retries}/${MAX_RETRIES}) – warte...`);
          await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
          continue;
        }

        // Simulation beendet (timeout oder manuell) - Worker beenden
        if (data.reason === "timeout" || data.reason === "not_running") {
          log(`Simulation beendet (${data.reason}) – Worker wird beendet.`);
          stopWorker();
          process.exit(0);
        }

        log("Schritt nicht ok:", data.error || data.reason);
        break; // Fehler: Verlasse Schleife korrekt
      }

      // Erfolgreich
      success = true;
      // Transform LLM short field names (t, d, o, r, i, ea) to JSON long names (title, desc, etc.)
      let ops = transformLlmOperationsToJson(data.operations || {});

      // BUGFIX: Sanitize operations to fix common LLM errors (anvon=null, wrong field names, etc.)
      ops = sanitizeOperations(ops);

      const scenarioSimulation = scenario?.simulation ?
      normalizeScenarioSimulation(scenario) :
      null;
      ops = limitIncidentCreates(ops, scenarioSimulation, stateCounts.boardCount);

      const counts = {
        boardCreate: (ops.board?.createIncidentSites || []).length,
        boardUpdate: (ops.board?.updateIncidentSites || []).length,
        taskCreate: (ops.aufgaben?.create || []).length,
        taskUpdate: (ops.aufgaben?.update || []).length,
        protoCreate: (ops.protokoll?.create || []).length
      };

      log("LLM-Operationen:", counts);

      const applyResults = {
        board: { appliedCount: 0, appliedOps: {} },
        aufgaben: { appliedCount: 0, appliedOps: {} },
        protokoll: { appliedCount: 0, appliedOps: {} }
      };

      try {

        if (!data.operationalContext?.scope) throw Error("Core-Simulationskontext fehlt");
        Object.assign(applyResults, await createOperationalWorkerLink()("chatbot-step", { context: data.operationalContext, operations: ops }, data.operationalContext.scope));

      } catch (err) {
        log("Fehler beim Anwenden:", err?.message || err);
        return;
      }

      if (data.analysis) {
        log("Analysis:", data.analysis.slice(0, 150));
      }

      const totalApplied =
      (applyResults.board?.appliedCount ?? 0) + (
      applyResults.aufgaben?.appliedCount ?? 0) + (
      applyResults.protokoll?.appliedCount ?? 0);

      if (totalApplied > 0) {
        const stateAfter = await readStateCounts();
        const memoryText = buildMemorySummary({
          stateAfter,
          appliedBoardOps: applyResults.board.appliedOps || {},
          appliedAufgabenOps: applyResults.aufgaben.appliedOps || {},
          appliedProtokollOps: applyResults.protokoll.appliedOps || {}
        });

        await addMemory({
          text: memoryText,
          meta: { type: "step_summary", ts: new Date().toISOString(), source: "worker" }
        });

        // -------- NEU: Action-History speichern --------
        const actionHistoryEntries = [];

        // Einsatz-Creates
        const boardCreates = applyResults.board.appliedOps?.createIncidentSites || [];
        for (const op of boardCreates) {
          actionHistoryEntries.push(buildActionHistoryEntry(
            "create",
            "einsatz",
            {
              content: op.content || "Einsatzstelle (KI)",
              ort: op.ort || "",
              description: op.description || ""
            },
            op.id || null
          ));
        }

        // Einsatz-Updates
        const boardUpdates = applyResults.board.appliedOps?.updateIncidentSites || [];
        for (const op of boardUpdates) {
          actionHistoryEntries.push(buildActionHistoryEntry(
            "update",
            "einsatz",
            {
              incidentId: op.incidentId,
              changes: op.changes || {}
            },
            op.incidentId
          ));
        }

        // Aufgaben-Creates
        const taskCreates = applyResults.aufgaben.appliedOps?.create || [];
        for (const op of taskCreates) {
          actionHistoryEntries.push(buildActionHistoryEntry(
            "create",
            "aufgabe",
            {
              title: op.title || "Aufgabe (KI)",
              type: op.type || "Auftrag",
              responsible: op.responsible || "",
              desc: op.desc || ""
            },
            op.id || null
          ));
        }

        // Aufgaben-Updates
        const taskUpdates = applyResults.aufgaben.appliedOps?.update || [];
        for (const op of taskUpdates) {
          actionHistoryEntries.push(buildActionHistoryEntry(
            "update",
            "aufgabe",
            {
              taskId: op.taskId,
              changes: op.changes || {}
            },
            op.taskId
          ));
        }

        // Protokoll-Creates
        const protoCreates = applyResults.protokoll.appliedOps?.create || [];
        for (const op of protoCreates) {
          actionHistoryEntries.push(buildActionHistoryEntry(
            "create",
            "protokoll",
            {
              information: op.information || "",
              infoTyp: op.infoTyp || "Info",
              anvon: op.anvon || "",
              ergehtAn: op.ergehtAn || []
            },
            op.id || null
          ));
        }

        await appendActionHistory(actionHistoryEntries);
        // -----------------------------------------------------------
      }

      const duration = Date.now() - startTime;
      log(`Schritt abgeschlossen in ${duration}ms | Angewandt: ${totalApplied}`);

      await logGpuStatus();
    }

    if (!success) {
      log(`Max. Retries (${MAX_RETRIES}) erreicht oder Fehler aufgetreten.`);
    }

  } catch (err) {
    log("Fehler:", err.message);
  } finally {
    isRunning = false;
  }
}

// BUGFIX: Verarbeite die vom Chatbot-Server gespeicherten initialen Operationen
// Diese werden beim ersten Simulationsschritt generiert, bevor der Worker startet.
const PENDING_INITIAL_OPS_FILE = path.join(dataDir, "pending_initial_ops.json");

async function processInitialPendingOps() {
  try {
    // Prüfe ob Datei existiert
    if (!fs.existsSync(PENDING_INITIAL_OPS_FILE)) {
      return { processed: false, reason: "no_file" };
    }

    const pendingOps = await safeReadJson(PENDING_INITIAL_OPS_FILE, null);
    if (!pendingOps || !pendingOps.operations) {
      // Datei löschen wenn leer oder ungültig
      await fsPromises.unlink(PENDING_INITIAL_OPS_FILE).catch(() => {});
      return { processed: false, reason: "invalid_content" };
    }

    // Nur anwenden, wenn tatsächlich eine Simulation läuft/gestartet wird.
    // Sonst würde eine verwaiste Datei (z.B. nach Initialsetup oder nach einem
    // früheren Lauf) beim normalen Worker-Start die Einsätze erneut anlegen.
    const pendingSimStatus = await fetchSimulationStatus();
    // Nur bei gesichert inaktivem Status verwerfen. Bei unbekanntem Status
    // (Status-Abfrage fehlgeschlagen) die Datei NICHT loeschen, sonst gingen
    // gueltige Initial-Operationen eines echten Sim-Starts verloren.
    if (pendingSimStatus.available && !pendingSimStatus.running && !pendingSimStatus.paused && !pendingSimStatus.justStarted) {
      log("Keine aktive Simulation - verwaiste pending_initial_ops.json wird verworfen (nicht angewendet).");
      await fsPromises.unlink(PENDING_INITIAL_OPS_FILE).catch(() => {});
      return { processed: false, reason: "no_active_simulation" };
    }

    log("Verarbeite initiale Operationen vom Chatbot-Server...", {
      timestamp: pendingOps.timestamp,
      source: pendingOps.source
    });

    // Synchronisiere Rollen für die apply-Funktionen
    const { active, missing } = (await readEinfoInputs()).roles;

    // Transform LLM short field names to JSON long names
    let ops = transformLlmOperationsToJson(pendingOps.operations || {});

    // Sanitize operations
    ops = sanitizeOperations(ops);

    const counts = {
      boardCreate: (ops.board?.createIncidentSites || []).length,
      boardUpdate: (ops.board?.updateIncidentSites || []).length,
      taskCreate: (ops.aufgaben?.create || []).length,
      taskUpdate: (ops.aufgaben?.update || []).length,
      protoCreate: (ops.protokoll?.create || []).length
    };

    log("Initiale LLM-Operationen:", counts);

    // Wende Operationen an
    const applyResults = {
      board: { appliedCount: 0, appliedOps: {} },
      aufgaben: { appliedCount: 0, appliedOps: {} },
      protokoll: { appliedCount: 0, appliedOps: {} }
    };

    try {
      // Für initiale Operationen: alle Rollen erlauben (da noch keine aktiven Rollen)

      if (!pendingOps.operationalContext?.scope) throw Error("Core-Simulationskontext fehlt");
      Object.assign(applyResults, await createOperationalWorkerLink()("chatbot-step", { context: pendingOps.operationalContext, operations: ops }, pendingOps.operationalContext.scope));

    } catch (err) {
      log("Fehler beim Anwenden der initialen Operationen:", err?.message || err);
      if (err.status !== 409) throw err;
    }

    const totalApplied =
    (applyResults.board?.appliedCount ?? 0) + (
    applyResults.aufgaben?.appliedCount ?? 0) + (
    applyResults.protokoll?.appliedCount ?? 0);

    log(`Initiale Operationen verarbeitet | Angewandt: ${totalApplied}`);

    // Speichere in Action-History
    if (totalApplied > 0) {
      const actionHistoryEntries = [];

      // Einsatz-Creates
      const boardCreates = applyResults.board.appliedOps?.createIncidentSites || [];
      for (const op of boardCreates) {
        actionHistoryEntries.push(buildActionHistoryEntry(
          "create",
          "einsatz",
          {
            content: op.content || "Einsatzstelle (KI)",
            ort: op.ort || "",
            description: op.description || ""
          },
          op.id || null
        ));
      }

      // Aufgaben-Creates
      const taskCreates = applyResults.aufgaben.appliedOps?.create || [];
      for (const op of taskCreates) {
        actionHistoryEntries.push(buildActionHistoryEntry(
          "create",
          "aufgabe",
          {
            title: op.title || "Aufgabe (KI)",
            type: op.type || "Auftrag",
            responsible: op.responsible || "",
            desc: op.desc || ""
          },
          op.id || null
        ));
      }

      // Protokoll-Creates
      const protoCreates = applyResults.protokoll.appliedOps?.create || [];
      for (const op of protoCreates) {
        actionHistoryEntries.push(buildActionHistoryEntry(
          "create",
          "protokoll",
          {
            information: op.information || "",
            infoTyp: op.infoTyp || "Info",
            anvon: op.anvon || "",
            ergehtAn: op.ergehtAn || []
          },
          op.id || null
        ));
      }

      if (actionHistoryEntries.length > 0) {
        await appendActionHistory(actionHistoryEntries);
        log(`Action-History aktualisiert: ${actionHistoryEntries.length} initiale Einträge`);
      }
    }

    // Datei löschen nach erfolgreicher Verarbeitung
    await fsPromises.unlink(PENDING_INITIAL_OPS_FILE).catch(() => {});

    return { processed: true, totalApplied, applyResults };
  } catch (err) {
    log("Fehler beim Verarbeiten der initialen Operationen:", err?.message || err);
    // Bei Fehler trotzdem Datei löschen, um Endlosschleifen zu vermeiden
    await fsPromises.unlink(PENDING_INITIAL_OPS_FILE).catch(() => {});
    return { processed: false, error: err?.message || String(err) };
  }
}

const workerLoop=createWorkerConfigLoop({
  read:()=>fetchWorkerConfig(),
  run:runOnce,
  getInterval:config=>getScenarioIntervalMs(cachedScenario,config.intervalMs),
  onFirstRun:processInitialPendingOps,
  onError:err=>log("Worker-Konfiguration/Schritt nicht verfügbar:",err?.message||err),
});

async function startWorker(){
  wasWaitingForRoles=false;
  log("Chatbot-Worker gestartet, warte auf bestätigte Config");
  await workerLoop.start();
}
function stopWorker(){
  workerLoop.stop();
  log("Chatbot-Worker gestoppt");
}

async function bootstrap() {
  try {
    await initMemoryStore();
  } catch (err) {
    log("Fehler beim Initialisieren des Memory-Stores:", err?.message || err);
    process.exitCode = 1;
    return;
  }

  await startWorker();
}

bootstrap();

// Graceful shutdown on SIGINT and SIGTERM
process.on("SIGINT", () => {
  log("SIGINT empfangen, fahre Worker herunter...");
  stopWorker();
  process.exit(0);
});

process.on("SIGTERM", () => {
  log("SIGTERM empfangen, fahre Worker herunter...");
  stopWorker();
  process.exit(0);
});
