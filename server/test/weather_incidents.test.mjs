// Wetter an den Einsatzstellen (weatherIncidents.js + Zusammenfassung für die KI)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { readActiveIncidents, incidentWeather, pointInGeometry } from "../services/weather/weatherIncidents.js";
import { buildSummary } from "../services/weather/weatherSummary.js";
import { makeGrid } from "../services/weather/weatherGrid.js";
import { normalizeWeatherConfig } from "../services/weather/weatherConfig.js";

const defaults = JSON.parse(await fs.readFile(new URL("../db/seeds/weather.defaults.json", import.meta.url), "utf8"));
const cfg = normalizeWeatherConfig({}, defaults);

const square = (w, s, e, n) => ({ type: "Polygon", coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] });

test("aktive Einsätze aus Core-Snapshot: nur mit Koordinaten, nur gewählte Spalten", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wx-inc-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "board.json");
  await fs.writeFile(file,"{kaputt");
  const board = { columns: {
    neu: { items: [{ id: "a", humanId: "E2", content: "Baum über Straße", ort: "Himmelberg", latitude: 46.75, longitude: 14.03 },
      { id: "b", humanId: "E3", content: "ohne Koordinaten", latitude: null, longitude: null }] },
    "in-bearbeitung": { items: [{ id: "c", humanId: "E1", content: "Keller", latitude: "46.72", longitude: "14.09" }] },
    erledigt: { items: [{ id: "d", humanId: "E0", latitude: 46.7, longitude: 14.0 }] },
  } };
  const readBoard=async()=>board;
  const list = await readActiveIncidents(readBoard, { columns: ["neu", "in-bearbeitung"], max: 10 });
  assert.deepEqual(list.map((x) => x.humanId), ["E1", "E2"]);
  assert.equal(list[0].lat, 46.72);
  assert.equal((await readActiveIncidents(readBoard, { max: 1 })).length, 1);
  assert.deepEqual(await readActiveIncidents(async()=>({columns:{}})), []);
  await assert.rejects(readActiveIncidents(async()=>{throw Error("Core offline");}),/Core offline/);
});

test("Gemeinde über die Fläche, Warnungen und Werte am nächsten Rasterpunkt", () => {
  const grid = makeGrid([14.0, 46.7, 14.1, 46.8], 2);
  const values = grid.points.map((p) => ({ temp: p.lat > 46.75 ? -1 : 2, precip3h: 25, gust48h: 50 }));
  const now = new Date("2026-12-02T08:00:00Z");
  const places = [
    // Punkt von "Ost" liegt näher, die Einsatzstelle aber in der Fläche von "West"
    { name: "West", lat: 46.75, lon: 14.0, geometry: square(14.0, 46.7, 14.06, 46.8),
      warnings: [{ typeName: "Regen", levelName: "orange", level: 2, start: "2026-12-02T06:00:00Z", end: "2026-12-02T18:00:00Z" },
        { typeName: "Sturm", levelName: "gelb", level: 1, start: "2026-12-01T06:00:00Z", end: "2026-12-01T18:00:00Z" }] },
    { name: "Ost", lat: 46.75, lon: 14.065, geometry: square(14.06, 46.7, 14.1, 46.8), warnings: [] },
  ];
  const [r] = incidentWeather([{ humanId: "E1", lat: 46.74, lon: 14.055 }], { grid, values, places, now });
  assert.equal(r.gemeinde, "West");
  assert.equal(r.inside, true);
  assert.deepEqual(r.warnings.map((w) => [w.typeName, w.active]), [["Regen", true]]); // abgelaufene fehlt
  assert.equal(r.values.temp, 2);
  const [out] = incidentWeather([{ lat: 48, lon: 16 }], { grid, values, places, now });
  assert.equal(out.inside, false);
  assert.equal(out.gemeinde, null);          // außerhalb des Rasters keine Gemeinde/Warnung
  assert.deepEqual(out.warnings, []);
  assert.ok(pointInGeometry({ type: "MultiPolygon", coordinates: [square(0, 0, 1, 1).coordinates] }, 0.5, 0.5));
  assert.ok(!pointInGeometry(null, 0, 0));
});

test("Zusammenfassung: Einsatzstellen im KI-Text und als Hinweis bei Warnung/Schwellwert", () => {
  const grid = makeGrid([14.0, 46.7, 14.1, 46.8], 2);
  const now = new Date();
  const state = {
    grid,
    measured: { values: grid.points.map(() => ({ temp: 1, precip24h: 5 })) },
    nowcast: { values: grid.points.map(() => ({ precip3h: 30, gust3h: 40 })) },
    forecast: { values: grid.points.map(() => ({ precip48h: 10, gust48h: 50 })) },
    warnings: { byGemeinde: { 1: { name: "Himmelberg", lat: 46.75, lon: 14.03, geometry: null,
      warnings: [{ typeName: "Regen", levelName: "orange", level: 2, start: new Date(now - 3600e3).toISOString(), end: new Date(+now + 3600e3).toISOString() }] } } },
    incidents: [{ id: "a", humanId: "E7", title: "Keller unter Wasser", ort: "Himmelberg", lat: 46.75, lon: 14.03, column: "neu" }],
    waters: [],
  };
  const s = buildSummary(state, cfg, now);
  assert.equal(s.incidents.length, 1);
  assert.equal(s.incidents[0].gemeinde, "Himmelberg");
  assert.match(s.text, /Wetter an den Einsatzstellen/);
  assert.match(s.text, /E7 Keller unter Wasser \(Himmelberg\), Gemeinde Himmelberg: AKTIV Regen orange/);
  assert.ok(s.hints.some((h) => /Einsatzstelle E7 .*Warnung Regen orange.*Schwellwert/.test(h)));
  // nur kommende Warnung, kein Schwellwert: trotzdem Hinweis mit Beginn
  const later = { ...state, nowcast: { values: grid.points.map(() => ({ precip3h: 1 })) },
    warnings: { byGemeinde: { 1: { ...state.warnings.byGemeinde[1], warnings: [{ typeName: "Sturm", levelName: "gelb", level: 1,
      start: new Date(+now + 7200e3).toISOString(), end: new Date(+now + 9000e3).toISOString() }] } } } };
  assert.ok(buildSummary(later, cfg, now).hints.some((h) => /Einsatzstelle E7 .*kommende Warnung Sturm gelb ab/.test(h)));
  // Einsatzstellen-Abschnitt steht vor den langen Listen (bleibt beim Kürzen erhalten)
  assert.ok(s.text.indexOf("Wetter an den Einsatzstellen") < s.text.indexOf("Gebiet "));
});
