// Übungssimulation nach Drehbuch. Regeln, Stand und Schreibzugriffe liegen im Hauptserver (operationalScenarioRun.mjs).
// Der Chatbot startet, hält an, gibt den Takt des Workers weiter und lässt unklare Meldungstexte vom Sprachmodell beurteilen.
import { createOperationalWorkerLink } from "../../server/utils/operationalFetcherLink.mjs";
import { readEinfoInputs } from "./einfo_io.js";
import { callLLMForSimulation } from "./llm_client.js";
import { logInfo, logError } from "./logger.js";
import { logEvent } from "./audit_trail.js";
import { indexIncident, indexProtocolEntry } from "./event_indexer.js";
import { updateDisasterContextFromEinfo, incrementSimulationStep } from "./disaster_context.js";
import { isAnalysisInProgress } from "./situation_analyzer.js";
import { metrics, startTimer } from "./simulation_metrics.js";

const link = (path, payload, scope) => createOperationalWorkerLink()(path, payload, scope);
let cached = { at: 0, value: null }, stepInProgress = false;

/** Stand aus Core in der Form, die Bedienoberfläche und ESAS erwarten. */
function present(s) {
  const startTime = s.vorhanden ? Date.parse(s.begonnenUm) : null;
  return {
    scope: s.scope, running: s.laeuft === true, paused: s.angehalten === true && !s.beendet, stepInProgress, waitingForRoles: s.wartetAufRollen === true,
    elapsedMinutes: s.minute ?? 0, stepCount: s.schritt ?? 0, durationMinutes: s.dauer ?? null,
    timeRemaining: s.dauer != null ? Math.max(0, s.dauer - s.minute) : null, intervalMinutes: s.taktMinuten ?? null,
    scenarioActive: s.vorhanden === true && !s.beendet, scenarioId: s.szenario?.id ?? null, scenarioTitle: s.szenario?.title ?? null,
    scenario: s.vorhanden && !s.beendet ? s.szenario : null, stoppedReason: s.beendet ? "finished" : null, startTime,
    uptime: (s.minute ?? 0) * 60000, activeRoles: s.active ?? [], missingRoles: s.missing ?? [], gefahren: s.gefahren ?? [], verlauf: s.verlauf ?? []
  };
}
/** @param maxAgeMs so alt darf der zwischengespeicherte Stand sein: Alle offenen Seiten fragen ihn regelmäßig ab. */
export async function simulationStatus({ maxAgeMs = 3000 } = {}) {
  if (!cached.value || Date.now() - cached.at >= maxAgeMs) cached = { value: present(await link("simulation-status")), at: Date.now() };
  return { ...cached.value, stepInProgress };
}
const fresh = () => simulationStatus({ maxAgeMs: 0 });
export async function isSimulationRunning() { return (await simulationStatus()).running; }

export async function startSimulation(scenario) {
  const { scope } = await fresh();
  await link("simulation-start", { templateId: scenario.id }, scope);
  const ctx = scenario.scenario_context;
  // Lage des Szenarios für Kopfzeile, Lage-Chat und Lageanalyse. Ein Fehler hier hält die Übung nicht auf.
  if (ctx) await link("chatbot-scenario", { patch: {
    einsatztitel: scenario.title || scenario.id, ausgangslage: ctx.initial_situation || "", artDesEreignisses: ctx.event_type || "Unbekannt",
    geografischerBereich: ctx.region || "Nicht definiert", zeit: new Date().toISOString(), wetter: ctx.weather || null,
    infrastruktur: ctx.special_conditions?.join(", ") || null
  } }, scope).catch((err) => logError("Szenario-Angaben nicht übernommen", { error: String(err) }));
  logInfo("Simulation gestartet", { scenarioId: scenario.id, title: scenario.title });
  return fresh();
}
export async function haltSimulation({ paused, end = false }) {
  const { scope } = await fresh();
  await link("simulation-halt", { angehalten: paused, beenden: end }, scope);
  logInfo(end ? "Simulation beendet" : paused ? "Simulation pausiert" : "Simulation fortgesetzt");
  return fresh();
}

