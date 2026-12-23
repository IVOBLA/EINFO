// Pegel: Konfiguration mit umschaltbaren Quellen (Land Kärnten / GeoJSON, WFS eHYD), Einstufung nach
// Kennwerten, Verlauf aus der Quelle, Trend, Zusammenfassung, Dienst inkl. Umschalten im Admin.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { normalizePegelConfig } from "../services/pegel/pegelConfig.js";
import { resolveFields, toLonLat, toIso, toNumber, classify, classifyByThresholds, getPath } from "../services/pegel/pegelClient.js";
import { featuresOf, normalizeGeojson, seriesOf } from "../services/pegel/sources/geojson.js";
import { wfsUrl, normalizeWfs, exceptionText, parseGml, wfsVariants, fetchWfs, resetWfsVariant } from "../services/pegel/sources/wfs.js";
import { loadSource } from "../services/pegel/sources/index.js";
import { addHistory, trendOf, flowTrendOf, fmtFlow, buildPegelSummary, pegelBbox, nextThreshold } from "../services/pegel/pegelService.js";

const defaults = JSON.parse(await fs.readFile(new URL("../db/seeds/pegel.defaults.json", import.meta.url), "utf8"));
const KTN = await fs.readFile(new URL("./fixtures/pegel_ktn_abfluss.json", import.meta.url), "utf8");
const cfg = normalizePegelConfig({}, defaults);
const wfs = cfg.sources["ehyd-wfs"];
const ktn = cfg.sources["ktn-abfluss"];

test("Konfiguration: Standard Kärnten, Umschalten, alte wfs-Einträge, ungültige Werte", () => {
  assert.deepEqual(cfg.source, ["ktn-abfluss", "ktn-see"]);
  assert.match(cfg.attribution, /Land Kärnten/);
  assert.equal(ktn.thresholds.basis, "flow");
  assert.equal(cfg.sources["ktn-see"].thresholds.prefix, "HW");
  assert.match(wfsUrl(wfs), /^https:\/\/gis\.lfrz\.gv\.at\/wmsgw\/\?key=.*TYPENAMES=inspire%3Apegelaktuell/);

  const one = normalizePegelConfig({ source: "ehyd-wfs" }, defaults);
  assert.deepEqual(one.source, ["ehyd-wfs"]);
  assert.match(one.attribution, /ehyd\.gv\.at/);

  // ältere pegel.json (wfs/fields oben) -> Quelle ehyd-wfs
  const legacy = normalizePegelConfig({ wfs: { url: "https://wfs.test/", params: { SRSNAME: "" }, refreshMinutes: 1 }, fields: { level: " W " } }, defaults);
  assert.equal(legacy.sources["ehyd-wfs"].url, "https://wfs.test/");
  assert.equal(legacy.sources["ehyd-wfs"].params.SRSNAME, undefined);  // leer = Parameter weglassen
  assert.equal(legacy.sources["ehyd-wfs"].fields.level, "W");
  assert.equal(legacy.refreshMinutes, 5);

  const bad = normalizePegelConfig({ source: ["gibtsnicht", "ktn-see"], sources: { x: { type: "csv", url: "https://a" }, y: { url: "ftp://z" } } }, defaults);
  assert.deepEqual(bad.source, ["ktn-see"]);
  assert.deepEqual(bad.sourceErrors, ['Quelle "gibtsnicht" ist nicht definiert']);
  assert.match(bad.sources.x.error, /unbekannter Typ "csv"/);
  assert.match(bad.sources.y.error, /keine gültige Adresse/);

  // eigene Quelle (anderes Bundesland) nur per Konfiguration
  const own = normalizePegelConfig({ source: "stmk", sources: { stmk: { type: "geojson", url: "https://x.test/p.json", fields: { level: "W_cm", flow: "Q" }, levelFactor: 100 } } }, defaults);
  assert.equal(own.sources.stmk.error, null);
  assert.equal(own.sources.stmk.levelFactor, 100);
});

