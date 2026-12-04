// Wetter: Anbieter je Aufgabe (GeoSphere, Open-Meteo, GeoJSON-Stationsquellen wie Land Kärnten), Umschalten im Dienst
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { normalizeWeatherConfig } from "../services/weather/weatherConfig.js";
import { buildUrl, toSeries, fetchDataset } from "../services/weather/providers/openmeteo.js";
import { stepSeries, sumWindow, normalizeStations } from "../services/weather/providers/stationsGeojson.js";
import { providerOptions, rawStationSource } from "../services/weather/providers/index.js";
import { evalForecast } from "../services/weather/weatherGrid.js";

const defaults = JSON.parse(await fs.readFile(new URL("../db/seeds/weather.defaults.json", import.meta.url), "utf8"));
const cfg = normalizeWeatherConfig({}, defaults);

test("Konfiguration: Standard-Anbieter, ungültige Namen, Stationsquellen, Quellenangabe", () => {
  assert.deepEqual({ ...cfg.providers }, { warnings: "geosphere", measured: "geosphere", nowcast: "geosphere", forecast: "geosphere", stations: ["geosphere", "ktn-niederschlag"] });
  assert.match(cfg.attribution, /GeoSphere Austria.*Land Kärnten/);
  assert.equal(cfg.stationSources["ktn-niederschlag"].error, null);
  assert.deepEqual(providerOptions(cfg).forecast, ["geosphere", "openmeteo", "none"]);

  const c = normalizeWeatherConfig({
    providers: { warnings: "dwd", forecast: "openmeteo", nowcast: "none", stations: ["geosphere", "gibtsnicht", "x"] },
    stationSources: { x: { type: "csv", url: "https://a.test/" } },
  }, defaults);
  assert.equal(c.providers.warnings, "geosphere", "unbekannter Anbieter -> Standard");
  assert.equal(c.providers.forecast, "openmeteo");
  assert.equal(c.providers.nowcast, "none");
  assert.deepEqual(c.providers.stations, ["geosphere", "x"]);
  assert.deepEqual(c.providerErrors, ["Stationsquelle „gibtsnicht“ ist nicht definiert"]);
  assert.match(c.stationSources.x.error, /unbekannter Typ „csv“/);
  assert.match(c.attribution, /Open-Meteo/);
  assert.equal(normalizeWeatherConfig({ attribution: "Eigene Angabe" }, defaults).attribution, "Eigene Angabe");
});

test("Open-Meteo: Adresse, Umrechnung, mehrere Punkte, gemessen nur bis jetzt", async (t) => {
  const pts = [{ lat: 46.7, lon: 14.0 }, { lat: 46.75, lon: 14.1 }];
  const url = new URL(buildUrl({ ...cfg.openmeteo, apiKey: "k" }, "forecast", { hours: 48 }, pts));
  assert.equal(url.searchParams.get("latitude"), "46.7000,46.7500");
  assert.equal(url.searchParams.get("hourly"), "precipitation,snowfall,temperature_2m,wind_gusts_10m,cape");
  assert.equal(url.searchParams.get("wind_speed_unit"), "ms");
  assert.equal(url.searchParams.get("forecast_hours"), "50");
  assert.equal(url.searchParams.get("apikey"), "k");
  assert.equal(new URL(buildUrl(cfg.openmeteo, "nowcast", {}, pts)).searchParams.get("minutely_15"), "precipitation,wind_gusts_10m");

  const m = toSeries("measured", { hourly: { precipitation: [1], temperature_2m: [2], wind_speed_10m: [10], wind_direction_10m: [270] } });
  assert.ok(Math.abs(m.windU[0] - 10) < 1e-9 && Math.abs(m.windV[0]) < 1e-9, "Westwind -> U positiv");
  assert.equal(toSeries("forecast", { hourly: { snowfall: [7] } }).snow[0], 10, "7 cm Schnee = 10 mm Wasserwert");

  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  const now = new Date("2026-12-02T12:30:00Z");
  const hours = ["2026-12-02T10:00", "2026-12-02T11:00", "2026-12-02T12:00", "2026-12-02T13:00"];
  globalThis.fetch = async (u) => {
    const q = new URL(u).searchParams;
    const n = q.get("latitude").split(",").length;
    const loc = (k) => ({ hourly: { time: hours, precipitation: [1, 2, 3, 4].map((x) => x * (k + 1)), snowfall: [0, 0, 0, 0], temperature_2m: [1, 2, 3, 4], wind_gusts_10m: [10, 20, 5, 5], cape: [0, 0, 0, 0],
      wind_speed_10m: [1, 1, 1, 1], wind_direction_10m: [0, 0, 0, 0] } });
    return new Response(JSON.stringify(n === 1 ? loc(0) : Array.from({ length: n }, (_, k) => loc(k))), { status: 200 });
  };
  const fc = await fetchDataset(cfg, "forecast", { hours: 48 }, pts, { now });
  assert.equal(fc.ts.series.length, 2);
  assert.equal(fc.ts.timestamps[0], "2026-12-02T10:00:00.000Z");
  const vals = evalForecast(fc.ts, { hours: 48, params: fc.params }, now);
  assert.equal(vals[1].precip48h, 8, "nur Schritte nach jetzt (13:00), zweiter Punkt doppelt");
  assert.equal(vals[0].gust48h, 18, "5 m/s -> 18 km/h");
  assert.equal(vals[0].snowLimitMin48h, null, "nicht verfügbar");
  const ms = await fetchDataset(cfg, "measured", { hours: 24 }, pts, { now });
  assert.deepEqual(ms.ts.timestamps, ["2026-12-02T10:00:00.000Z", "2026-12-02T11:00:00.000Z", "2026-12-02T12:00:00.000Z"]);
  assert.equal(ms.modelOnly, true);
  globalThis.fetch = async () => new Response(JSON.stringify({ error: true, reason: "Parameter falsch" }), { status: 400 });
  await assert.rejects(fetchDataset(cfg, "forecast", { hours: 48 }, pts, { now }), /Open-Meteo: Parameter falsch/);
});

