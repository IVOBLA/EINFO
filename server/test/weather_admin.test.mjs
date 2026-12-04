// Wetter: Gebiet im Admin-Panel (weatherAdmin.js) – Speichern in weather.json ohne PostGIS (Extent wird ersetzt)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { initWeatherConfig, getWeatherConfig } from "../services/weather/weatherConfig.js";
import { getAreaAdmin, saveAreaAdmin, MAX_GRID_POINTS, getSettingsAdmin, saveSettingsAdmin } from "../services/weather/weatherAdmin.js";

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wx-admin-"));
const defaults=JSON.parse(await fs.readFile(new URL("../db/seeds/weather.defaults.json",import.meta.url),"utf8"));
let custom={},unavailable=false;
const readUser=async()=>structuredClone(custom);
initWeatherConfig({configStore:{
  async get(){if(unavailable)throw Object.assign(Error("Config unavailable"),{status:503});return {defaults,custom:structuredClone(custom)};},
  async update(transform){if(unavailable)throw Object.assign(Error("Config unavailable"),{status:503});custom=await transform(structuredClone(custom),defaults);return {defaults,custom:structuredClone(custom)};}
}});

test.after(async () => { await fs.rm(dir, { recursive: true, force: true }); });

test("Rechteck speichern: andere eigene Werte bleiben erhalten", async () => {
  custom = { http: { timeoutMs: 60000 }, area: { warningSampleKm: 4, warningPoints: [{ name: "Alt", lat: 46.5, lon: 13.5 }] } };
  const a = await saveAreaAdmin({ mode: "bbox", name: "Bezirk Test", bbox: [14.0, 46.7, 14.2, 46.8], gridSpacingKm: 2 });
  assert.equal(a.name, "Bezirk Test");
  assert.equal(a.mode, "bbox");
  assert.ok(a.gridPoints > 0);
  const u = await readUser();
  assert.equal(u.http.timeoutMs, 60000);
  assert.equal(u.area.warningSampleKm, 4);
  assert.deepEqual(u.area.bbox, [14, 46.7, 14.2, 46.8]);
  assert.deepEqual(u.area.gemeindenFilter, []);
  assert.equal(u.area.warningPoints, undefined, "alte Warn-Abfragepunkte entfernt");
  assert.equal((await getWeatherConfig()).area.warningPoints, "auto");
  assert.equal((await getWeatherConfig()).area.name, "Bezirk Test");
});

test("Gemeinden speichern: Rechteck aus Extent, Filter mit gefundenen Namen", async () => {
  let asked = null;
  const extent = async (names, margin) => { asked = { names, margin }; return { bbox: [13.9, 46.65, 14.25, 46.9], found: ["Feldkirchen in Kärnten", "Himmelberg"] }; };
  const a = await saveAreaAdmin({ mode: "gemeinden", name: "Bezirk Feldkirchen", gemeinden: ["Himmelberg", "feldkirchen in kärnten"], marginKm: 3, gridSpacingKm: 2 }, { extent });
  assert.deepEqual(asked.names, ["Himmelberg", "feldkirchen in kärnten"]);
  assert.equal(asked.margin, 3);
  assert.equal(a.mode, "gemeinden");
  assert.deepEqual(a.gemeindenFilter, ["Feldkirchen in Kärnten", "Himmelberg"]);
  assert.deepEqual((await readUser()).area.bbox, [13.9, 46.65, 14.25, 46.9]);
});

test("Ungültige Eingaben werden abgelehnt (400), Datei bleibt unverändert", async () => {
  const before = JSON.stringify(custom);
  const bad = [
    { mode: "bbox", name: "x", bbox: [14.2, 46.7, 14.0, 46.8], gridSpacingKm: 2 },        // West > Ost
    { mode: "bbox", name: "x", bbox: [5, 46.7, 6, 46.8], gridSpacingKm: 2 },               // außerhalb GeoSphere
    { mode: "bbox", name: "", bbox: [14.0, 46.7, 14.2, 46.8], gridSpacingKm: 2 },          // ohne Bezeichnung
    { mode: "bbox", name: "x", bbox: [9.5, 46.4, 17.1, 49.0], gridSpacingKm: 1 },          // zu viele Punkte
    { mode: "gemeinden", name: "x", gemeinden: [], marginKm: 3, gridSpacingKm: 2 },        // keine Gemeinde
  ];
  for (const b of bad) {
    await assert.rejects(saveAreaAdmin(b), (e) => e.status === 400, JSON.stringify(b));
  }
  await assert.rejects(
    saveAreaAdmin({ mode: "gemeinden", name: "x", gemeinden: ["Gibtsnicht"], marginKm: 1, gridSpacingKm: 2 },
      { extent: async () => ({ bbox: null, found: [] }) }),
    /nicht gefunden: Gibtsnicht/);
  await assert.rejects(
    saveAreaAdmin({ mode: "gemeinden", name: "x", gemeinden: ["A"], marginKm: 1, gridSpacingKm: 2 }, { extent: async () => null }),
    /Rechteck verwenden/);
  assert.equal(JSON.stringify(custom), before);
  assert.ok(MAX_GRID_POINTS >= 1000);
});

