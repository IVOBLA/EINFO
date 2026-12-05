// Wetter: Messstationen (TAWES) – Stationsauswahl, Werte, Niederschlagssummen, Text für die KI
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";

import { stationsInArea, stationValues, lastValues, sumSince } from "../services/weather/weatherStations.js";
import { normalizeWeatherConfig } from "../services/weather/weatherConfig.js";
import { buildSummary } from "../services/weather/weatherSummary.js";

const defaults = JSON.parse(await fs.readFile(new URL("../db/seeds/weather.defaults.json", import.meta.url), "utf8"));
const cfg = normalizeWeatherConfig({ datasets: { baseUrl: "https://data.test/v1" } }, defaults);
const bbox = [13.8, 46.6, 14.3, 46.92];
const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });

const META = {
  parameters: ["TL", "RR", "FF", "FFX", "DD", "RF", "SCHNEE", "P"].map((name) => ({ name })),
  stations: [
    { id: 11227, name: "FELDKIRCHEN", lat: 46.7219, lon: 14.0969, altitude: 546, is_active: true },
    { id: 11213, name: "VILLACH", lat: 46.6181, lon: 13.8739, altitude: 493, is_active: true },
    { id: 11331, name: "KLAGENFURT-FLUGHAFEN", lat: 46.65, lon: 14.318, altitude: 450, is_active: true }, // außerhalb
    { id: 99999, name: "ALT", lat: 46.7, lon: 14.0, is_active: false },
  ],
};

test("Stationen im Gebiet: nur aktive im Rechteck, alphabetisch; feste IDs möglich", async (t) => {
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  const urls = [];
  globalThis.fetch = async (url) => { urls.push(String(url)); return json(META); };
  const list = await stationsInArea(cfg, bbox);
  assert.deepEqual(list.map((s) => s.name), ["FELDKIRCHEN", "VILLACH"]);
  assert.equal(urls[0], "https://data.test/v1/station/current/tawes-v1-10min/metadata");
  const fixed = await stationsInArea(normalizeWeatherConfig({ datasets: { baseUrl: "https://data.test/v1" }, stations: { stationIds: ["11331"] } }, defaults), bbox);
  assert.deepEqual(fixed.map((s) => s.id), ["11331"]);
  globalThis.fetch = async () => json({ ...META, parameters: [{ name: "TL" }] });
  await assert.rejects(stationsInArea(cfg, bbox), /Parameter RR, FF/);
});

test("Werte: letzter Wert je Parameter, m/s -> km/h, Niederschlag 1 h und 24 h", async (t) => {
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  const now = new Date("2026-12-02T09:00:00Z");
  const urls = [];
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    urls.push(u);
    if (u.pathname.includes("/historical/")) {
      // 10-min-Werte: 3 in der letzten Stunde (je 0.5), 2 davor (je 1.0), einer älter als 24 h (zählt nicht)
      const ts = ["2026-12-01T08:00+00:00", "2026-12-02T06:00+00:00", "2026-12-02T07:00+00:00", "2026-12-02T08:10+00:00", "2026-12-02T08:30+00:00", "2026-12-02T08:50+00:00"];
      return json({ timestamps: ts, features: [{ properties: { station: "11227", parameters: { RR: { data: [9, 1, 1, 0.5, 0.5, 0.5] } } } }] });
    }
    return json({
      timestamps: ["2026-12-02T08:40+00:00", "2026-12-02T08:50+00:00"],
      features: [
        { properties: { station: "11227", parameters: { TL: { data: [-3.2, -3.0] }, FF: { data: [2, null] }, FFX: { data: [5, 6] }, RR: { data: [0, 0.2] } } } },
      ],
    });
  };
  const stations = [{ id: "11227", name: "FELDKIRCHEN", lat: 46.72, lon: 14.1, altitude: 546 }, { id: "11213", name: "VILLACH", lat: 46.62, lon: 13.87 }];
  const out = await stationValues(cfg, stations, now);
  const fk = out[0];
  assert.equal(fk.values.temp, -3);
  assert.equal(fk.values.wind, 7.2);              // 2 m/s (letzter Wert ≠ null)
  assert.equal(fk.values.gust, 21.6);             // 6 m/s
  assert.equal(fk.time, "2026-12-02T08:50+00:00");
  assert.equal(fk.precip1h, 1.5);
  assert.equal(fk.precipHistory, 3.5);
  assert.equal(out[1].values.temp, null);          // keine Daten -> null, kein Fehler
  assert.equal(out[1].precip1h, null);
  const cur = urls.find((u) => u.pathname.endsWith("/station/current/tawes-v1-10min"));
  assert.equal(cur.searchParams.get("station_ids"), "11227,11213");
  assert.ok(cur.searchParams.get("parameters").split(",").includes("SCHNEE"));
  assert.equal(urls.find((u) => u.pathname.includes("/historical/")).searchParams.get("parameters"), "RR");
});

