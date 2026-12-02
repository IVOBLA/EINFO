// Pegel (BMLUK/eHYD): Konfiguration, Felderkennung, Koordinaten, Klassen, Trend, Zusammenfassung, Dienst
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { normalizePegelConfig } from "../services/pegel/pegelConfig.js";
import { resolveFields, normalizeGauges, toLonLat, toIso, toNumber, classify, wfsUrl } from "../services/pegel/pegelClient.js";
import { addHistory, trendOf, buildPegelSummary, pegelBbox } from "../services/pegel/pegelService.js";

const defaults = JSON.parse(await fs.readFile(new URL("../services/pegel/pegel.defaults.json", import.meta.url), "utf8"));
const cfg = normalizePegelConfig({}, defaults);

test("Konfiguration: Standard, eigene Werte, ungültige Werte", () => {
  assert.match(wfsUrl(cfg), /^https:\/\/gis\.lfrz\.gv\.at\/wmsgw\/\?key=.*TYPENAMES=inspire%3Apegelaktuell.*OUTPUTFORMAT=application%2Fjson/);
  const c = normalizePegelConfig({ wfs: { url: "ftp://x", params: { SRSNAME: "" }, refreshMinutes: 1 }, fields: { level: " W " }, classes: { rules: [{ match: "x" }, "kaputt"] } }, defaults);
  assert.equal(c.wfs.url, defaults.wfs.url);
  assert.equal(c.wfs.params.SRSNAME, undefined);       // leer = Parameter weglassen
  assert.equal(c.wfs.refreshMinutes, 5);
  assert.equal(c.fields.level, "W");
  assert.equal(c.classes.rules.length, 1);
  assert.equal(c.classes.rules[0].level, 0);
});

test("Felderkennung, Zahlen, Zeit, Koordinaten (Grad, Lambert, vertauschte Achsen)", () => {
  const feats = [{ properties: { HZBNR: "212464", Messstelle: "Himmelberg", Gewaesser: "Tiebel", Zeitpunkt: "02.12.2026 09:30", Wasserstand: "123,5", Abfluss: "4.2", Klasse: "HQ1" } }];
  const f = resolveFields(cfg, feats);
  assert.deepEqual(f, { id: "HZBNR", name: "Messstelle", water: "Gewaesser", time: "Zeitpunkt", level: "Wasserstand", flow: "Abfluss", class: "Klasse" });
  assert.equal(toNumber("123,5 cm"), 123.5);
  assert.equal(toNumber(""), null);
  assert.equal(toIso("02.12.2026 09:30"), "2026-12-02T08:30:00.000Z"); // Winterzeit
  assert.deepEqual(toLonLat([14.05, 46.75]), [14.05, 46.75]);
  assert.deepEqual(toLonLat([46.75, 14.05]), [14.05, 46.75]);
  const ll = toLonLat([455000, 316000]); // EPSG:31287 (Raum Feldkirchen)
  assert.ok(ll[0] > 13.9 && ll[0] < 14.3 && ll[1] > 46.6 && ll[1] < 46.9, String(ll));
});

test("Klassen und Normalisierung", () => {
  assert.equal(classify(cfg, "> HQ100").level, 4);
  assert.equal(classify(cfg, "HQ30 - HQ100").level, 3);
  assert.equal(classify(cfg, "HQ5 – HQ30").level, 2);
  assert.equal(classify(cfg, "HQ1").level, 1);
  assert.equal(classify(cfg, "< HQ1").level, 0);
  assert.equal(classify(cfg, "HQ30 - HQ100").label, "HQ30–HQ100");
  assert.equal(classify(cfg, "Hoch").level, 1);                 // Regel
  assert.equal(classify(cfg, "sehr hoch").level, 2);            // Regeln der Reihe nach
  assert.deepEqual(classify(cfg, "mittel"), { level: 0, label: "mittel", color: cfg.classes.defaultColor });
  const g = normalizeGauges(cfg, { features: [
    { geometry: { coordinates: [14.05, 46.75] }, properties: { hzbnr: "1", messstelle: "A", wasserstand: 100 } },
    { geometry: null, properties: { hzbnr: "2" } },
  ] });
  assert.equal(g.length, 1);
  assert.equal(g[0].level, 100);
  assert.equal(g[0].cls.level, 0);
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
  assert.equal(old["1"][0][0], t(30)); // älter als 24 h entfernt
});