test("Hilfsfunktionen: Pfade, Felderkennung, Zahlen, Zeit, Koordinaten", () => {
  assert.equal(getPath({ kennwerte: { HQ30: 5 } }, "kennwerte.hq30"), 5);
  assert.equal(getPath({ a: 1 }, "a.b"), undefined);
  const feats = [{ properties: { HZBNR: "212464", Messstelle: "Himmelberg", Gewaesser: "Tiebel", Zeitpunkt: "02.12.2026 09:30", Wasserstand: "123,5", Abfluss: "4.2", Klasse: "HQ1" } }];
  assert.deepEqual(resolveFields(wfs.fields, feats), { id: "HZBNR", name: "Messstelle", water: "Gewaesser", time: "Zeitpunkt", level: "Wasserstand", flow: "Abfluss", class: "Klasse" });
  assert.equal(toNumber("123,5 cm"), 123.5);
  assert.equal(toNumber(""), null);
  assert.equal(toIso("02.12.2026 09:30"), "2026-12-02T08:30:00.000Z");
  assert.equal(toIso("2026-12-02T13:15:00+01:00"), "2026-12-02T12:15:00.000Z");
  assert.deepEqual(toLonLat([46.75, 14.05]), [14.05, 46.75]);
  const ll = toLonLat([455000, 316000]); // EPSG:31287
  assert.ok(ll[0] > 13.9 && ll[0] < 14.3 && ll[1] > 46.6 && ll[1] < 46.9, String(ll));
  const gk = toLonLat([422504, 178794], "EPSG:31258"); // Kärnten GK M31: Oberdrauburg
  assert.ok(Math.abs(gk[0] - 12.9728) < 0.01 && Math.abs(gk[1] - 46.7478) < 0.01, String(gk));
});

test("Einstufung: Text-Klasse (WFS) und Kennwerte (Kärnten HQ / Seen HW)", () => {
  const cl = cfg.classes;
  assert.equal(classify(cl, "HQ30 - HQ100").level, 3);
  assert.equal(classify(cl, "< HQ1").level, 0);
  assert.equal(classify(cl, "Hoch").level, 1);
  const th = { 1: 6.2, 5: 12, 10: 17, 30: 33, 100: 65 };
  assert.deepEqual(classifyByThresholds(cl, 0.93, th), { level: 0, label: "unter HQ1", color: cl.colors[0] });
  assert.equal(classifyByThresholds(cl, 7, th).label, "HQ1–HQ5");
  assert.equal(classifyByThresholds(cl, 14, th).label, "HQ5–HQ10");
  assert.equal(classifyByThresholds(cl, 14, th).level, 2);
  assert.equal(classifyByThresholds(cl, 40, th).level, 3);
  assert.deepEqual(classifyByThresholds(cl, 70, th), { level: 4, label: "über HQ100", color: cl.colors[4] });
  assert.equal(classifyByThresholds(cl, 300, { 1: 250 }, "HW").label, "über HW1");
  assert.equal(classifyByThresholds(cl, null, th), null);
  assert.equal(classifyByThresholds(cl, 5, {}), null);
});

test("Quelle Kärnten (GeoJSON): Stationen, Kennwerte, mitgelieferter Verlauf", () => {
  const list = featuresOf(JSON.parse(KTN), ktn.fields);
  const g = normalizeGeojson(ktn, list, cfg.classes);
  assert.equal(g.length, 3);
  const fk = g.find((x) => x.name === "Feldkirchen");
  assert.equal(fk.stationId, "2002485");
  assert.equal(fk.water, "Tiebel");
  assert.equal(fk.kind, "Fluss");
  assert.deepEqual([fk.lon, fk.lat], [14.094, 46.72166]);
  assert.equal(fk.flow, 0.93);
  assert.equal(fk.cls.basis, "flow");
  assert.equal(fk.cls.label, "unter HQ1");
  assert.deepEqual(fk.thresholds.values, { 1: 6.2, 5: 12, 10: 17, 30: 33, 100: 65 });
  assert.deepEqual(fk.mean, { label: "MQ", value: 1.45 });
  assert.match(fk.note, /ungeprüfte Rohdaten/);
  assert.equal(fk.series.length, 6);
  assert.ok(fk.series.every((x) => x[1] !== null && x[2] !== null), "Wasserstand und Abfluss zum gleichen Zeitpunkt zusammengeführt");
  assert.deepEqual(nextThreshold(fk), { label: "HQ1", value: 6.2, unit: "m³/s" });

  // Filter und JSON-Liste mit lat/lon (z. B. station/<id>.json)
  const filtered = normalizeGeojson({ ...ktn, filter: { gewaesser: "Drau" } }, list, cfg.classes);
  assert.deepEqual(filtered.map((x) => x.name), ["Oberdrauburg-Ort"]);
  // Pfade auch beim WFS (z. B. verschachtelte Kennung)
  const nested = normalizeWfs({ ...wfs, fields: { id: "st.meta.id", level: "w" } }, { features: [{ geometry: { coordinates: [14, 46.7] }, properties: { st: { meta: { id: 7 } }, w: 5 } }] }, cfg.classes);
  assert.deepEqual(nested.map((x) => [x.stationId, x.level]), [["7", 5]]);
  const single = featuresOf({ id: 1, name: "X", lat: 46.7, lon: 14.1, letzter_wert_w: 12 }, {});
  assert.deepEqual(single[0].coords, [14.1, 46.7]);
  // Wasserstand in m -> cm
  assert.deepEqual(seriesOf({ w: [{ t: "2026-12-02T08:00:00Z", v: 1.23 }] }, { level: "w", time: "t", value: "v" }, 100), [["2026-12-02T08:00:00.000Z", 123, null]]);
});

