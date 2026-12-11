import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs/promises";
import os from "os";
import path from "path";

let dir;
let mod;

const summary = (over = {}) => ({
  generatedAt: new Date().toISOString(),
  attribution: "Datenquelle: GeoSphere Austria (CC BY 4.0)",
  ai: { enabled: true, includeInSituation: true, includeInSimulation: false },
  warnings: [{ typeName: "Regen", levelName: "orange", level: 2, active: true, gemeinden: ["Himmelberg"] }],
  area: { precip24h: { mean: 20, max: 45 }, precip48h: { max: 60 }, gust48h: { max: 70 }, temp: { mean: 3 } },
  gemeinden: [{ name: "Himmelberg", precip24h: 30, precip3h: 4, precip48h: 50, temp: 2, gust48h: 60 }],
  waters: [{ name: "Tiebel", areaKm2: 86.5, coverage: 1, precip1h: 2, precip24h: 41, precip3h: 5, precip48h: 55 }],
  hints: ["Aktive Warnung Regen (orange) für Himmelberg"],
  text: "WETTERLAGE (GeoSphere)\nGebietsniederschlag je Gewässer-Einzugsgebiet:\n- Tiebel: 41 mm\n- Gurk: 10 mm\nHinweise:\n- Aktive Warnung Regen",
  ...over,
});

async function writeSummary(s) {
  // neue mtime erzwingen (Cache im Modul hängt an mtime)
  const f = path.join(dir, "weather_ai.json");
  await fs.writeFile(f, JSON.stringify(s));
  const t = new Date(Date.now() + Math.random() * 100000);
  await fs.utimes(f, t, t);
}

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "wx-ai-"));
  process.env.WEATHER_AI_FILE = path.join(dir, "weather_ai.json");
  const actual=await import("../server/weather/weather_context.js");
  const readPolicy=async()=>({enabled:true,situation:true,simulation:true});
  mod={...actual,getWeatherContext:opts=>actual.getWeatherContext({readPolicy,readSummary:()=>actual.loadWeatherSummary(),...opts}),getWeatherBrief:opts=>actual.getWeatherBrief({readPolicy,readSummary:()=>actual.loadWeatherSummary(),...opts})};
});
afterAll(async () => {
  delete process.env.WEATHER_AI_FILE;
  await fs.rm(dir, { recursive: true, force: true });
});

