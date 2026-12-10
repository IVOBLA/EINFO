import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs/promises";
import os from "os";
import path from "path";

let dir;
let mod;
const readPolicy=async()=>({enabled:true,situation:true,simulation:false});

const summary = (over = {}) => ({
  generatedAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  attribution: "Datenquelle: ehyd.gv.at (BMLUK, CC BY 4.0)",
  ai: { enabled: true, includeInSituation: true, includeInSimulation: false },
  gauges: [{ name: "Himmelberg", water: "Tiebel", level: 180, flow: 12, time: "2026-12-02T08:45:00Z",
    cls: { level: 1, label: "HQ1–HQ5" }, trend: { direction: "steigend", deltaCm: 12, minutes: 60 }, catchmentKm2: 40,
    precip: { precip24h: 35, precip3h: 2, precip48h: 60 } }],
  hints: ["Pegel Himmelberg (Tiebel): Wasserführung HQ1–HQ5, steigend"],
  text: "PEGEL (ehyd)\nHinweise:\n- Pegel Himmelberg (Tiebel): Wasserführung HQ1–HQ5\nHinweis: KEINE Abflussprognose.",
  ...over,
});

async function write(s) {
  const f = path.join(dir, "pegel_ai.json");
  await fs.writeFile(f, JSON.stringify(s));
  const t = new Date(Date.now() + Math.random() * 100000);
  await fs.utimes(f, t, t);
}

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "pegel-ai-"));
  process.env.PEGEL_AI_FILE = path.join(dir, "pegel_ai.json");
  const actual = await import("../server/pegel/pegel_context.js");
  mod={...actual,getPegelContext:opts=>actual.getPegelContext({readSummary:()=>actual.loadPegelSummary(),...opts}),getPegelBrief:opts=>actual.getPegelBrief({readSummary:()=>actual.loadPegelSummary(),...opts})};
});
afterAll(async () => {
  delete process.env.PEGEL_AI_FILE;
  await fs.rm(dir, { recursive: true, force: true });
});

describe("Pegel-Kontext für die KI", () => {
  it("nimmt das Datenverzeichnis wie der Server (DATA_DIR, KANBAN_DATA_DIR, EINFO_DATA_DIR)", () => {
    expect(mod.resolveDataRoot({ DATA_DIR: "/srv/einfo-data" })).toBe("/srv/einfo-data");
    expect(mod.resolveDataRoot({ KANBAN_DATA_DIR: "daten" }).endsWith(path.join("server", "daten"))).toBe(true);
    expect(mod.resolveDataRoot({ EINFO_DATA_DIR: "/x/y" })).toBe("/x/y");
    expect(mod.resolveDataRoot({}).endsWith(path.join("server", "data"))).toBe(true);
  });

  it("erkennt Pegel-/Hochwasserfragen", () => {
    expect(mod.isPegelQuestion("Wie hoch ist der Pegel der Tiebel?")).toBe(true);
    expect(mod.isPegelQuestion("Droht Hochwasser in Himmelberg?")).toBe(true);
    expect(mod.isPegelQuestion("Welche Fahrzeuge sind frei?")).toBe(false);
  });

  it("hebt gefragtes Gewässer hervor und nennt Einzugsgebiet und Niederschlag oberhalb", async () => {
    await write(summary());
    const ctx = await mod.getPegelContext({readPolicy, query: "Wie ist der Wasserstand an der Tiebel?" });
    expect(ctx).toContain("GEFRAGTE PEGEL/GEWÄSSER");
    expect(ctx).toContain("Pegel Himmelberg (Tiebel): Abfluss 12 m³/s; Wasserstand 180 cm, steigend (+12 cm in 60 min)");
    expect(ctx).toContain("Gebietsniederschlag oberhalb: 24 h 35 mm");
    expect(ctx).toContain("KEINE Abflussprognose");
    expect(await mod.getPegelContext({readPolicy, query: "Wie spät ist es?" })).toBe("");
  });

  it("Kurzfassung, Konfiguration, alte Daten, fehlende Datei", async () => {
    await write(summary());
    const brief = await mod.getPegelBrief({readPolicy, purpose: "situation" });
    expect(brief).toContain("Wasserführung HQ1–HQ5");
    expect(await mod.getPegelBrief({readPolicy, purpose: "simulation" })).toBe("");
    // frischer Abruf, aber alte Messung -> trotzdem Warnung (Messzeit zählt)
    const oldGauge = { ...summary().gauges[0], time: new Date(Date.now() - 5 * 3600e3).toISOString() };
    await write(summary({ gauges: [oldGauge], hints: [] }));
    const ctx = await mod.getPegelContext({readPolicy, query: "Pegel Tiebel?" });
    expect(ctx).toContain("ACHTUNG: neueste Pegelmessung vor 5 h");
    expect(ctx).toContain("ACHTUNG Messung vor 5 h, nicht aktuell");
    const b = await mod.getPegelBrief({readPolicy, purpose: "situation" });
    expect(b).toContain("nicht beurteilbar");
    expect(b).not.toContain("keine erhöhte Wasserführung");
    expect(await mod.getPegelBrief({purpose:"situation",readPolicy:async()=>{throw Error("database unavailable");}})).toBe("");
    expect(await mod.getPegelContext({query:"Pegel Tiebel",readPolicy:async()=>({enabled:false})})).toBe("");
    await fs.rm(path.join(dir, "pegel_ai.json"));
    expect(await mod.getPegelContext({readPolicy, query: "Pegel Tiebel" })).toContain("Keine Werte erfinden");
  });
});