test("GeoJSON-Stationen (Kärnten Niederschlag): Treppe, Summen, Gebiet, Zusatzwerte", () => {
  const T = (h, m = 0) => `2026-12-02T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+01:00`;
  // komprimiert: 0 bis 11:00, dann 0,5 mm je 15 min bis 12:00, dann 0
  const werte = [{ date: T(8), value: 0 }, { date: T(11), value: 0 }, { date: T(11, 15), value: 0.5 }, { date: T(12), value: 0.5 }, { date: T(12, 15), value: 0 }, { date: T(13), value: 0 }];
  const ser = stepSeries(werte, { compressed: true, stepMinutes: 15 });
  assert.equal(ser.length, 21);
  assert.equal(sumWindow(ser, Date.parse(T(11)), Date.parse(T(12))), 2);
  assert.equal(stepSeries(werte).length, 6, "unkomprimiert unverändert");

  const src = { ...cfg.stationSources["ktn-niederschlag"], name: "ktn-niederschlag" };
  const data = { type: "FeatureCollection", features: [
    { type: "Feature", geometry: { type: "Point", coordinates: [14.09, 46.72] }, properties: {
      typ: "Niederschlagsstation", id: 15, name: "Feldkirchen", hoehe: 554, letzter_wert_n_15min: 0, letzter_wert_n_15min_date: T(13),
      letzter_wert_n_3d: 12.4, letzter_wert_t: -1.2, werte: { niederschlag: werte, lufttemperatur: [] } } },
    { type: "Feature", geometry: { type: "Point", coordinates: [12.9, 46.7] }, properties: { id: 99, name: "Oberdrauburg" } },
  ] };
  const [st, ...rest] = normalizeStations(cfg, src, data, cfg.area.bbox, new Date(T(13)));
  assert.equal(rest.length, 0, "außerhalb des Gebiets");
  assert.equal(st.id, "ktn-niederschlag:15");
  assert.equal(st.altitude, 554);
  assert.equal(st.values.temp, -1.2);
  assert.equal(st.values.precip10m, 0);
  assert.equal(st.stepMinutes, 15);
  assert.equal(st.precip1h, 0, "Intervalle mit Ende 12:15–13:00 sind 0 (0,5 mm um 12:00 gehört zu 11:45–12:00)");
  assert.equal(st.precipHistory, 2, "4 × 0,5 mm (Intervalle mit Ende 11:15–12:00)");
  assert.deepEqual(st.extra, [{ label: "Niederschlag 3 Tage", unit: "mm", value: 12.4 }]);
});