test("Quelle GeoJSON: Filter ohne Treffer = gültiges leeres Ergebnis, unlesbare Stationen = Fehler", async (t) => {
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async () => new Response(KTN, { status: 200 });
  const ctx = { http: cfg.http, classes: cfg.classes };
  const none = await loadSource("ktn-abfluss", { ...ktn, filter: { gewaesser: "Mur" } }, ctx);
  assert.deepEqual([none.gauges.length, none.total], [0, 3]);
  await assert.rejects(loadSource("ktn-abfluss", { ...ktn, fields: { ...ktn.fields, id: "gibtsnicht" } }, ctx), /keine Station lesbar/);
});

test("Quelle Kärnten Seen: Einstufung nach Wasserstand (HW)", () => {
  const see = cfg.sources["ktn-see"];
  const fc = { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Point", coordinates: [14.03, 46.68] }, properties: {
    typ: "Seestation", id: 2003, name: "Steindorf", gewaesser: "Ossiacher See", letzter_wert_w: 158, letzter_wert_w_date: "2026-12-02T13:15:00+01:00",
    kennwerte: { mw: 120, hw1: 150, hw5: 170, hw10: 180, hw30: 195, hw100: 210 },
    werte: { wasserstand: [{ date: "2026-12-02T12:15:00+01:00", value: 150 }, { date: "2026-12-02T13:15:00+01:00", value: 158 }] },
  } }] };
  const [g] = normalizeGeojson(see, featuresOf(fc, see.fields), cfg.classes);
  assert.equal(g.kind, "See");
  assert.equal(g.flow, null);
  assert.equal(g.cls.basis, "level");
  assert.equal(g.cls.label, "HW1–HW5");
  assert.deepEqual(g.mean, { label: "MW", value: 120 });
  assert.deepEqual(nextThreshold(g), { label: "HW5", value: 170, unit: "cm" });
  assert.deepEqual(trendOf(g.series, { windowMinutes: 60, steadyCm: 2 }), { deltaCm: 8, minutes: 60, direction: "steigend" });
});

