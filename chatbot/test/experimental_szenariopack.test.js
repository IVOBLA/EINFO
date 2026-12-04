import { describe, it, expect, vi, beforeEach } from "vitest";
import {readFileSync} from "node:fs";
const settings=JSON.parse(readFileSync(new URL("../../server/db/seeds/experimental-config.json",import.meta.url),"utf8"));
const packs=JSON.parse(readFileSync(new URL("../../server/db/seeds/scenario-packs.json",import.meta.url),"utf8"));


const mockEinfo = (activeRoles = []) => {
  vi.doMock("../server/einfo_io.js", () => ({
    usesOperationalCore:()=>false,
    simulationWriteContext:()=>undefined,
    readEinfoInputs: vi.fn(async () => ({
      roles: { active: activeRoles, missing: [] },
      board: [],
      aufgaben: [],
      protokoll: []
    }))
  }));
};

describe("Experimental ScenarioPack", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doMock("../server/database_registry.js",()=>({chatbotDatabaseRegistry:{configPool:{query:vi.fn(async(_sql,[module])=>({rows:[{settings:module==="scenarioPacks"?packs:settings}]}))}}}));
  });

  it("Adapter nutzt standardmäßig normale Simulation", async () => {
    const base = await import("../server/sim_loop.js");
    const adapter = await import("../server/experimental_szenariopack/api/sim_loop_adapter.js");
    expect(adapter.getActiveScenario()).toBe(base.getActiveScenario());
    expect(adapter.isSimulationRunning()).toBe(base.isSimulationRunning());
  });

  it("Adapter aktiviert experimentelle Simulation über Config",async()=>{
    vi.doMock("../server/database_registry.js",()=>({chatbotDatabaseRegistry:{configPool:{query:vi.fn(async(_sql,[module])=>({rows:[{settings:module==="scenarioPacks"?packs:{...settings,enabled:true}}]}))}}}));
    const adapter=await import("../server/experimental_szenariopack/api/sim_loop_adapter.js");
    await adapter.startSimulation();
    expect(adapter.getActiveScenario().metadaten.id).toBe("hochwasser_6h_experimental");
    expect(adapter.isSimulationRunning()).toBe(true);
    adapter.pauseSimulation();
  });

  it("Resume behält Engine trotz zwischenzeitlicher Aktivierungsänderung",async()=>{
    let enabled=true;
    vi.doMock("../server/database_registry.js",()=>({chatbotDatabaseRegistry:{configPool:{query:vi.fn(async(_sql,[module])=>({rows:[{settings:module==="scenarioPacks"?packs:{...settings,enabled}}]}))}}}));
    const adapter=await import("../server/experimental_szenariopack/api/sim_loop_adapter.js");
    await adapter.startSimulation();
    const active=adapter.getActiveScenario();
    adapter.pauseSimulation();enabled=false;
    await adapter.startSimulation(null,{resume:true});
    expect(adapter.getActiveScenario()).toBe(active);
    expect(adapter.isSimulationRunning()).toBe(true);
    adapter.pauseSimulation();
  });

  it("Engine erzeugt pro Tick mindestens Protokoll + Aufgabe", async () => {
    mockEinfo([]);
    const { startSimulation, stepSimulation } = await import(
      "../server/experimental_szenariopack/api/sim_loop_szenariopack.js"
    );
    await startSimulation();
    const result = await stepSimulation();
    expect(result.ok).toBe(true);
    expect(result.operations.protokoll.create.length).toBeGreaterThan(0);
    expect(result.operations.aufgaben.create.length).toBeGreaterThan(0);
  });

  it("NLU-Heuristik erkennt Wetterabfrage", async () => {
    const { parseHeuristik } = await import("../server/experimental_szenariopack/nlu/heuristik.js");
    const result = parseHeuristik("Wie wird das Wetter?",settings);
    expect(result.absicht).toBe("WETTER_ABFRAGE");
  });

  it("User-Plan beeinflusst Verlauf (Trigger bei Pegel >= 460)", async () => {
    mockEinfo([]);
    const { startSimulation, stepSimulation, handleUserFreitext } = await import(
      "../server/experimental_szenariopack/api/sim_loop_szenariopack.js"
    );
    await startSimulation();
    await handleUserFreitext({
      role: "USER",
      text: "Wenn Pegel >= 460 dann Evak vorbereiten"
    });

    let triggered = false;
    for (let i = 0; i < 40; i += 1) {
      const result = await stepSimulation();
      const tasks = result.operations.aufgaben.create;
      if (tasks.some((task) => String(task.title).toLowerCase().includes("evak"))) {
        triggered = true;
        break;
      }
    }

    expect(triggered).toBe(true);
  });

  it("ActiveRoles-Schutz: keine Operationen für aktive Rollen oder Meldestelle", async () => {
    mockEinfo(["S2", "LTSTB", "MS"]);
    const { startSimulation, stepSimulation } = await import(
      "../server/experimental_szenariopack/api/sim_loop_szenariopack.js"
    );
    await startSimulation();
    const result = await stepSimulation();
    const ops = result.operations;

    const activeSet = new Set(["S2", "LTSTB", "MS"]);
    const roleFields = [
      ...ops.aufgaben.create.map((task) => task.assignedBy),
      ...ops.aufgaben.create.map((task) => task.responsible),
      ...ops.protokoll.create.map((entry) => entry.anvon)
    ].filter(Boolean);

    for (const role of roleFields) {
      expect(activeSet.has(String(role).toUpperCase())).toBe(false);
      expect(String(role).toUpperCase()).not.toContain("MELDESTELLE");
      expect(String(role).toUpperCase()).not.toBe("MS");
    }
  });
});