test("Dienst: Prognose auf Open-Meteo umschalten, Warnungen abwählen, Stationen je Quelle", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "weather-prov-"));
  await fs.mkdir(path.join(dir, "conf"), { recursive: true });
  const confFile = path.join(dir, "conf", "weather.json");
  const base = {
    area: { bbox: [14.0, 46.7, 14.1, 46.75], gridSpacingKm: 5, warningSampleKm: 5 },
    warnings: { baseUrl: "https://warn.test/api" }, datasets: { baseUrl: "https://data.test/v1" },
    stationSources: { "ktn-niederschlag": { url: "https://ktn.test/n.json" } },
    providers: { measured: "none", nowcast: "none", stations: ["ktn-niederschlag"] },
    waters: { enabled: false }, incidents: { enabled: false },
  };
  let custom=base;
  const calls = [];
  const real = globalThis.fetch;
  const json = (b) => new Response(JSON.stringify(b), { status: 200 });
  globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(url);
    calls.push(u.host);
    if (u.pathname.endsWith("/getWarnstatus")) return new Response(null, { status: 200, headers: { "last-modified": "x" } });
    if (u.pathname.endsWith("/getWarningsForCoords")) return json({ properties: { location: { properties: { gemeindenr: "1", name: "A" } }, warnings: [] } });
    if (u.pathname.endsWith("/getGewitterAuto")) return json({ features: [] });
    if (u.host === "ktn.test") return json({ type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Point", coordinates: [14.05, 46.72] },
      properties: { id: 1, name: "Station K", letzter_wert_t: 3, letzter_wert_n_15min_date: new Date().toISOString() } }] });
    if (u.host === "api.open-meteo.com") {
      const n = u.searchParams.get("latitude").split(",").length;
      const time = [1, 2, 3].map((h) => new Date(Date.now() + h * 3600e3).toISOString().slice(0, 13) + ":00");
      const loc = { hourly: { time, precipitation: [1, 1, 1], snowfall: [0, 0, 0], temperature_2m: [0, 1, 2], wind_gusts_10m: [10, 10, 10], cape: [0, 0, 0] } };
      return json(n === 1 ? loc : Array.from({ length: n }, () => loc));
    }
    if (u.pathname.endsWith("/metadata")) return json({ parameters: ["tp", "sf", "2t", "10fg", "snowlmt", "cape"].map((name) => ({ name })) });
    const pts = u.searchParams.getAll("lat_lon");
    return json({ reference_time: new Date().toISOString(), timestamps: [1, 2].map((h) => new Date(Date.now() + h * 3600e3).toISOString()),
      features: pts.map((p) => ({ geometry: { coordinates: p.split(",").reverse().map(Number) }, properties: { parameters: Object.fromEntries(u.searchParams.getAll("parameters").map((n) => [n, { data: [2, 2] }])) } })) });
  };
  const svc = await import("../services/weather/weatherService.js");
  t.after(async () => { svc.stopWeather(); globalThis.fetch = real; await fs.rm(dir, { recursive: true, force: true }); });
  await svc.startWeather({ dataDir: dir, readOperationalBoard:async()=>({columns:{}}),configStore:{async get(){return {defaults,custom};}} });

  let st = await svc.refreshWeatherNow();
  assert.equal(st.sources.forecast.provider, "geosphere");
  assert.equal((await svc.getWeatherGrid()).values.precip48h[0], 4);
  assert.equal(st.sources.stations.count, 1);
  assert.equal(st.sources.stations.bySource["ktn-niederschlag"].count, 1);
  assert.ok(!calls.includes("api.open-meteo.com"));

  // umschalten: Prognose von Open-Meteo, keine Warnungen
  custom={ ...base, providers: { ...base.providers, forecast: "openmeteo", warnings: "none" } };
  await new Promise((r) => setTimeout(r, 20));
  st = await svc.refreshWeatherNow();
  assert.equal(st.sources.forecast.provider, "openmeteo");
  assert.equal(st.sources.forecast.error, null);
  assert.equal((await svc.getWeatherGrid()).values.precip48h[0], 3, "Werte von Open-Meteo");
  assert.equal(st.area.gemeinden, 0, "Warnungen abgewählt -> keine Gemeinden mit Warnungen");
  const sum = (await svc.getWeatherSummary());
  assert.match(sum.text, /Anbieter: gemessen aus|Anbieter: .*Prognose Open-Meteo/);
  assert.match(sum.text, /Stationen Land Kärnten/);
  assert.match(sum.attribution, /Open-Meteo/);
  // Rohdaten zur Kontrolle der Feldzuordnung (Admin)
  const raw = await rawStationSource(await (await import("../services/weather/weatherConfig.js")).getWeatherConfig(), "ktn-niederschlag");
  assert.equal(raw.count, 1);
  assert.equal(raw.sample[0].properties.name, "Station K");
  await assert.rejects(rawStationSource(cfg, "gibtsnicht"), /nicht definiert/);
});