test("Verlauf und Trend", () => {
  const t = (m) => new Date(Date.UTC(2026, 11, 2, 8, 0) + m * 60e3).toISOString();
  let h = {};
  for (const [m, w] of [[0, 100], [15, 102], [30, 105], [45, 110], [60, 115]]) {
    h = addHistory(h, [{ id: "1", time: t(m), level: w, flow: null }], { historyHours: 24, now: Date.parse(t(60)) });
  }
  h = addHistory(h, [{ id: "1", time: t(60), level: 115, flow: null }], { historyHours: 24, now: Date.parse(t(60)) }); // doppelt
  assert.equal(h["1"].length, 5);
  assert.deepEqual(trendOf(h["1"], { windowMinutes: 60, steadyCm: 2 }), { deltaCm: 15, minutes: 60, direction: "steigend" });
  assert.equal(trendOf(h["1"].slice(-2), { windowMinutes: 15, steadyCm: 10 }).direction, "gleichbleibend");
  assert.equal(trendOf(h["1"].slice(0, 1), { windowMinutes: 60, steadyCm: 2 }), null);
  const old = addHistory(h, [{ id: "1", time: t(24 * 60 + 20), level: 1, flow: null }], { historyHours: 24, now: Date.parse(t(24 * 60 + 20)) });
  assert.equal(old["1"][0][0], t(30));
  // komprimierter Verlauf (Kärnten: nur Änderungen + Anfang/Ende gleichbleibender Strecken), Muster Gnesau
  const ktnSteps = [[t(-500), 112], [t(-10), 112], [t(0), 113], [t(45), 112], [t(60), 112]].map(([a, b]) => [a, b, null]);
  assert.deepEqual(trendOf(ktnSteps, { windowMinutes: 60, steadyCm: 2 }), { deltaCm: -1, minutes: 60, direction: "gleichbleibend" });
  const gnesau = [[t(-30), 28], [t(0), 28], [t(15), 25], [t(30), 20], [t(45), 19], [t(60), 21]].map(([a, b]) => [a, b, null]);
  assert.deepEqual(trendOf(gnesau, { windowMinutes: 60, steadyCm: 2 }), { deltaCm: -7, minutes: 60, direction: "fallend" });
  // Abfluss-Trend: relativ (%), ohne Rundung auf 0,1 (kleine Bäche)
  const q = [[t(-30), 50, 0.8], [t(0), 50, 0.8], [t(30), 52, 0.9], [t(60), 55, 1.2]];
  assert.deepEqual(flowTrendOf(q, { windowMinutes: 60, steadyFlowPct: 5 }), { deltaFlow: 0.4, deltaPct: 50, minutes: 60, direction: "steigend" });
  assert.equal(flowTrendOf(q.map(([a, b, c]) => [a, b, c ? 10 + c / 100 : c]), { windowMinutes: 60, steadyFlowPct: 5 }).direction, "gleichbleibend");
  assert.equal(flowTrendOf([[t(0), 1, null], [t(60), 2, null]], { windowMinutes: 60 }), null, "ohne Abfluss kein Trend");
  assert.deepEqual([fmtFlow(0.934), fmtFlow(6.24), fmtFlow(61.43), fmtFlow(null)], [0.93, 6.2, 61, null]);
  // mitgelieferter Verlauf: sofort Trend, fehlender Abfluss wird ergänzt
  const s = addHistory({ 2: [[t(0), 50, null]] }, [{ id: "2", time: t(60), level: 60, flow: 3, series: [[t(0), 50, 2], [t(30), 55, 2.5]] }], { historyHours: 24, now: Date.parse(t(60)) });
  assert.deepEqual(s["2"], [[t(0), 50, 2], [t(30), 55, 2.5], [t(60), 60, 3]]);
});

