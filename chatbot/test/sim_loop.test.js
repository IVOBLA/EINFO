import { beforeEach, describe, expect, it, vi } from "vitest";
const link = vi.fn(), callLLM = vi.fn(), analysis = vi.fn(() => false), indexed = vi.fn();
vi.mock("../../server/utils/operationalFetcherLink.mjs", () => ({ createOperationalWorkerLink: () => link }));
vi.mock("../server/llm_client.js", () => ({ callLLMForSimulation: callLLM }));
vi.mock("../server/situation_analyzer.js", () => ({ isAnalysisInProgress: analysis }));
vi.mock("../server/event_indexer.js", () => ({ indexIncident: indexed, indexProtocolEntry: indexed }));
vi.mock("../server/disaster_context.js", () => ({ updateDisasterContextFromEinfo: vi.fn(), incrementSimulationStep: vi.fn() }));
vi.mock("../server/einfo_io.js", () => ({ readEinfoInputs: async () => ({ board: [], protokoll: [], aufgaben: [], roles: {} }) }));
const { stepSimulation, simulationStatus, startSimulation, haltSimulation } = await import("../server/sim_loop.js");

const scope = { id: "s", generation: null }, frage = { nr: 7, revision: 2, system: "S", user: "U", format: {} };
const done = { schritt: 3, minute: 15, beendet: false, einsatzstellen: [], meldungen: 1, verworfen: [], aktionen: [{ type: "create", category: "protokoll", data: { information: "x" } }] };
const core = (answers) => link.mockImplementation(async (path, payload) => typeof answers[path] === "function" ? answers[path](payload) : answers[path]);
beforeEach(() => { link.mockReset(); callLLM.mockReset(); analysis.mockReturnValue(false); indexed.mockReset(); });

describe("Simulationsschritt", () => {
  it("gibt nur unklare Meldungen an das Modell und reicht dessen Rohtext weiter", async () => {
    let sent;
    core({ "simulation-unclear": { scope, fragen: [frage] }, "simulation-step": (p) => { sent = p; return done; } });
    callLLM.mockResolvedValue('{"absicht":"frage","ziel":"a:pegel"}');
    expect(await stepSimulation()).toMatchObject({ ok: true, step: 3, elapsedMinutes: 15 });
    expect(callLLM).toHaveBeenCalledWith({ system: "S", user: "U", format: {} });
    expect(sent.urteile).toEqual([{ nr: 7, revision: 2, antwort: '{"absicht":"frage","ziel":"a:pegel"}' }]);
    expect(indexed).toHaveBeenCalledTimes(1);
  });
  it("läuft bei ausgefallenem Modell weiter und wartet, solange die Lageanalyse das Modell belegt", async () => {
    const sent = [];
    core({ "simulation-unclear": { scope, fragen: [frage] }, "simulation-step": (p) => { sent.push(p.urteile); return done; } });
    callLLM.mockRejectedValue(new Error("ECONNREFUSED"));
    expect((await stepSimulation()).ok).toBe(true);
    analysis.mockReturnValue(true);
    expect((await stepSimulation()).ok).toBe(true);
    expect(sent).toEqual([[{ nr: 7, revision: 2, antwort: null }], []]);
  });
  it("meldet Warten, Anhalten, Ende und fehlende Übung als Zustand, nicht als Fehler", async () => {
    for (const [result, reason] of [[{ pausiert: true }, "waiting_for_roles"], [{ angehalten: true }, "paused"], [{ beendet: true }, "finished"]]) {
      core({ "simulation-unclear": { scope, fragen: [] }, "simulation-step": result });
      expect(await stepSimulation()).toMatchObject({ ok: false, reason });
    }
    core({ "simulation-unclear": { scope, fragen: [] }, "simulation-step": () => { throw Object.assign(new Error("x"), { status: 404 }); } });
    expect(await stepSimulation()).toMatchObject({ ok: false, reason: "not_running" });
  });
  it("führt nie zwei Schritte gleichzeitig aus", async () => {
    core({ "simulation-unclear": () => new Promise((r) => setTimeout(() => r({ scope, fragen: [] }), 20)), "simulation-step": done });
    const [a, b] = await Promise.all([stepSimulation(), stepSimulation()]);
    expect([a.ok, b.reason]).toEqual([true, "step_in_progress"]);
  });
});
describe("Stand der Übung", () => {
  const stand = { scope, vorhanden: true, szenario: { id: "h", title: "Hochwasser" }, begonnenUm: "2026-12-28T08:00:00.000Z", schritt: 2, minute: 10, dauer: 90, taktMinuten: 5,
    laeuft: true, angehalten: false, beendet: false, wartetAufRollen: true, active: [], missing: ["S1"] };
  it("kommt aus Core, wird kurz zwischengespeichert und enthält Restzeit und Wartezustand", async () => {
    core({ "simulation-status": stand });
    const s = await simulationStatus({ maxAgeMs: 0 });
    await simulationStatus();
    expect(link).toHaveBeenCalledTimes(1);
    expect(s).toMatchObject({ running: true, paused: false, waitingForRoles: true, elapsedMinutes: 10, timeRemaining: 80, scenarioTitle: "Hochwasser" });
  });
  it("ist nach dem Beenden weder laufend noch angehalten, damit eine neue Übung starten kann", async () => {
    core({ "simulation-status": { ...stand, laeuft: false, angehalten: true, beendet: true } });
    expect(await simulationStatus({ maxAgeMs: 0 })).toMatchObject({ running: false, paused: false, scenarioActive: false, stoppedReason: "finished" });
  });
  it("startet mit der Vorlage, auch wenn die Lageangaben nicht übernommen werden, und hält im selben Arbeitsbereich an", async () => {
    core({ "simulation-status": stand, "simulation-start": { ok: true }, "simulation-halt": { ok: true }, "chatbot-scenario": () => { throw new Error("nein"); } });
    await startSimulation({ id: "h", title: "Hochwasser", scenario_context: { region: "Bezirk" } });
    expect(link).toHaveBeenCalledWith("simulation-start", { templateId: "h" }, scope);
    await haltSimulation({ paused: true, end: true });
    expect(link).toHaveBeenCalledWith("simulation-halt", { angehalten: true, beenden: true }, scope);
  });
});