const reasons = { 404: "not_running", 409: "step_in_progress" };
export async function stepSimulation({ source = "manual" } = {}) {
  if (stepInProgress) return { ok: false, reason: "step_in_progress" };
  stepInProgress = true;
  const timer = startTimer();
  try {
    const { scope, fragen } = await link("simulation-unclear"), urteile = [];
    for (const { nr, revision, ...frage } of fragen) {
      // Die Lageanalyse belegt das Modell: Die Meldung kommt im nächsten Schritt dran.
      if (isAnalysisInProgress()) break;
      const call = startTimer();
      let antwort = null;
      try { antwort = await callLLMForSimulation(frage); }
      catch (err) { logError("Meldung nicht beurteilt, es gelten die Regeln", { nr, error: String(err) }); }
      metrics.recordHistogram("simulation_llm_call_duration_ms", { source }, call.stop());
      logEvent("llm", "simulation_judgement", { nr, answered: antwort !== null });
      urteile.push({ nr, revision, antwort });
    }
    const result = await link("simulation-step", { urteile }, scope);
    if (result.pausiert) return { ok: false, reason: "waiting_for_roles", paused: true };
    if (result.angehalten) return { ok: false, reason: "paused", paused: true };
    if (!result.schritt) return { ok: false, reason: "finished" };
    await follow(result, source);
    metrics.recordHistogram("simulation_step_duration_ms", { source }, timer.stop());
    metrics.setGauge("simulation_elapsed_minutes", {}, result.minute);
    metrics.setGauge("simulation_step_count", {}, result.schritt);
    logInfo("Simulationsschritt", { source, minute: result.minute, einsatzstellen: result.einsatzstellen.length, meldungen: result.meldungen });
    return { ok: true, finished: result.beendet, step: result.schritt, elapsedMinutes: result.minute, actions: result.aktionen, rejected: result.verworfen };
  } catch (err) {
    const reason = reasons[err.status];
    if (!reason) logError("Fehler im Simulationsschritt", { source, error: err.reason || String(err) });
    metrics.incrementCounter("simulation_errors_total", { source, errorType: err.name || "Error" }, 1);
    return { ok: false, reason: reason ?? "error", error: err.reason || String(err) };
  } finally {
    stepInProgress = false;
    cached.at = 0;
  }
}
// Lage-Chat und Suche kennen die neuen Meldungen. Der Schritt ist schon gespeichert, ein Fehler ändert daran nichts.
async function follow(result, source) {
  const count = (type, category) => result.aktionen.filter((a) => a.type === type && a.category === category).length;
  for (const [type, name] of [["create", "einsatz"], ["update", "einsatz"], ["create", "protokoll"], ["create", "aufgabe"]])
    metrics.incrementCounter("simulation_operations_total", { type: `${{ einsatz: "board", protokoll: "protokoll", aufgabe: "aufgaben" }[name]}_${type}`, source }, count(type, name));
  logEvent("simulation", "step_complete", { stepId: `step_${result.schritt}`, protocolsCreated: count("create", "protokoll"), incidentsCreated: count("create", "einsatz"), tasksCreated: count("create", "aufgabe") });
  if (result.beendet) logEvent("simulation", "finished", { elapsedMinutes: result.minute });
  try {
    incrementSimulationStep();
    const { board, protokoll, aufgaben, roles } = await readEinfoInputs();
    await updateDisasterContextFromEinfo({ board, protokoll, aufgaben, roles });
    for (const { type, category, data, relatedId } of result.aktionen) {
      if (type === "create" && category === "einsatz") await indexIncident({ id: relatedId, ...data }, "created");
      if (category === "protokoll") await indexProtocolEntry(data);
    }
  } catch (err) { logError("Lagekontext nach dem Schritt nicht aktualisiert", { error: String(err) }); }
}