test("Zusammenfassung: Hinweise, Kennwerte, Gebietsniederschlag, Quellenhinweis", () => {
  const st = {
    updatedAt: "2026-12-02T09:00:00Z", error: null,
    gauges: [
      { id: "ktn-abfluss:1", source: "ktn-abfluss", name: "Himmelberg", water: "Tiebel", kind: "Fluss", lat: 46.75, lon: 14.03, time: "2026-12-02T08:45:00Z", level: 180, flow: 12,
        cls: { level: 2, label: "HQ5–HQ10", color: "#f57c00", basis: "flow" }, thresholds: { prefix: "HQ", basis: "flow", values: { 1: 4.5, 5: 9.5, 10: 13.5 } }, mean: { label: "MQ", value: 1.11 } },
      { id: "ktn-abfluss:2", source: "ktn-abfluss", name: "Feldkirchen", water: "Tiebel", kind: "Fluss", lat: 46.72, lon: 14.09, time: "2026-12-02T08:45:00Z", level: 90, flow: 8, cls: { level: 0, label: "unter HQ1", color: "#1e88e5" } },
      { id: "ktn-see:3", source: "ktn-see", name: "Steindorf", water: "Ossiacher See", kind: "See", lat: 46.68, lon: 14.03, time: "2026-12-02T08:45:00Z", level: 140, flow: null, cls: { level: 0, label: "unter HW1", color: "#1e88e5" } },
    ],
    history: { "ktn-abfluss:2": [["2026-12-02T07:45:00Z", 70, null], ["2026-12-02T08:45:00Z", 90, null]] },
    catchments: { "ktn-abfluss:1": { catchmentKm2: 40, indices: [0, 1] } },
  };
  const grid = { spacingKm: 2, values: { precip24h: [30, 40], precip3h: [1, 3], precip48h: [50, 70] } };
  const s = buildPegelSummary(st, cfg, grid, new Date("2026-12-02T09:00:00Z"));
  assert.equal(s.gauges[0].name, "Himmelberg");
  assert.deepEqual(s.gauges[0].precip, { precip24h: 35, precip3h: 2, precip48h: 60, coverage: 0.2 });
  assert.ok(s.hints.some((h) => /Himmelberg \(Tiebel\): Wasserführung HQ5–HQ10/.test(h)));
  assert.ok(s.hints.some((h) => /Feldkirchen \(Tiebel\): steigt um 20 cm in 60 min/.test(h)));
  assert.match(s.text, /^PEGEL \(CC-BY-4\.0: Land Kärnten/);
  assert.match(s.text, /- Himmelberg \(Tiebel\): Abfluss 12 m³\/s \(MQ 1\.11 m³\/s\), Trend –; Wasserstand 180 cm, Trend –; HQ5–HQ10, HQ10 bei 13\.5 m³\/s; .*; 40 km²; 35 mm \/ 2 mm \/ 60 mm/);
  assert.match(s.text, /- Steindorf \(Ossiacher See, See\): Wasserstand 140 cm, Trend –; unter HW1;/);
  assert.equal(s.gauges.find((g) => g.name === "Himmelberg").display, "flow", "Karte: Abfluss");
  assert.equal(s.gauges.find((g) => g.name === "Steindorf").display, "level", "See ohne Abfluss: Wasserstand");
  assert.equal(buildPegelSummary(st, { ...cfg, display: { value: "level" } }, grid).gauges[0].display, "level");
  // Hinweis bei starkem Abfluss-Anstieg (≥ risingFlowPct), vor dem cm-Hinweis
  const rising = buildPegelSummary({ ...st, history: { "ktn-abfluss:2": [["2026-12-02T07:45:00Z", 90, 4], ["2026-12-02T08:45:00Z", 90, 8]] } }, cfg, null, new Date("2026-12-02T09:00:00Z"));
  assert.ok(rising.hints.some((h) => h === "Pegel Feldkirchen (Tiebel): Abfluss steigt um 4 m³/s (+100 %) in 60 min auf 8 m³/s"), rising.hints.join(" | "));
  // Ab HQ1 bleibt der starke Anstieg im Hinweis enthalten (Codex #885)
  const high = buildPegelSummary({ ...st, history: { "ktn-abfluss:1": [["2026-12-02T07:45:00Z", 150, 6], ["2026-12-02T08:45:00Z", 180, 12]] } }, cfg, null, new Date("2026-12-02T09:00:00Z"));
  assert.ok(high.hints.some((h) => h === "Pegel Himmelberg (Tiebel): Wasserführung HQ5–HQ10, steigend; Abfluss steigt um 6 m³/s (+100 %) in 60 min auf 12 m³/s"), high.hints.join(" | "));
  assert.match(s.text, /KEINE Abflussprognose/);
  assert.match(s.text, /Hydrographischer Dienst Kärnten \(hydrographie\.ktn\.gv\.at\)/);
  const bb = pegelBbox(cfg, [14, 46.7, 14.1, 46.8]);
  assert.ok(bb[0] < 14 && bb[3] > 46.8);
});

test("Dienst: Kärnten laden, Gebiet, Ablage für die KI, Umschalten auf WFS, Fehler je Quelle", async (t) => {
  // Freeze only Date; real timers and network mocks remain unchanged.
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-02T12:25:00Z") });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "pegel-"));
  let stored={...structuredClone(defaults),
    source: "ktn-abfluss",
    sources: {...defaults.sources,"ehyd-wfs": {...defaults.sources["ehyd-wfs"],url:"https://wfs.test/"}},
    area: { bbox: [13.8, 46.6, 14.3, 46.92], marginKm: 0 }, catchment: { enabled: false },
  };
  let unavailable=false;
  const configStore={
    async get(){if(unavailable)throw Object.assign(Error("db offline"),{status:503});return structuredClone(stored);},
    async update(transform,actor){assert.equal(actor,42);stored=transform(structuredClone(stored));return structuredClone(stored);}
  };
  // The old file is deliberately contradictory; it may never be read.
  await fs.mkdir(path.join(dir,"conf"),{recursive:true});
  await fs.writeFile(path.join(dir,"conf","pegel.json"),JSON.stringify({enabled:false}));
  const real = globalThis.fetch;
  let ktnMode = "ok";
  const calls = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    calls.push(u);
    if (u.startsWith("https://info.ktn.gv.at/")) {
      if (ktnMode === "down") throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
      return new Response(KTN, { status: 200, headers: { "content-type": "application/json" } });
    }
    const props = { hzbnr: "1", messstelle: "Himmelberg", gewaesser: "Tiebel", wasserstand: 150, zeitpunkt: "2026-12-02T08:30:00Z" };
    return new Response(JSON.stringify({ type: "FeatureCollection", features: [
      { type: "Feature", geometry: { type: "Point", coordinates: [14.03, 46.75] }, properties: props },
    ] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const {initWeatherConfig}=await import("../services/weather/weatherConfig.js");
  const weatherDefaults=JSON.parse(await fs.readFile(new URL("../db/seeds/weather.defaults.json",import.meta.url),"utf8"));
  initWeatherConfig({configStore:{async get(){return {defaults:weatherDefaults,custom:{}};}}});
  const svc = await import("../services/pegel/pegelService.js");
  t.after(async () => { svc.stopPegel(); globalThis.fetch = real; await fs.rm(dir, { recursive: true, force: true }); });
  await svc.startPegel({ dataDir: dir, configStore });
  // Fresh database seed contains installer-only comment fields.
  assert.ok(stored._info);
  const fresh=await svc.getPegelSettingsAdmin();
  assert.ok(!Object.hasOwn(fresh.settings,"_info"));
  await svc.setPegelSettingsAdmin(fresh.settings,42);
  assert.ok(!Object.hasOwn(stored,"_info"));
  // Advanced admin editor updates individual sections and can remove custom sources.
  await svc.setPegelSettingsAdmin({ai:{enabled:true,includeInSituation:false,includeInSimulation:true}},42,["ai"]);
  assert.equal((await svc.getPegelSettingsAdmin()).settings.ai.includeInSituation,false);
  const currentSources=(await svc.getPegelSettingsAdmin()).settings.sources;
  await svc.setPegelSettingsAdmin({sources:{...currentSources,custom:{...currentSources["ktn-abfluss"],label:"Eigene Quelle"}}},42,["sources"]);
  assert.ok((await svc.getPegelSettingsAdmin()).settings.sources.custom);
  await svc.setPegelSettingsAdmin({sources:currentSources},42,["sources"]);
  assert.equal((await svc.getPegelSettingsAdmin()).settings.sources.custom,undefined);
  await svc.setPegelSettingsAdmin({ai:fresh.settings.ai},42,["ai"]);


  const st = await svc.refreshPegelNow();
  assert.equal(st.error, null);
  assert.deepEqual(st.source, ["ktn-abfluss"]);
  assert.equal(st.gauges, 2, "Oberdrauburg liegt außerhalb des Gebiets");
  assert.equal(st.sources["ktn-abfluss"].total, 3);
  const ai = JSON.parse(await fs.readFile(path.join(dir, "pegel", "pegel_ai.json"), "utf8"));
  assert.match(ai.text, /Feldkirchen \(Tiebel\): Abfluss 0\.93 m³\/s \(MQ 1\.45 m³\/s\), (steigend|fallend|gleichbleibend) \(.* m³\/s.* in \d+ min\); Wasserstand \d+ cm, (steigend|fallend|gleichbleibend) \(/, "Trend sofort aus dem mitgelieferten Verlauf");
  assert.match(ai.text, /unter HQ1, HQ1 bei 6\.2 m³\/s/);
  const scoped=await svc.getScopedPegelSummary([14.08,46.70,14.11,46.74]);
  assert.deepEqual(scoped.gauges.map(g=>g.name),["Feldkirchen"]);
  assert.doesNotMatch(scoped.text,/Himmelberg|Oberdrauburg/);
  assert.match(scoped.text,/Feldkirchen.*Trend|Feldkirchen.*steigend|Feldkirchen.*fallend|Feldkirchen.*gleichbleibend/);
  assert.equal((await svc.getScopedPegelSummary([13.8,46.6,13.9,46.7])).gauges.length,0);
  assert.equal(await svc.getScopedPegelSummary([14,46,13,47]),null);
  const gj = (await svc.getPegelGeoJSON());
  assert.equal(gj.features.length, 2);
  assert.equal(gj.features[0].properties.source, "ktn-abfluss");
  assert.equal(gj.features[0].properties.attributionUrl, "https://hydrographie.ktn.gv.at/");
  assert.ok(gj.features[0].properties.history.length >= 6);
  const regional=await svc.readPegelEtbObservations();
  assert.ok(regional.some(row=>row.source==="pegel"&&row.metric==="flow"&&row.thresholds.includes(6.2)));
  const ruleOptions=await svc.readPegelEtbRuleOptions();
  assert.equal(ruleOptions.length,2);
  for(const row of regional){
    const station=ruleOptions.find(s=>s.key===row.key);
    assert.equal(station.station,row.station);
    assert.deepEqual(station.thresholds[row.metric],row.thresholds);
  }


  // Internet weg: letzter Stand bleibt, Fehler mit Quellenname
  ktnMode = "down";
  const st2 = await svc.refreshPegelNow();
  assert.match(st2.error, /^ktn-abfluss: info\.ktn\.gv\.at nicht erreichbar \(ECONNREFUSED\)/);
  assert.equal((await svc.getScopedPegelSummary([14.08,46.70,14.11,46.74])).error,"Pegelabruf fehlgeschlagen oder Daten unvollständig");
  assert.equal((await svc.getPegelGeoJSON()).features.length, 2);
  assert.deepEqual(await svc.readPegelEtbObservations(),[]);
  assert.deepEqual(await svc.readPegelEtbRuleOptions(),[]);

  // Admin: umschalten auf eHYD-WFS, dann beide; unbekannte Quelle abgelehnt
  await assert.rejects(svc.setPegelSource({ source: "gibtsnicht" },42), /unbekannte Quelle: gibtsnicht/);
  ktnMode = "ok";
  const adm = await svc.setPegelSource({ source: "ehyd-wfs" },42);
  assert.deepEqual(adm.source, ["ehyd-wfs"]);
  assert.deepEqual((await svc.getPegelGeoJSON()).features.map((f) => f.properties.id), ["ehyd-wfs:1"]);
  assert.ok(calls.some((c) => c.startsWith("https://wfs.test/")));
  const saved = stored;
  assert.equal(saved.source, "ehyd-wfs");
  assert.ok(saved.area, "übrige eigene Werte bleiben erhalten");
  await svc.setPegelSource({ source: ["ktn-abfluss", "ehyd-wfs"] },42);
  const both = (await svc.getPegelGeoJSON()).features;
  assert.equal(both.length, 3);
  assert.equal(both.find((f) => f.properties.source === "ehyd-wfs").properties.attributionUrl, "https://ehyd.gv.at", "Link je Quelle");
  await svc.setPegelSource({ reset: true },42);
  assert.deepEqual((await svc.getPegelSourceAdmin()).source, ["ktn-abfluss", "ktn-see"]);
  const adminSettings=await svc.getPegelSettingsAdmin();
  assert.ok(!Object.keys(adminSettings.settings).some(k=>k.startsWith("_")));
  adminSettings.settings.trend.steadyCm=3;
  const roundTrip=await svc.setPegelSettingsAdmin(adminSettings.settings,42);
  assert.equal(roundTrip.settings.trend.steadyCm,3);
  assert.deepEqual(roundTrip.settings.source,["ktn-abfluss","ktn-see"]);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir,"conf","pegel.json"),"utf8")),{enabled:false});
  unavailable=true;
  await assert.rejects(svc.getPegelGeoJSON(),{status:503});
  await assert.rejects(svc.getPegelStatus(),{status:503});
  unavailable=false;
  assert.equal((await svc.getPegelStatus()).enabled,true);
});

// ---------------------------------------------------------------------------
// WFS: Fehlermeldung, GML, Ausweichvarianten
// ---------------------------------------------------------------------------
const EXC = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE ServiceExceptionReport SYSTEM "http://schemas.opengis.net/wms/1.1.1/exception_1_1_1.dtd">
<ServiceExceptionReport version="1.1.1"><ServiceException code="InvalidFormat">
msWFSGetFeature(): WFS server error. Unsupported GetFeature outputFormat (application/json). Supported: GML2, GML3
</ServiceException></ServiceExceptionReport>`;

const GML32 = `<?xml version="1.0"?><wfs:FeatureCollection xmlns:wfs="http://www.opengis.net/wfs/2.0" xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:inspire="x" numberReturned="2">
<wfs:member><inspire:pegelaktuell gml:id="p.1"><inspire:msGeometry><gml:Point gml:id="g1" srsName="urn:ogc:def:crs:EPSG::4326"><gml:pos>46.75 14.03</gml:pos></gml:Point></inspire:msGeometry>
<inspire:HZBNR>212464</inspire:HZBNR><inspire:MESSSTELLE>Himmelberg</inspire:MESSSTELLE><inspire:GEWAESSER>Tiebel</inspire:GEWAESSER>
<inspire:WERT>123,5</inspire:WERT><inspire:ZEITPUNKT>02.12.2026 09:30</inspire:ZEITPUNKT><inspire:KLASSE>HQ1 &amp; mehr</inspire:KLASSE></inspire:pegelaktuell></wfs:member>
<wfs:member><inspire:pegelaktuell gml:id="p.2"><inspire:msGeometry><gml:Point srsName="urn:ogc:def:crs:EPSG::31287"><gml:pos>316000 455000</gml:pos></gml:Point></inspire:msGeometry><inspire:HZBNR>2</inspire:HZBNR></inspire:pegelaktuell></wfs:member>
</wfs:FeatureCollection>`;

const GML2 = `<wfs:FeatureCollection xmlns:gml="http://www.opengis.net/gml"><gml:featureMember><ms:pegelaktuell><ms:msGeometry><gml:Point srsName="EPSG:4326"><gml:coordinates>14.03,46.75</gml:coordinates></gml:Point></ms:msGeometry><ms:HZBNR>7</ms:HZBNR></ms:pegelaktuell></gml:featureMember></wfs:FeatureCollection>`;

test("WFS: Fehlertext, GML 3.2 (urn-Achsen, Lambert) und GML 2, Normalisierung", () => {
  assert.match(exceptionText(EXC), /^msWFSGetFeature\(\): WFS server error\. Unsupported GetFeature outputFormat \(application\/json\)/);
  assert.equal(exceptionText("<a/>"), null);
  const fc = parseGml(GML32);
  assert.equal(fc.features.length, 2);
  assert.deepEqual(fc.features[0].geometry.coordinates, [14.03, 46.75]);
  assert.deepEqual(fc.features[0].properties, { HZBNR: "212464", MESSSTELLE: "Himmelberg", GEWAESSER: "Tiebel", WERT: "123,5", ZEITPUNKT: "02.12.2026 09:30", KLASSE: "HQ1 & mehr" });
  const [lon, lat] = fc.features[1].geometry.coordinates;
  assert.ok(lon > 13.9 && lon < 14.3 && lat > 46.6 && lat < 46.9, `${lon},${lat}`);
  assert.deepEqual(parseGml(GML2).features[0].geometry.coordinates, [14.03, 46.75]);
  const norm = normalizeWfs(wfs, fc, cfg.classes);
  assert.equal(norm[0].level, 123.5);
  assert.equal(norm[0].name, "Himmelberg");
  assert.equal(norm[0].cls.level, 1);
  const fixed = normalizeWfs({ ...wfs, sourceCrs: "EPSG:31287" }, fc, cfg.classes);
  assert.deepEqual([fixed[0].lon, fixed[0].lat], [14.03, 46.75], "GML-Punkte (schon WGS84) nicht doppelt umrechnen");
});

test("WFS: Varianten, Ausweichen auf GML, gemerkte Variante, Netzfehler", async (t) => {
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; resetWfsVariant(); });
  resetWfsVariant();
  const labels = wfsVariants(wfs).map((v) => v.label);
  assert.equal(labels[0], "konfiguriert");
  assert.ok(labels.includes("2.0.0 inspire:pegelaktuell GML"));
  assert.ok(labels.includes("1.1.0 pegelaktuell GML"));
  assert.equal(wfsVariants({ ...wfs, autoFallback: false }).length, 1);

  const calls = [];
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    calls.push(u);
    return new Response(u.searchParams.get("OUTPUTFORMAT") ? EXC : GML32, { status: 200, headers: { "content-type": "text/xml" } });
  };
  const fc = await fetchWfs(wfs, cfg.http, "ehyd-wfs");
  assert.equal(fc.features.length, 2);
  assert.equal(fc.variant, "2.0.0 inspire:pegelaktuell GML");
  const n = calls.length;
  await fetchWfs(wfs, cfg.http, "ehyd-wfs");
  assert.equal(calls.length, n + 1, "funktionierende Variante wird zuerst versucht");
  const loaded = await loadSource("ehyd-wfs", wfs, { http: cfg.http, classes: cfg.classes });
  assert.equal(loaded.gauges[0].id, "ehyd-wfs:212464");

  resetWfsVariant();
  globalThis.fetch = async () => new Response(EXC, { status: 200 });
  await assert.rejects(fetchWfs(wfs, cfg.http), /keine Abfragevariante erfolgreich – \[konfiguriert\] Dienst meldet: msWFSGetFeature/);
  let netCalls = 0;
  globalThis.fetch = async () => { netCalls++; throw new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } }); };
  await assert.rejects(fetchWfs(wfs, cfg.http), /gis\.lfrz\.gv\.at nicht erreichbar \(ENOTFOUND\)/);
  assert.equal(netCalls, 1, "Netzfehler: keine weiteren Varianten");
});

test("reachable Pegel source without gauges in the area is reported, not green",async()=>{
  const {pegelAreaError}=await import("../services/pegel/pegelService.js");
  assert.equal(pegelAreaError(12,3),null);
  assert.match(pegelAreaError(40,0),/keine der 40 Messstellen.*Gebiet/);
  assert.match(pegelAreaError(0,0),/keine Messstellen/);
});
