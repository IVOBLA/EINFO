import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {databaseRegistry} from "../db/runtime.mjs";
import {
  parseBbox, parseLonLat, initHydro, hydroAvailable, basinsInBbox, catchmentAtPoint, clearHydroCache,
  hydroHasNames, searchWaters, basinsOfWater, catchmentOfWater, hydroDiagnose,
} from "../services/hydroCatchments.js";

test("parseBbox akzeptiert gültigen Ausschnitt", () => {
  assert.deepEqual(parseBbox("13.5,46.5,14.5,47.0"), [13.5, 46.5, 14.5, 47.0]);
});

test("parseBbox lehnt ungültige Eingaben ab", () => {
  for (const bad of ["", "1,2,3", "a,b,c,d", "14,46,13,47", "13,47,14,46", "-200,0,10,10"]) {
    assert.equal(parseBbox(bad), null, bad);
  }
});

test("parseLonLat prüft Wertebereich", () => {
  assert.deepEqual(parseLonLat("14.0958", "46.7237"), { lon: 14.0958, lat: 46.7237 });
  assert.equal(parseLonLat("abc", "46"), null);
  assert.equal(parseLonLat("14", "95"), null);
  assert.equal(parseLonLat(undefined, "46"), null);
  assert.equal(parseLonLat("", ""), null);
});

// Optionaler DB-Test: HYDRO_TEST_PG=1 und Bootstrap-Umgebung (EINFO_DB_*)
// einer isolierten Drei-DB-Testinstallation mit Hydro-Referenzdaten.
test("Einzugsgebiet gegen Test-DB", { skip: process.env.HYDRO_TEST_PG !== "1" }, async () => {
  initHydro();
  clearHydroCache();
  assert.equal(await hydroAvailable(), true);
  const fc = await basinsInBbox([14.0, 46.7, 14.3, 46.8]);
  assert.ok(fc.features.length >= 1);
  const c = await catchmentAtPoint({ lon: 14.25, lat: 46.75 });
  assert.equal(c.found, true);
  assert.ok(c.upstream_basin_count >= 1);
  assert.ok(c.geometry);
  const miss = await catchmentAtPoint({ lon: 10, lat: 50 });
  assert.equal(miss.found, false);
});

// Optionaler DB-Test Gewässer-Zuordnung (Import ab 10_build mit water_name), gleiche ENV wie oben
test("Gewässer-Zuordnung gegen Test-DB", { skip: process.env.HYDRO_TEST_PG !== "1" }, async () => {
  initHydro();
  clearHydroCache();
  assert.equal(await hydroAvailable(), true);
  assert.equal(hydroHasNames(), true);

  const fc = await basinsInBbox([13.9, 46.6, 14.3, 46.8]);
  const t = fc.features.find((f) => f.properties.water_name === "Tiebel");
  assert.ok(t && t.properties.water_key);

  const hits = await searchWaters("tieb");
  assert.equal(hits[0].water_name, "Tiebel");
  assert.equal(hits[0].own_basin_count, 3);
  assert.equal(hits[0].catchment_basin_count, 9);           // Tiebel 1–13 inkl. Teuchenbach + Tiffner Bach

  const muehl = await searchWaters("Mühlbach");
  assert.equal(muehl.length, 2);                              // gleichnamig, getrennte Systeme
  assert.notEqual(muehl[0].water_key, muehl[1].water_key);

  const w = await basinsOfWater({ name: "TIEBEL" });
  assert.equal(w.properties.water_name, "Tiebel");
  assert.equal(w.features.length, 3);
  assert.equal(await basinsOfWater({ name: "gibt-es-nicht" }), null);

  const c = await catchmentOfWater({ name: "Tiebel" });
  assert.equal(c.upstream_basin_count, 9);
  assert.ok(c.geometry);
  const tf = await catchmentOfWater({ key: hits.find((h) => h.water_name === "Tiebel").water_key });
  assert.equal(tf.outlet_basin_id, c.outlet_basin_id);
  const zub = await catchmentOfWater({ name: "Tiffner Bach" });
  assert.equal(zub.upstream_basin_count, 3);                  // nur der Zubringer, nicht die Tiebel
  const see = await catchmentOfWater({ name: "Seebach" });
  assert.equal(see.upstream_basin_count, 13);                 // ganzes System bis zum Auslauf

  assert.deepEqual(await searchWaters("t"), []);           // zu kurz
  assert.ok(Array.isArray(await searchWaters("100%_\\"))); // Sonderzeichen ohne Fehler
});

test.after(async()=>{await databaseRegistry.pauseAndDrain();});
test("hydroDiagnose meldet fehlende Verbindung ohne Passwort", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hydro-"));
  fs.mkdirSync(path.join(dir, "conf"));
  fs.writeFileSync(path.join(dir, "conf", "postgis.json"),
    JSON.stringify({ host: "127.0.0.1", port: 1, database: "x", user: "u", password: "geheim" }));
  const previous=process.env.EINFO_DB_INSTALLATION_ID;
  delete process.env.EINFO_DB_INSTALLATION_ID;
  t.after(()=>{
    if(previous!==undefined)process.env.EINFO_DB_INSTALLATION_ID=previous;
    fs.rmSync(dir,{recursive:true,force:true});
  });
  initHydro(dir);
  clearHydroCache();
  const d = await hydroDiagnose();
  assert.equal(d.connected, false);
  assert.ok(d.error);
  assert.ok(!JSON.stringify(d).includes("geheim"));
});
