import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  parseBbox, parseLonLat, initHydro, hydroAvailable, basinsInBbox, catchmentAtPoint, clearHydroCache,
  hydroHasNames, searchWaters, basinsOfWater, hydroDiagnose,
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

// Optionaler DB-Test: HYDRO_TEST_PG='{"host":"127.0.0.1","database":"einfo_test","user":"einfo","password":"..."}'
test("Einzugsgebiet gegen Test-DB", { skip: !process.env.HYDRO_TEST_PG }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hydro-"));
  fs.mkdirSync(path.join(dir, "conf"));
  fs.writeFileSync(path.join(dir, "conf", "postgis.json"), process.env.HYDRO_TEST_PG);
  initHydro(dir);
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
test("Gewässer-Zuordnung gegen Test-DB", { skip: !process.env.HYDRO_TEST_PG }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hydro-"));
  fs.mkdirSync(path.join(dir, "conf"));
  fs.writeFileSync(path.join(dir, "conf", "postgis.json"), process.env.HYDRO_TEST_PG);
  initHydro(dir);
  clearHydroCache();
  assert.equal(await hydroAvailable(), true);
  assert.equal(hydroHasNames(), true);

  const fc = await basinsInBbox([13.9, 46.6, 14.3, 46.8]);
  assert.ok(fc.features.some((f) => f.properties.water_name === "Tiebel"));

  const hits = await searchWaters("tieb");
  assert.equal(hits[0].water_name, "Tiebel");
  assert.ok(hits[0].basin_count >= 1);

  const w = await basinsOfWater("TIEBEL");
  assert.equal(w.properties.water_name, "Tiebel");
  assert.equal(w.features.length, w.properties.basin_count);
  assert.equal(await basinsOfWater("gibt-es-nicht"), null);

  assert.deepEqual(await searchWaters("t"), []);           // zu kurz
  assert.ok(Array.isArray(await searchWaters("100%_\\"))); // Sonderzeichen ohne Fehler
});

test("hydroDiagnose meldet fehlende Verbindung ohne Passwort", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hydro-"));
  fs.mkdirSync(path.join(dir, "conf"));
  fs.writeFileSync(path.join(dir, "conf", "postgis.json"),
    JSON.stringify({ host: "127.0.0.1", port: 1, database: "x", user: "u", password: "geheim" }));
  initHydro(dir);
  clearHydroCache();
  const d = await hydroDiagnose();
  assert.equal(d.connected, false);
  assert.ok(d.error);
  assert.ok(!JSON.stringify(d).includes("geheim"));
});
