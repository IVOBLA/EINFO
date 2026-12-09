import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { deepMerge, normalizeWeatherConfig } from "../services/weather/weatherConfig.js";
import { normalizeWarning, matchFeatures, timeseries } from "../services/weather/geosphereClient.js";
import {
  makeGrid, evalMeasured, evalNowcast, evalForecast, areaBlocks, statsOver, nearestIndex, stepsBetween,
} from "../services/weather/weatherGrid.js";
import { buildSummary, collectWarnings } from "../services/weather/weatherSummary.js";
import { isDue } from "../services/weather/weatherService.js";

const defaults = JSON.parse(await fs.readFile(new URL("../db/seeds/weather.defaults.json", import.meta.url), "utf8"));
const cfg = normalizeWeatherConfig({}, defaults);

test("Konfiguration: eigene Werte überschreiben nur ihre Schlüssel", () => {
  const c = normalizeWeatherConfig({
    warnings: { baseUrl: "https://example.org/warn/" },
    datasets: { forecast: { resource: "nwp-v3-1h-1km", params: { precip: "tp" } } },
  }, defaults);
  assert.equal(c.warnings.baseUrl, "https://example.org/warn");     // ohne Schrägstrich am Ende
  assert.equal(c.warnings.coordsPath, "/getWarningsForCoords");      // Standard bleibt
  assert.equal(c.datasets.forecast.resource, "nwp-v3-1h-1km");
  assert.deepEqual(c.datasets.forecast.params, { precip: "tp", snow: "sf", temp: "2t", gust: "10fg", snowLimit: "snowlmt", cape: "cape" });
  assert.equal(c.datasets.nowcast.resource, "nowcast-v1-15min-1km");
});

test("Konfiguration: ungültige Werte fallen auf Standard zurück", () => {
  const c = normalizeWeatherConfig({
    http: null, area: { bbox: [14, 46, 13, 47], gridSpacingKm: 0.1 },
    warnings: { baseUrl: "ftp://x" }, datasets: { measured: { resource: "../etc" } },
  }, defaults);
  assert.equal(c.http.timeoutMs, defaults.http.timeoutMs);
  assert.deepEqual(c.area.bbox, defaults.area.bbox);
  assert.equal(c.area.gridSpacingKm, 1);
  assert.equal(c.warnings.baseUrl, defaults.warnings.baseUrl);
  assert.equal(c.datasets.measured.resource, "inca-v1-1h-1km");
  assert.equal(c.ai.includeInSimulation, false);
});

test("Konfiguration: Wetter-Hinweis im Stab (notify) wird begrenzt", () => {
  const c = normalizeWeatherConfig({ notify: { minLevel: 7, pollSeconds: 1, sound: false } }, defaults);
  assert.equal(c.notify.minLevel, 3);
  assert.equal(c.notify.pollSeconds, 15);
  assert.equal(c.notify.sound, false);
  assert.equal(c.notify.enabled, true);
  assert.equal(c.notify.includeUpcoming, true);
});

test("deepMerge ignoriert Kommentarschlüssel und ersetzt Arrays", () => {
  assert.deepEqual(deepMerge({ a: [1, 2], b: { c: 1 } }, { _x: 1, a: [3], b: { d: 2 } }), { a: [3], b: { c: 1, d: 2 } });
});

test("Raster: Abstand und Lage", () => {
  const g = makeGrid([13.8, 46.6, 14.3, 46.92], 2);
  assert.ok(g.points.length > 300 && g.points.length < 400, `Anzahl ${g.points.length}`);
  assert.ok(g.points.every((p) => p.lon > 13.8 && p.lon < 14.3 && p.lat > 46.6 && p.lat < 46.92));
  const i = nearestIndex(g, 46.72, 14.09);
  assert.ok(i >= 0);
  assert.equal(nearestIndex(g, 48, 16), -1);
});