describe("Wetter-Kontext für die KI", () => {
  it("verweigert alte Telemetrie bei deaktivierter oder unerreichbarer Config", async()=>{
    await writeSummary(summary());
    expect(await mod.getWeatherContext({query:"Wetter?",readPolicy:async()=>({enabled:false})})).toBe("");
    expect(await mod.getWeatherBrief({readPolicy:async()=>{throw new Error("offline");}})).toBe("");
    await fs.unlink(path.join(dir,"weather_ai.json"));
  });

  it("erkennt Wetterfragen", () => {
    expect(mod.isWeatherQuestion("Wie viel Regen ist im Einzugsgebiet der Tiebel gefallen?")).toBe(true);
    expect(mod.isWeatherQuestion("Gibt es eine Unwetterwarnung für Himmelberg?")).toBe(true);
    expect(mod.isWeatherQuestion("Mit Böen ist zu rechnen?")).toBe(true);
    expect(mod.isWeatherQuestion("Wie groß ist das Einzugsgebiet der Tiebel?")).toBe(false);
    expect(mod.isWeatherQuestion("Welche Fahrzeuge sind im Einsatz?")).toBe(false);
  });

  it("ohne Datei: Hinweis bei Wetterfragen, sonst nichts", async () => {
    expect(await mod.getWeatherContext({ query: "Wie wird das Wetter?" })).toMatch(/Keine aktuellen Wetterdaten/);
    expect(await mod.getWeatherContext({ query: "Welche Fahrzeuge?" })).toBe("");
    expect(await mod.getWeatherBrief()).toBe("");
  });

  it("hebt gefragtes Gewässer und Gemeinde hervor", async () => {
    await writeSummary(summary());
    const ctx = await mod.getWeatherContext({ query: "Wie viel Regen fiel an der Tiebel und in Himmelberg?" });
    expect(ctx).toMatch(/GEFRAGTE ORTE/);
    expect(ctx).toMatch(/Einzugsgebiet Tiebel .*letzte 24 h 41 mm/);
    expect(ctx).toMatch(/Gemeinde Himmelberg: .*Warnungen: Regen orange \(aktiv\)/);
    expect(ctx).toMatch(/WETTERLAGE/);
  });

  it("kürzt zuerst die Gewässerliste", async () => {
    await writeSummary(summary());
    const ctx = await mod.getWeatherContext({ query: "Wetter?", maxChars: 70 });
    expect(ctx).not.toMatch(/Gurk/);
    expect(ctx).toMatch(/Hinweise/);
  });

  it("beachtet Konfiguration und markiert alte Daten", async () => {
    await writeSummary(summary({ generatedAt: new Date(Date.now() - 10 * 3600e3).toISOString() }));
    expect(await mod.getWeatherContext({ query: "Regen?" })).toMatch(/ACHTUNG: Wetterdaten zuletzt aktualisiert vor 10 h/);
    expect(await mod.getWeatherBrief({ purpose: "simulation" })).toBe("");
    expect(await mod.getWeatherBrief({ purpose: "situation" })).toMatch(/Aktive Warnung Regen/);

    await writeSummary(summary({ ai: { enabled: true, includeInSituation: false, includeInSimulation: true } }));
    expect(await mod.getWeatherBrief({ purpose: "situation" })).toBe("");
    expect(await mod.getWeatherBrief({ purpose: "simulation" })).toMatch(/WETTER/);

    await writeSummary(summary({ ai: { enabled: false } }));
    expect(await mod.getWeatherContext({ query: "Regen?" })).toBe("");
  });
  it("warnt im Lagebrief bei frisch generierter Zusammenfassung alter Quelldaten",async()=>{
    await writeSummary(summary({sources:{measured:{ageMinutes:400},forecast:{ageMinutes:5,error:"offline"},warnings:{ageMinutes:null}}}));
    const brief=await mod.getWeatherBrief();
    expect(brief).toMatch(/ACHTUNG: Daten veraltet/);
    expect(brief).toContain("measured (400 min)");
    expect(brief).toContain("forecast (5 min, Abruffehler)");
    expect(brief).toContain("warnings (Stand unbekannt)");
  });
  it("hebt einen gefragten Einsatz (Nummer) mit seinem Wetter hervor", async () => {
    await writeSummary(summary({
      incidents: [{ humanId: "E12", title: "Baum auf Straße", ort: "Himmelberg", gemeinde: "Himmelberg",
        values: { temp: 1, wind: 20, precip24h: 30, precip3h: 4, precip48h: 50, gust3h: 40, gust48h: 70 },
        warnings: [{ typeName: "Sturm", levelName: "gelb", active: true }] }],
    }));
    const ctx = await mod.getWeatherContext({ query: "Wie ist das Wetter bei E12?" });
    expect(ctx).toContain("GEFRAGTE ORTE/GEWÄSSER");
    expect(ctx).toContain("Einsatzstelle E12 Baum auf Straße (Himmelberg), Gemeinde Himmelberg");
    expect(ctx).toContain("Warnungen: Sturm gelb (aktiv)");
    const none = await mod.getWeatherContext({ query: "Wetter bei E1?" });
    expect(none).not.toContain("Einsatzstelle E12");
  });

  it("hebt eine gefragte Messstation hervor (auch bei „wie kalt“)", async () => {
    await writeSummary(summary({
      stations: [{ name: "FELDKIRCHEN", altitude: 546, time: new Date(Date.now() - 10 * 60e3).toISOString(), values: { temp: -3, wind: 7, gust: 22, snowDepth: 4 }, precip1h: 1.5, precipHistory: 3.5 }],
      sources: { stations: { ageMinutes: 10 } },
      stationsHistoryHours: 24,
    }));
    const ctx = await mod.getWeatherContext({ query: "Wie kalt ist es in Feldkirchen laut Messstation?" });
    expect(ctx).toContain("Messstation FELDKIRCHEN (546 m), Messung: Temperatur -3 °C");
    expect(ctx).toContain("letzte 24 h 3.5 mm");
    // Stationen-Abruf alt -> keine Werte als aktuelle Messung
    await writeSummary(summary({
      stations: [{ name: "FELDKIRCHEN", values: { temp: -3 } }], stationsHistoryHours: 24,
      sources: { stations: { ageMinutes: 240, error: "nicht erreichbar" } },
    }));
    const old = await mod.getWeatherContext({ query: "Wie kalt ist es in Feldkirchen laut Messstation?" });
    expect(old).toContain("Messstation FELDKIRCHEN: keine aktuellen Messwerte");
    expect(old).not.toContain("Temperatur -3 °C");
    // Abruf frisch, aber diese Station meldet seit Stunden nicht mehr
    await writeSummary(summary({
      stations: [{ name: "FELDKIRCHEN", time: new Date(Date.now() - 5 * 3600e3).toISOString(), values: { temp: -3 } }],
      sources: { stations: { ageMinutes: 10 } },
    }));
    const silent = await mod.getWeatherContext({ query: "Wie kalt ist es in Feldkirchen laut Messstation?" });
    expect(silent).toContain("Messstation FELDKIRCHEN: keine aktuelle Messung");
    expect(silent).not.toContain("Temperatur -3 °C");
  });

  it("nimmt das Datenverzeichnis wie der Server (DATA_DIR, KANBAN_DATA_DIR, EINFO_DATA_DIR)", () => {
    expect(mod.resolveDataRoot({ DATA_DIR: "/srv/einfo-data" })).toBe("/srv/einfo-data");
    expect(mod.resolveDataRoot({ KANBAN_DATA_DIR: "daten" }).endsWith(path.join("server", "daten"))).toBe(true);
    expect(mod.resolveDataRoot({}).endsWith(path.join("server", "data"))).toBe(true);
  });
});
