import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  parseBbox, parseLonLat, initHydro, hydroAvailable, basinsInBbox, catchmentAtPoint, clearHydroCache,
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
