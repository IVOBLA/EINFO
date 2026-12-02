import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs/promises";
import os from "os";
import path from "path";

let dir;
let mod;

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
  mod = await import("../server/pegel/pegel_context.js");
});
afterAll(async () => {
  delete process.env.PEGEL_AI_FILE;
  await fs.rm(dir, { recursive: true, force: true });
});

describe("Pegel-Kontext für die KI", () => {
  it("erkennt Pegel-/Hochwasserfragen", () => {
    expect(mod.isPegelQuestion("Wie hoch ist der Pegel der Tiebel?")).toBe(true);
    expect(mod.isPegelQuestion("Droht Hochwasser in Himmelberg?")).toBe(true);
    expect(mod.isPegelQuestion("Welche Fahrzeuge sind frei?")).toBe(false);
  });

  it("hebt gefragtes Gewässer hervor und nennt Einzugsgebiet und Niederschlag oberhalb", async () => {
    await write(summary());
    const ctx = await mod.getPegelContext({ query: "Wie ist der Wasserstand an der Tiebel?" });
    expect(ctx).toContain("GEFRAGTE PEGEL/GEWÄSSER");
    expect(ctx).toContain("Pegel Himmelberg (Tiebel): Wasserstand 180 cm, steigend (+12 cm in 60 min)");
    expect(ctx).toContain("Gebietsniederschlag oberhalb: 24 h 35 mm");
    expect(ctx).toContain("KEINE Abflussprognose");
    expect(await mod.getPegelContext({ query: "Wie spät ist es?" })).toBe("");
  });

  it("Kurzfassung, Konfiguration, alte Daten, fehlende Datei", async () => {
    await write(summary());
    const brief = await mod.getPegelBrief({ purpose: "situation" });
    expect(brief).toContain("Wasserführung HQ1–HQ5");
    expect(await mod.getPegelBrief({ purpose: "simulation" })).toBe("");
    await write(summary({ updatedAt: new Date(Date.now() - 5 * 3600e3).toISOString() }));
    expect(await mod.getPegelContext({ query: "Pegel?" })).toContain("ACHTUNG: Pegeldaten zuletzt abgerufen vor 5 h");
    await fs.rm(path.join(dir, "pegel_ai.json"));
    expect(await mod.getPegelContext({ query: "Pegel Tiebel" })).toContain("Keine Werte erfinden");
  });
});