test("Hilfsfunktionen und Text für die KI", () => {
  assert.deepEqual(lastValues({ properties: { parameters: { TL: { data: [1, null] } } } }, ["a", "b"]), { TL: { value: 1, time: "a" } });
  assert.equal(sumSince({ properties: { parameters: { RR: { data: [null] } } } }, ["2026-01-01T00:00Z"], "RR", 0), null);
  const recent = new Date(Date.now() - 10 * 60e3).toISOString();
  const s = buildSummary({
    stations: { updatedAt: new Date().toISOString(), measuredAt: recent, items: [
      { name: "FELDKIRCHEN", altitude: 546, time: recent, values: { temp: -3, wind: 7.2, gust: 21.6, snowDepth: 4 }, precip1h: 1.5, precipHistory: 3.5 },
      { name: "VILLACH", time: new Date(Date.now() - 5 * 3600e3).toISOString(), values: { temp: 9 } }, // meldet nicht mehr
    ] },
    warnings: { byGemeinde: {} }, waters: [],
  }, cfg);
  assert.equal(s.stations.length, 2);
  assert.match(s.text, /- VILLACH: keine aktuelle Messung/);
  assert.doesNotMatch(s.text, /9 °C/);
  // erfolgreicher Abruf, aber nur alte Messwerte -> Quelle gilt als veraltet
  const oldOnly = buildSummary({ stations: { updatedAt: new Date().toISOString(), measuredAt: new Date(Date.now() - 4 * 3600e3).toISOString(),
    items: [{ name: "X", values: { temp: 1 } }] }, warnings: { byGemeinde: {} }, waters: [] }, cfg);
  assert.ok(oldOnly.sources.stations.ageMinutes >= 239);
  assert.match(oldOnly.text, /ACHTUNG: veraltete oder fehlende Daten: .*stations/);
  assert.match(s.text, /Messstationen \(gemessen, Quelle GeoSphere Austria, .*; Temperatur; .* 1 h \/ 24 h; Schneehöhe; weitere\):/);
  assert.match(s.text, /- FELDKIRCHEN \(546 m\), .*: -3 °C; 7\.2 km\/h \/ 21\.6 km\/h; 1\.5 mm \/ 3\.5 mm; 4 cm/);
  // Abruf fehlgeschlagen, alter Stand: Stationen als Quelle mit Fehler, keine Werte als Messung
  const stale = buildSummary({
    stations: { updatedAt: new Date(Date.now() - 4 * 3600e3).toISOString(), error: "tawes: nicht erreichbar", items: [{ name: "FELDKIRCHEN", values: { temp: -3 } }] },
    warnings: { byGemeinde: {} }, waters: [],
  }, cfg);
  assert.equal(stale.sources.stations.error, "tawes: nicht erreichbar");
  assert.match(stale.text, /letzter Abruf fehlgeschlagen: .*stations \(tawes: nicht erreichbar\)/);
  assert.match(stale.text, /Messstationen: keine aktuellen Messwerte/);
  assert.doesNotMatch(stale.text, /- FELDKIRCHEN/);
  const off = buildSummary({ stations: { items: [{ name: "X", values: {} }] }, warnings: { byGemeinde: {} }, waters: [] },
    normalizeWeatherConfig({ stations: { enabled: false } }, defaults));
  assert.equal(off.stations.length, 0);
});

test("station source without any station in the weather area is reported, not green", async () => {
  const { stationSourceError } = await import("../services/weather/weatherService.js");
  assert.match(stationSourceError([]), /keine Messstationen im Wettergebiet/);
  assert.equal(stationSourceError([{ id: "1" }]), null);
  assert.equal(stationSourceError(Object.assign([{ id: "1" }], { historyError: "Verlauf: HTTP 500" })), "Verlauf: HTTP 500");
});

test("configuration findings keep the regular interval, fetch errors retry early", async () => {
  const { isDue } = await import("../services/weather/weatherService.js");
  const now = Date.parse("2026-12-05T12:00:00Z"), at = new Date(now - 11 * 60e3).toISOString();
  // 30-minute interval, last attempt 11 minutes ago
  assert.equal(isDue({ error: "x: nicht erreichbar", retryFast: true, attemptAt: at, updatedAt: at }, 30, now), true);
  assert.equal(isDue({ error: "x: keine Messstationen im Wettergebiet", retryFast: false, attemptAt: at, updatedAt: at }, 30, now), false);
  // Without the flag (datasets) the previous behavior is unchanged.
  assert.equal(isDue({ error: "HTTP 500", attemptAt: at, updatedAt: at }, 30, now), true);
});