test("Warnung normalisieren (Epoch bevorzugt, Ortszeit als Ersatz)", () => {
  const w = normalizeWarning({
    warnid: 7, warntypid: 2, warnstufeid: 2, rawinfo: { start: "1700000000" }, end: "15.11.2023 08:00", text: " Regen ",
  });
  assert.equal(w.typeName, "Regen");
  assert.equal(w.levelName, "orange");
  assert.equal(w.start, new Date(1700000000 * 1000).toISOString());
  assert.equal(w.end, "2023-11-15T07:00:00.000Z"); // Winterzeit: UTC+1
  assert.equal(w.text, "Regen");
});

test("Antwort-Features werden den Punkten zugeordnet", () => {
  const pts = [{ lat: 46.7, lon: 14.0 }, { lat: 46.8, lon: 14.1 }];
  const feats = [{ geometry: { coordinates: [14.1001, 46.8001] }, id: "b" }];
  const m = matchFeatures(pts, feats);
  assert.equal(m[0], null);
  assert.equal(m[1].id, "b");
});

test("Konfiguration: Zeitlimit und Paketgröße je Datensatz (0 = allgemein)", () => {
  const c = normalizeWeatherConfig({ datasets: { nowcast: { timeoutMs: 999999, maxPointsPerRequest: "x" }, measured: { timeoutMs: 20000 } } }, defaults);
  assert.equal(c.datasets.nowcast.timeoutMs, 120000);       // begrenzt
  assert.equal(c.datasets.nowcast.maxPointsPerRequest, 0);  // ungültig -> allgemeiner Wert
  assert.equal(c.datasets.measured.timeoutMs, 20000);
  assert.equal(c.datasets.forecast.timeoutMs, 0);
  assert.equal(cfg.datasets.nowcast.timeoutMs, 45000);      // Standard für den Nowcast
  assert.equal(cfg.datasets.nowcast.maxPointsPerRequest, 25);
});