test("Zurücksetzen entfernt nur die Gebietsschlüssel", async () => {
  await saveAreaAdmin({ reset: true });
  const u = await readUser();
  assert.equal(u.http.timeoutMs, 60000);
  assert.equal(u.area.warningSampleKm, 4);
  assert.equal(u.area.bbox, undefined);
  const info = await getAreaAdmin({ listNames: async () => null });
  assert.equal(info.custom, false);
  assert.equal(info.area.name, "Bezirk Feldkirchen");
  assert.equal(info.municipalities, null);
});

test("Config-Ausfall wird nicht durch Dateidaten ersetzt", async () => {
  unavailable=true;
  try {
    await assert.rejects(saveAreaAdmin({ reset:true }),{status:503});
    await assert.rejects(getSettingsAdmin(),{status:503});
  } finally { unavailable=false; }
});

test("Einstellungen: Änderungen speichern, null = Standard, Gebiet/geschützte Werte abgelehnt", async () => {
  custom = { area: { name: "Bleibt" }, thresholds: { gustKmh: 70 } };
  const r = await saveSettingsAdmin({ "thresholds.precip3hMm": 25, "ai.includeInSimulation": true, "thresholds.gustKmh": null,
    "datasets.forecast.params.precip": "tp2", "datasets.nowcast.timeoutMs": 60000, "stations.historyHours": 12 });
  assert.equal(r.effective.stations.historyHours, 12);       // Messstationen ebenfalls einstellbar
  assert.equal(r.effective.thresholds.precip3hMm, 25);
  assert.equal(r.effective.thresholds.gustKmh, 80);           // wieder Standard
  assert.equal(r.effective.ai.includeInSimulation, true);
  assert.equal(r.effective.datasets.forecast.params.precip, "tp2");
  const u = await readUser();
  assert.equal(u.area.name, "Bleibt");                         // anderes bleibt erhalten
  assert.equal(u.thresholds.gustKmh, undefined);
  assert.equal(u.datasets.nowcast.timeoutMs, 60000);
  assert.ok((await getSettingsAdmin()).custom.thresholds);

  const bad = [
    { "area.bbox": [1, 2, 3, 4] },                             // eigenes Panel
    { "http.userAgent": "x" },                                 // fest
    { "thresholds.gustKmh": "viel" },                          // falscher Typ
    { "datasets.baseUrl": "ftp://x" },                         // keine http(s)-Adresse
    { "thresholds.__proto__": 1 },
    { "gibtEsNicht": 1 },
  ];
  for (const b of bad) await assert.rejects(saveSettingsAdmin(b), (e) => e.status === 400, JSON.stringify(b));
  await assert.rejects(saveSettingsAdmin({}), /Keine Änderungen/);
});

test("API-Schlüssel bleibt in Admin-Antworten verborgen und kann zurückgesetzt werden", async ()=>{
  const result=await saveSettingsAdmin({"openmeteo.apiKey":"private-test-key"});
  assert.equal(result.apiKeySet,true);
  assert.ok(!JSON.stringify(result).includes("private-test-key"));
  assert.equal((await getWeatherConfig()).openmeteo.apiKey,"private-test-key");
  assert.equal((await saveSettingsAdmin({"openmeteo.apiKey":null})).apiKeySet,false);
});

test("Neue Wetter-Stationsquelle anlegen, auswählen, bearbeiten und entfernen",async()=>{
  const definition={type:"geojson",label:"Teststation",url:"https://test.invalid/stations",fields:{id:"id",name:"name",precipStep:"rr"}};
  const r=await saveSettingsAdmin({"stationSources.test-station":definition,"providers.stations":["geosphere","test-station"]});
  assert.equal(r.effective.stationSources["test-station"].label,"Teststation");
  assert.ok(r.providerOptions.stations.includes("test-station"));
  assert.ok(r.effective.providers.stations.includes("test-station"));
  await saveSettingsAdmin({"stationSources.test-station":{...definition,fields:{...definition.fields,temp:"t"}}});
  assert.equal((await getWeatherConfig()).stationSources["test-station"].fields.temp,"t");
  await assert.rejects(saveSettingsAdmin({"stationSources.bad":{...definition,url:"file:///etc/passwd"}}),{status:400});
  await assert.rejects(saveSettingsAdmin({"stationSources.__proto__":definition}),{status:400});
  const deleted=await saveSettingsAdmin({"stationSources.test-station":null});
  assert.equal(deleted.effective.stationSources["test-station"],undefined);
  assert.ok(!deleted.effective.providers.stations.includes("test-station"));
});