test("Zusammenfassung: Hinweise, Gebietsniederschlag oberhalb, Text ohne Prognose", () => {
  const st = {
    updatedAt: "2026-12-02T09:00:00Z", error: null, fields: {},
    gauges: [
      { id: "1", name: "Himmelberg", water: "Tiebel", lat: 46.75, lon: 14.03, time: "2026-12-02T08:45:00Z", level: 180, flow: 12, cls: { raw: "HQ1", level: 1, label: "HQ1–HQ5", color: "#fbc02d" } },
      { id: "2", name: "Feldkirchen", water: "Tiebel", lat: 46.72, lon: 14.09, time: "2026-12-02T08:45:00Z", level: 90, flow: 8, cls: { raw: null, level: 0, label: null, color: "#1e88e5" } },
    ],
    history: { 2: [["2026-12-02T07:45:00Z", 70, null], ["2026-12-02T08:45:00Z", 90, null]] },
    catchments: { 1: { catchmentKm2: 40, indices: [0, 1] } },
  };
  const grid = { spacingKm: 2, values: { precip24h: [30, 40], precip3h: [1, 3], precip48h: [50, 70] } };
  const s = buildPegelSummary(st, cfg, grid, new Date("2026-12-02T09:00:00Z"));
  assert.equal(s.gauges[0].name, "Himmelberg");                       // höhere Klasse zuerst
  assert.deepEqual(s.gauges[0].precip, { precip24h: 35, precip3h: 2, precip48h: 60, coverage: 0.2 });
  assert.ok(s.hints.some((h) => /Himmelberg \(Tiebel\): Wasserführung HQ1–HQ5/.test(h)));
  assert.ok(s.hints.some((h) => /Feldkirchen \(Tiebel\): steigt um 20 cm in 60 min/.test(h)));
  assert.match(s.text, /^PEGEL \(Datenquelle: ehyd\.gv\.at/);
  assert.match(s.text, /- Himmelberg \(Tiebel\): 180 cm; Trend –; 12 m³\/s; HQ1–HQ5; .*; 40 km²; 35 mm \/ 2 mm \/ 60 mm/);
  assert.match(s.text, /KEINE Abflussprognose/);
  const bb = pegelBbox(cfg, [14, 46.7, 14.1, 46.8]);
  assert.ok(bb[0] < 14 && bb[3] > 46.8);
});

test("Dienst: Abruf über WFS (ohne PostGIS), Ablage für die KI, Fehler bei unbekannten Attributen", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "pegel-"));
  await fs.mkdir(path.join(dir, "conf"), { recursive: true });
  await fs.writeFile(path.join(dir, "conf", "pegel.json"), JSON.stringify({ wfs: { url: "https://wfs.test/" }, area: { bbox: [13.8, 46.6, 14.3, 46.92], marginKm: 0 }, catchment: { enabled: false } }));
  const real = globalThis.fetch;
  let mode = "ok";
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    const props = mode === "ok" ? { hzbnr: "1", messstelle: "Himmelberg", gewaesser: "Tiebel", wasserstand: 150, zeitpunkt: "2026-12-02T08:30:00Z" } : { foo: 1 };
    return new Response(JSON.stringify({ type: "FeatureCollection", features: [
      { type: "Feature", geometry: { type: "Point", coordinates: [14.03, 46.75] }, properties: props },
      { type: "Feature", geometry: { type: "Point", coordinates: [16.3, 48.2] }, properties: { ...props, hzbnr: "9" } }, // Wien: außerhalb
    ] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const svc = await import("../services/pegel/pegelService.js");
  t.after(async () => { svc.stopPegel(); globalThis.fetch = real; await fs.rm(dir, { recursive: true, force: true }); });
  await svc.startPegel({ dataDir: dir });
  const st = await svc.refreshPegelNow();
  assert.equal(st.error, null);
  assert.equal(st.gauges, 1);
  assert.equal(st.totalFeatures, 2);
  assert.ok(calls.every((c) => c.startsWith("https://wfs.test/")), "nur konfigurierte Adresse");
  const ai = JSON.parse(await fs.readFile(path.join(dir, "pegel", "pegel_ai.json"), "utf8"));
  assert.match(ai.text, /Himmelberg \(Tiebel\): 150 cm/);
  assert.equal(ai.ai.enabled, true);
  assert.equal(svc.getPegelGeoJSON().features.length, 1);

  mode = "unbekannt";
  const st2 = await svc.refreshPegelNow();
  assert.match(st2.error, /Attribut\(e\) level nicht erkannt .*vorhanden: foo/);
  assert.equal(svc.getPegelGeoJSON().features.length, 1); // letzter guter Stand bleibt
});

// ---------------------------------------------------------------------------
// WFS: Fehlermeldung, GML, Ausweichvarianten
// ---------------------------------------------------------------------------
import { exceptionText, parseGml, wfsVariants, fetchWfs, resetWfsVariant } from "../services/pegel/pegelClient.js";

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

test("WFS: Fehlertext aus ServiceExceptionReport, GML 3.2 (urn-Achsen, Lambert) und GML 2", () => {
  assert.match(exceptionText(EXC), /^msWFSGetFeature\(\): WFS server error\. Unsupported GetFeature outputFormat \(application\/json\)/);
  assert.equal(exceptionText("<a/>"), null);
  const fc = parseGml(GML32);
  assert.equal(fc.features.length, 2);
  assert.deepEqual(fc.features[0].geometry.coordinates, [14.03, 46.75]);
  assert.deepEqual(fc.features[0].properties, { HZBNR: "212464", MESSSTELLE: "Himmelberg", GEWAESSER: "Tiebel", WERT: "123,5", ZEITPUNKT: "02.12.2026 09:30", KLASSE: "HQ1 & mehr" });
  const [lon, lat] = fc.features[1].geometry.coordinates;  // Nord/Ost (EPSG-Reihenfolge) richtig gedreht
  assert.ok(lon > 13.9 && lon < 14.3 && lat > 46.6 && lat < 46.9, `${lon},${lat}`);
  const fc2 = parseGml(GML2);
  assert.deepEqual(fc2.features[0].geometry.coordinates, [14.03, 46.75]);
  assert.equal(fc2.features[0].properties.HZBNR, "7");
  const norm = normalizeGauges(cfg, fc);
  assert.equal(norm[0].level, 123.5);
  // fest eingestelltes Quell-KBS: GML-Punkte (schon WGS84) nicht ein zweites Mal umrechnen
  const fixed = normalizeGauges(normalizePegelConfig({ wfs: { sourceCrs: "EPSG:31287" } }, defaults), fc);
  assert.deepEqual([fixed[0].lon, fixed[0].lat], [14.03, 46.75]);
  assert.ok(fixed[1].lon > 13.9 && fixed[1].lon < 14.3);
  assert.equal(norm[0].name, "Himmelberg");
});

test("WFS: Varianten, Ausweichen auf GML, gemerkte Variante, Netzfehler", async (t) => {
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; resetWfsVariant(); });
  resetWfsVariant();
  const labels = wfsVariants(cfg).map((v) => v.label);
  assert.equal(labels[0], "konfiguriert");
  assert.ok(labels.includes("2.0.0 inspire:pegelaktuell GML"));
  assert.ok(labels.includes("1.1.0 pegelaktuell GML"));            // auch ohne Präfix
  assert.equal(wfsVariants(normalizePegelConfig({ wfs: { autoFallback: false } }, defaults)).length, 1);

  const calls = [];
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    calls.push(u);
    const fmt = u.searchParams.get("OUTPUTFORMAT");
    const body = fmt ? EXC : GML32;                                  // nur ohne OUTPUTFORMAT (GML) klappt es
    return new Response(body, { status: 200, headers: { "content-type": "text/xml" } });
  };
  const fc = await fetchWfs(cfg);
  assert.equal(fc.features.length, 2);
  assert.equal(fc.variant, "2.0.0 inspire:pegelaktuell GML");
  const n = calls.length;
  await fetchWfs(cfg);
  assert.equal(calls.length, n + 1, "funktionierende Variante wird zuerst versucht");

  resetWfsVariant();
  globalThis.fetch = async () => new Response(EXC, { status: 200 });
  await assert.rejects(fetchWfs(cfg), /keine Abfragevariante erfolgreich – \[konfiguriert\] Dienst meldet: msWFSGetFeature/);
  let netCalls = 0;
  globalThis.fetch = async () => { netCalls++; throw new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } }); };
  await assert.rejects(fetchWfs(cfg), /WFS nicht erreichbar \(ENOTFOUND\)/);
  assert.equal(netCalls, 1, "Netzfehler: keine weiteren Varianten");
});