test("Zeitreihen: Zeitüberschreitung teilt das Paket, Werte landen beim richtigen Punkt", async (t) => {
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  const sizes = [];
  const tsA = ["2026-12-02T08:00+00:00", "2026-12-02T08:15+00:00", "2026-12-02T08:30+00:00"];
  const tsB = ["2026-12-02T08:15+00:00", "2026-12-02T08:30+00:00", "2026-12-02T08:45+00:00"]; // neuer Lauf
  globalThis.fetch = async (url, opts) => {
    const u = new URL(url);
    const pts = u.searchParams.getAll("lat_lon");
    sizes.push({ n: pts.length, timeout: opts.signal });
    if (pts.length > 6) { const e = new Error("t"); e.name = "TimeoutError"; throw e; }
    const later = Number(pts[0].split(",")[0]) >= 46.775;
    return new Response(JSON.stringify({
      reference_time: "x", timestamps: later ? tsB : tsA,
      features: pts.map((p) => {
        const lat = Number(p.split(",")[0]);
        return { geometry: { coordinates: [Number(p.split(",")[1]), lat] }, properties: { parameters: { rr: { data: [lat, lat, lat] } } } };
      }),
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const points = Array.from({ length: 16 }, (_, i) => ({ lat: Number((46.70 + i * 0.01).toFixed(2)), lon: 14.0 }));
  const ds = { type: "timeseries", mode: "forecast", resource: "nowcast-test", params: { precip: "rr" }, maxPointsPerRequest: 16, timeoutMs: 5000 };
  const c = { ...cfg, datasets: { ...cfg.datasets, baseUrl: "https://data.test/v1" } };
  const ts = await timeseries(c, ds, points);
  assert.deepEqual(sizes.map((s) => s.n), [16, 8, 4, 4, 8, 4, 4]);
  assert.equal(ts.splits, 3);
  assert.deepEqual(ts.timestamps, tsA);
  assert.deepEqual(ts.series[0].rr, [46.7, 46.7, 46.7]);
  // Punkte aus dem späteren Lauf: nach Zeitstempel eingeordnet (08:00 fehlt dort -> null)
  assert.deepEqual(ts.series[15].rr, [null, 46.85, 46.85]);
  assert.ok(ts.series.every(Boolean), "jeder Punkt hat Werte");
});

test("Zeitreihen: Fehlermeldung nennt Zeitlimit und Paketgröße", async (t) => {
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  globalThis.fetch = async () => { const e = new Error("t"); e.name = "TimeoutError"; throw e; };
  const points = Array.from({ length: 4 }, (_, i) => ({ lat: 46.7 + i * 0.01, lon: 14.0 }));
  const ds = { type: "timeseries", mode: "forecast", resource: "x", params: { precip: "rr" }, maxPointsPerRequest: 4, timeoutMs: 45000 };
  await assert.rejects(timeseries(cfg, ds, points), /Zeitüberschreitung nach 45 s bei 4 Punkten/);
});

const T = (h) => new Date(Date.UTC(2026, 11, 2, h)).toISOString();

test("Ersatz für den Nowcast: Kurzverlauf der Prognose, nächste 3 h zur Anzeigezeit", async () => {
  const { shortSeries, nextHoursFromShort } = await import("../services/weather/weatherGrid.js");
  const { nowcastFallback, mergedValues } = await import("../services/weather/weatherSummary.js");
  const now = new Date("2026-12-02T12:00:00Z");
  const ts = {
    timestamps: ["2026-12-02T10:00+00:00", "2026-12-02T11:00+00:00", "2026-12-02T12:00+00:00", "2026-12-02T13:00+00:00",
      "2026-12-02T14:00+00:00", "2026-12-02T15:00+00:00", "2026-12-02T16:00+00:00"],
    series: [{ tp: [9, 1, 2, 3, 4, 5, 6], "10fg": [1, 1, 1, 10, 20, 5, 30] }],
  };
  const ds = { params: { precip: "tp", gust: "10fg" } };
  const short = shortSeries(ts, ds, now, 12);
  assert.equal(short.timestamps[0], "2026-12-02T11:00+00:00");    // 1 h Puffer zurück
  const next = nextHoursFromShort(short, now, 3);
  assert.deepEqual(next[0], { precip3h: 12, gust3h: 72 });         // 13–15 Uhr: 3+4+5 mm, max 20 m/s
  // eine Stunde später verschiebt sich das Fenster (Prognose nur alle 3 h abgerufen)
  assert.deepEqual(nextHoursFromShort(short, new Date("2026-12-02T13:00:00Z"), 3)[0], { precip3h: 15, gust3h: 108 });
  const state = {
    grid: { points: [{ lat: 46.7, lon: 14 }] },
    nowcast: { updatedAt: "2026-12-02T07:56:00Z", referenceTime: "2026-12-02T07:30+00:00", values: [{ precip3h: 99, gust3h: 99 }] },
    forecast: { short, values: [{ precip48h: 20 }] },
  };
  assert.equal(nowcastFallback(state, now), true);
  assert.deepEqual(mergedValues(state, now)[0], { precip3h: 12, gust3h: 72, precipType: null, precip48h: 20 });
  const fresh = { ...state, nowcast: { updatedAt: "2026-12-02T11:50:00Z", referenceTime: "2026-12-02T11:30+00:00", values: [{ precip3h: 1, gust3h: 2 }] } };
  assert.equal(nowcastFallback(fresh, now), false);
  assert.equal(mergedValues(fresh, now)[0].precip3h, 1);
  // Ersatz gewählt, Kurzverlauf abgelaufen: keine Werte statt des alten Nowcasts
  const late = new Date("2026-12-03T06:00:00Z");
  assert.equal(nowcastFallback(state, late), true);
  assert.equal(mergedValues(state, late)[0].precip3h, null);
  assert.equal(mergedValues(state, late)[0].gust3h, null);
  // konfigurierte Grenze für den Modelllauf gilt (0 = keine Prüfung, größerer Wert = toleranter)
  const oldRun = { ...fresh, nowcast: { ...fresh.nowcast, referenceTime: "2026-12-02T09:00+00:00" } }; // 3 h alt
  assert.equal(nowcastFallback(oldRun, now), true);
  assert.equal(nowcastFallback({ ...oldRun, nowcast: { ...oldRun.nowcast, maxRunAgeMinutes: 0 } }, now), false);
  assert.equal(nowcastFallback({ ...oldRun, nowcast: { ...oldRun.nowcast, maxRunAgeMinutes: 240 } }, now), false);
});

test("Auswertung gemessen/Nowcast/Prognose", () => {
  const measured = evalMeasured(
    { timestamps: [T(0), T(1), T(2)], series: [{ RR: [1, 2, null], T2M: [3, 4, 5], UU: [3, 3, 3], VV: [4, 4, 4] }] },
    cfg.datasets.measured
  );
  assert.deepEqual(measured[0], { precip1h: 2, precip24h: 3, temp: 5, wind: 18 });

  const now = new Date(T(10));
  const nc = evalNowcast({ timestamps: [T(9), T(10), T(11)], series: [{ rr: [9, 1, 2], fx: [30, 10, 20], t2m: [], pt: [0, 1, 1] }] }, cfg.datasets.nowcast, now);
  assert.deepEqual(nc[0], { precip3h: 3, gust3h: 72, precipType: 1 }); // 09:00 liegt vor "jetzt"

  const fc = evalForecast({
    timestamps: [T(10), T(11), T(12)],
    series: [{ tp: [1, 2, 3], sf: [0, 0, 1], "2t": [1, -2, 0], "10fg": [5, 10, 7], snowlmt: [900, 700, 800], cape: [0, 5, 1] }],
  }, { ...cfg.datasets.forecast, hours: 2 }, now);
  assert.deepEqual(fc[0], { precip48h: 3, snow48h: 0, gust48h: 36, tempMin48h: -2, tempMax48h: 1, snowLimitMin48h: 700, capeMax48h: 5 });
});

test("Zeitschritte und Gebietsblöcke", () => {
  assert.deepEqual(stepsBetween([T(1), T(2), T(3)], T(2), T(3)), [1]);
  const blocks = areaBlocks(
    { timestamps: [T(0), T(1), T(2), T(3)], series: [{ tp: [1, 1, 4, 0], "10fg": [1, 2, 3, 4] }, { tp: [0, 0, 0, 0], "10fg": [1, 1, 1, 1] }] },
    cfg.datasets.forecast, { now: new Date(T(0)), hours: 4, blockHours: 2 }
  );
  assert.equal(blocks.length, 2);
  assert.deepEqual([blocks[0].precipMean, blocks[0].precipMax, blocks[1].precipMax, blocks[1].gustMax], [1, 2, 4, 14]);
  assert.deepEqual(statsOver([{ a: 1 }, { a: 5 }, {}], "a", [0, 1, 2]), { mean: 3, max: 5, maxIndex: 1, n: 2 });
});

test("Fälligkeit: nach Fehler früher erneut, sonst nach Intervall", () => {
  const now = Date.now();
  assert.equal(isDue({ updatedAt: new Date(now - 20 * 60e3).toISOString() }, 30, now), false);
  assert.equal(isDue({ updatedAt: new Date(now - 31 * 60e3).toISOString() }, 30, now), true);
  assert.equal(isDue({ error: "x", attemptAt: new Date(now - 11 * 60e3).toISOString() }, 180, now), true);
  assert.equal(isDue({ error: "x", attemptAt: new Date(now - 5 * 60e3).toISOString() }, 180, now), false);
});

test("Zusammenfassung: Warnungen gruppiert, Hinweise und Text für die KI", () => {
  const grid = makeGrid([14.0, 46.7, 14.1, 46.8], 5);
  const n = grid.points.length;
  const future = new Date(Date.now() + 3600e3).toISOString();
  const later = new Date(Date.now() + 7200e3).toISOString();
  const warn = { id: "1", type: 2, typeName: "Regen", level: 2, levelName: "orange", start: future, end: later, text: "Starkregen" };
  const state = {
    grid,
    waters: [{ name: "Tiebel", key: "t", areaKm2: 50, indices: [0, 1] }],
    warnings: { updatedAt: new Date().toISOString(), byGemeinde: {
      a: { id: "a", name: "Himmelberg", lat: 46.75, lon: 14.03, warnings: [warn] },
      b: { id: "b", name: "Gnesau", lat: 46.77, lon: 14.07, warnings: [warn] },
    } },
    measured: { updatedAt: new Date().toISOString(), values: Array.from({ length: n }, () => ({ precip24h: 50, temp: 2 })) },
    nowcast: { updatedAt: new Date().toISOString(), values: [] },
    forecast: { updatedAt: new Date().toISOString(), values: Array.from({ length: n }, (_, i) => ({ precip48h: i, gust48h: 90 })), blocks: [] },
  };
  const s = buildSummary(state, cfg);
  assert.equal(s.warnings.length, 1);
  assert.deepEqual(s.warnings[0].gemeinden.sort(), ["Gnesau", "Himmelberg"]);
  assert.equal(s.waters[0].precip24h, 50);
  assert.ok(s.hints.some((h) => h.includes("Starker Niederschlag")));
  assert.ok(s.hints.some((h) => h.includes("Sturmböen")));
  assert.ok(s.text.includes("WETTERLAGE"));
  assert.ok(s.text.includes("KEINE Pegel"));
  assert.equal(collectWarnings({ x: { name: "X", warnings: [{ ...warn, end: "2000-01-01T00:00:00Z" }] } }).length, 0);
});

test("Dienst: Abruf mit simulierter API, Ablage für die KI", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "weather-"));
  await fs.mkdir(path.join(dir, "conf"), { recursive: true });
  let custom = {
    area: { bbox: [14.0, 46.7, 14.1, 46.75], gridSpacingKm: 5, warningSampleKm: 5 },
    warnings: { baseUrl: "https://warn.test/api" },
    datasets: { baseUrl: "https://data.test/v1" },
  };
  const calls = [];
  const realFetch = globalThis.fetch;
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  const fail = { ost: false, data: false, meta: false, oldRun: false };
  globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(url);
    calls.push(`${opts.method || "GET"} ${u.host}${u.pathname}`);
    if (fail.data && u.host === "data.test") return new Response("boom", { status: 500 });
    if (fail.meta && u.pathname.endsWith("/metadata")) { const e = new Error("t"); e.name = "TimeoutError"; throw e; }
    if (fail.ost && u.pathname.endsWith("/getWarningsForCoords") && Number(u.searchParams.get("lon")) >= 14.05) {
      throw new TypeError("fetch failed");
    }
    if (u.pathname.endsWith("/getWarnstatus")) return new Response(null, { status: 200, headers: { "last-modified": "x" } });
    if (u.pathname.endsWith("/getWarningsForCoords")) {
      const lon = Number(u.searchParams.get("lon"));
      const id = lon < 14.05 ? "20401" : "20402";
      return json({ properties: { location: { properties: { gemeindenr: id, name: id === "20401" ? "West" : "Ost" } },
        warnings: [{ properties: { warnid: 5, warntypid: 1, warnstufeid: 1, rawinfo: { start: String(Math.floor(Date.now() / 1000)), end: String(Math.floor(Date.now() / 1000) + 3600) } } }] } });
    }
    if (u.pathname.endsWith("/getGewitterAuto")) return json({ features: [] });
    if (u.pathname.endsWith("/metadata")) {
      const names = u.pathname.includes("inca") ? ["RR", "T2M", "UU", "VV"] : u.pathname.includes("nowcast") ? ["rr", "t2m", "fx", "pt"] : ["tp", "sf", "2t", "10fg", "snowlmt", "cape"];
      const lastRun = fail.oldRun && u.pathname.includes("nowcast") ? { last_forecast_reftime: new Date(Date.now() - 5 * 3600e3).toISOString() } : {};
      return json({ parameters: names.map((name) => ({ name })), end_time: new Date().toISOString(), ...lastRun });
    }
    const pts = u.searchParams.getAll("lat_lon");
    const names = u.searchParams.getAll("parameters");
    const steps = [0, 1, 2].map((h) => new Date(Date.now() + (u.pathname.includes("historical") ? -h : h + 0.1) * 3600e3).toISOString());
    return json({
      reference_time: new Date().toISOString(), timestamps: steps,
      features: pts.map((p) => ({ geometry: { coordinates: p.split(",").reverse().map(Number) },
        properties: { parameters: Object.fromEntries(names.map((n) => [n, { data: [1, 2, 3] }])) } })),
    });
  };
  t.after(async () => { globalThis.fetch = realFetch; await fs.rm(dir, { recursive: true, force: true }); });

  const svc = await import("../services/weather/weatherService.js");
  await svc.startWeather({ dataDir: dir, readOperationalBoard:async()=>({columns:{}}), configStore:{async get(){return {defaults,custom};}} });
  const status = await svc.refreshWeatherNow();

  assert.equal(status.sources.measured.error, null);
  assert.equal(status.sources.forecast.error, null);
  assert.equal(status.area.gemeinden, 2);
  const beforeEtbRead = calls.length;
  const regional = await svc.readWeatherEtbObservations();
  assert.equal(regional.warnings.groups.length, 2);
  assert.ok(regional.metrics.some(row=>row.source==="measured"));
  assert.equal(calls.length,beforeEtbRead);
  assert.ok(calls.some((c) => c.startsWith("GET data.test/v1/timeseries/historical/inca-v1-1h-1km")));
  assert.ok(calls.every((c) => !c.includes("geosphere.at") && !c.includes("zamg")), "nur konfigurierte URLs");

  const grid = (await svc.getWeatherGrid());
  assert.equal(grid.values.precip24h[0], 6);
  const fc = (await svc.getWarningsGeoJSON());
  assert.equal(fc.features.length, 2);
  assert.equal(fc.features[0].properties.maxLevel, 1);

  // Wetter-Hinweis im Stab: gleiche Warnung über 2 Gemeinden = 1 Eintrag; minLevel filtert
  const al = (await svc.getWeatherAlerts());
  assert.equal(al.enabled, true);
  assert.equal(al.warnings.length, 1);
  assert.equal(al.warnings[0].key, "5");
  assert.deepEqual(al.warnings[0].gemeinden.sort(), ["Ost", "West"]);

  const ai = JSON.parse(await fs.readFile(path.join(dir, "weather", "weather_ai.json"), "utf8"));
  assert.ok(ai.text.includes("Sturm"));
  assert.equal(ai.ai.enabled, true);
  assert.ok(await fs.stat(path.join(dir, "weather", "weather_cache.json")));

  // Teilausfall der Warn-API: Gemeinde ohne Antwort behält ihre Warnung
  fail.ost = true;
  const st2 = await svc.refreshWeatherNow();
  const fc2 = (await svc.getWarningsGeoJSON());
  assert.equal(fc2.features.length, 2);
  assert.ok(fc2.features.every((f) => f.properties.maxLevel === 1));
  assert.match(st2.sources.warnings.error, /fehlgeschlagen/);
  fail.ost = false;

  // Datensätze nicht erreichbar: Fehler landet in der KI-Datei, alte Werte bleiben
  fail.data = true;
  await svc.refreshWeatherNow();
  const ai2 = JSON.parse(await fs.readFile(path.join(dir, "weather", "weather_ai.json"), "utf8"));
  assert.match(ai2.text, /letzter Abruf fehlgeschlagen/);
  assert.match(ai2.sources.measured.error, /HTTP 500/);
  assert.equal((await svc.getWeatherGrid()).values.precip24h[0], 6);
  fail.data = false;

  // Metadaten nicht erreichbar (z. B. Nowcast langsam): Daten werden trotzdem abgerufen
  svc.clearWeatherMetaCache();
  fail.meta = true;
  const stM = await svc.refreshWeatherNow();
  assert.equal(stM.sources.nowcast.error, null);
  assert.equal(stM.sources.measured.error, null);
  // fallen zusätzlich die Daten aus, nennt der Fehler auch die Metadaten
  svc.clearWeatherMetaCache();
  fail.data = true;
  const stD = await svc.refreshWeatherNow();
  assert.match(stD.sources.nowcast.error, /HTTP 500|Zeitüberschreitung/);
  // Nowcast-Ausfall beim Anbieter (alter Modelllauf): keine Datenabfrage, klare Meldung, Ersatz aus der Prognose
  fail.data = false;
  fail.meta = false;
  svc.clearWeatherMetaCache();
  await svc.refreshWeatherNow();                     // Prognose mit Kurzverlauf laden
  svc.clearWeatherMetaCache();                       // Nowcast-Metadaten neu holen (jetzt mit altem Lauf)
  fail.oldRun = true;
  const beforeRun = calls.length;
  const stO = await svc.refreshWeatherNow();
  assert.match(stO.sources.nowcast.error, /keinen neuen Modelllauf \(Ausfall beim Anbieter\) – nächste 3 h aus der Prognose/);
  assert.ok(!calls.slice(beforeRun).some((c) => c.includes("nowcast") && !c.endsWith("/metadata")), "keine Nowcast-Datenabfrage");
  const gO = (await svc.getWeatherGrid());
  assert.match(gO.meta.precip3h.label, /Ersatz: Prognose/);
  assert.match(gO.meta.precip3h.fallback, /Nowcast ausgefallen/);
  assert.equal(gO.values.precip3h[0], 6);           // Prognose-Schritte in den nächsten 3 h: 1 + 2 + 3
  const aiO = JSON.parse(await fs.readFile(path.join(dir, "weather", "weather_ai.json"), "utf8"));
  assert.equal(aiO.nowcastFallback, true);
  assert.match(aiO.text, /Niederschlag nächste 3 h \(ERSATZ aus Prognose NWP/);
  fail.oldRun = false;
  const stBack = await svc.refreshWeatherNow();     // Nowcast wieder da (ohne Cache-Leeren erkannt) -> kein Ersatz mehr
  assert.equal(stBack.sources.nowcast.error, null);
  assert.equal((await svc.getWeatherGrid()).meta.precip3h.fallback, undefined);

  // gemessen: bei fehlenden Metadaten endet das Fenster „jetzt“ (kein abgelaufenes end_time weiterverwenden)
  fail.data = false;
  svc.clearWeatherMetaCache();
  const before = calls.length;
  await svc.refreshWeatherNow();
  const incaCall = calls.slice(before).find((c) => c.includes("inca-v1-1h-1km") && !c.endsWith("/metadata"));
  assert.ok(incaCall, "INCA wird trotz fehlender Metadaten abgefragt");
  fail.meta = false; fail.data = false;

  // Abschalten: Karte und KI bekommen nichts Altes mehr
  custom={ enabled: false, area: { bbox: [14.0, 46.7, 14.1, 46.75], gridSpacingKm: 5 } };
  const st3 = await svc.refreshWeatherNow();
  svc.stopWeather();
  assert.equal(st3.enabled, false);
  assert.equal((await svc.getWarningsGeoJSON()).features.length, 0);
  assert.equal((await svc.getWeatherGrid()).values.precip24h[0], null);
  const ai3 = JSON.parse(await fs.readFile(path.join(dir, "weather", "weather_ai.json"), "utf8"));
  assert.equal(ai3.ai.enabled, false);
  assert.equal(ai3.disabled, true);
});

test("Gemeindeauswahl: „Sankt Urban“ (Gemeindeliste) passt zu „St. Urban“ (GeoSphere-Warnung)", async () => {
  const { gemeindeNameKey, matchesGemeindenFilter } = await import("../services/weather/weatherAreas.js");
  assert.equal(gemeindeNameKey("Sankt Urban"), gemeindeNameKey("St. Urban"));
  assert.equal(gemeindeNameKey("St.Veit an der Glan"), gemeindeNameKey("Sankt Veit an der Glan"));
  assert.equal(gemeindeNameKey("Steindorf am Ossiacher See"), "steindorf am ossiacher see", "„St“ am Wortanfang bleibt");
  const filter = ["Feldkirchen in Kärnten", "Sankt Urban"];
  assert.equal(matchesGemeindenFilter(filter, "St. Urban"), true);
  assert.equal(matchesGemeindenFilter(filter, null, "Sankt Urban"), true, "Name des Abfragepunkts genügt");
  assert.equal(matchesGemeindenFilter(filter, "Moosburg", "Moosburg"), false);
  assert.equal(matchesGemeindenFilter([], "Irgendwo"), true, "leere Auswahl = alle");
});

test("Raster auf Gemeinden zuschneiden: nur gewählte Zellen, neu durchnummeriert", async () => {
  const { makeGrid, subsetGrid } = await import("../services/weather/weatherGrid.js");
  const grid = makeGrid([13.9, 46.7, 14.1, 46.8], 2);
  const sub = subsetGrid(grid, [0, 3, 5]);
  assert.equal(sub.points.length, 3);
  assert.deepEqual(sub.points.map((p) => p.id), [0, 1, 2]);
  assert.deepEqual(sub.points.map((p) => [p.lat, p.lon]), [0, 3, 5].map((i) => [grid.points[i].lat, grid.points[i].lon]));
  assert.equal(sub.dLat, grid.dLat);
  assert.equal(subsetGrid(grid, null), grid, "ohne PostGIS bleibt das Rechteck");
});

test("Rasterwechsel wird erkannt (Werte sind je Index abgelegt)", async () => {
  const { makeGrid, subsetGrid, sameGridPoints } = await import("../services/weather/weatherGrid.js");
  const grid = makeGrid([13.9, 46.7, 14.1, 46.8], 2);
  assert.equal(sameGridPoints(grid, makeGrid([13.9, 46.7, 14.1, 46.8], 2)), true);
  assert.equal(sameGridPoints(grid, subsetGrid(grid, [0, 1, 2])), false, "Rechteck → zugeschnitten");
  assert.equal(sameGridPoints(subsetGrid(grid, [0, 1, 2]), subsetGrid(grid, [0, 1, 3])), false, "gleiche Anzahl, andere Punkte");
  assert.equal(sameGridPoints(null, grid), false);
});

// Mit echter PostGIS-Datenbank (nur wenn WEATHER_TEST_PG gesetzt ist, z. B. postgres://postgres@localhost:55432/postgres)
test("Raster-Zuschnitt in PostGIS: Zellen über den gewählten Gemeinden + Rand", { skip: !process.env.WEATHER_TEST_PG && "WEATHER_TEST_PG nicht gesetzt" }, async () => {
  const pg = (await import("pg")).default;
  const pool = new pg.Pool({ connectionString: process.env.WEATHER_TEST_PG });
  try {
    await pool.query(`CREATE EXTENSION IF NOT EXISTS postgis; CREATE SCHEMA IF NOT EXISTS einfo;
      DROP TABLE IF EXISTS einfo.municipalities; CREATE TABLE einfo.municipalities(name text, geom geometry(MultiPolygon,4326));
      INSERT INTO einfo.municipalities VALUES
        ('Sankt Urban', ST_Multi(ST_MakeEnvelope(14.00,46.70,14.05,46.75,4326))),
        ('Moosburg', ST_Multi(ST_MakeEnvelope(14.10,46.60,14.20,46.70,4326)));`);
    const { gridIndicesInMunicipalities } = await import("../services/weather/weatherAreas.js");
    const { makeGrid } = await import("../services/weather/weatherGrid.js");
    const grid = makeGrid([13.95, 46.65, 14.25, 46.80], 2);
    const inside = (i, m = 0) => {
      const p = grid.points[i], dx = m / (111.32 * Math.cos((46.725 * Math.PI) / 180)), dy = m / 111.32;
      return p.lon + grid.dLon / 2 >= 14.0 - dx && p.lon - grid.dLon / 2 <= 14.05 + dx && p.lat + grid.dLat / 2 >= 46.70 - dy && p.lat - grid.dLat / 2 <= 46.75 + dy;
    };
    const keep0 = await gridIndicesInMunicipalities(grid, ["Sankt Urban"], 0, { pool });
    assert.ok(keep0.length > 0 && keep0.length < grid.points.length / 3, `${keep0.length} von ${grid.points.length}`);
    for (const i of keep0) assert.ok(inside(i, 0.01), `Zelle ${i} berührt St. Urban`);
    for (let i = 0; i < grid.points.length; i++) if (inside(i, -0.01)) assert.ok(keep0.includes(i), `Zelle ${i} fehlt`);
    const keep3 = await gridIndicesInMunicipalities(grid, ["Sankt Urban"], 3, { pool });
    assert.ok(keep3.length > keep0.length, "Rand vergrößert das Gebiet");
    assert.equal(await gridIndicesInMunicipalities(grid, [], 0, { pool }), null);
  } finally {
    await pool.end();
  }
});
