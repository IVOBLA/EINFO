import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { validateLagekarteExport, validateNativeLagekarte, storeLagekarteExport } from "../utils/lagekarteExport.mjs";

const fixture = JSON.parse(await fs.readFile(new URL("./fixtures/lagekarte-native-export.json", import.meta.url), "utf8"));

test("gültiges GeoJSON wird angenommen", () => {
  const fc = JSON.stringify({ type: "FeatureCollection", features: [] });
  assert.deepEqual(validateLagekarteExport(Buffer.from(fc), "geojson"), { ok: true });
  assert.deepEqual(validateLagekarteExport(Buffer.from("﻿" + fc), "geojson"), { ok: true });
});

test("Server-Fehlermeldung ersetzt keine Sicherung", () => {
  const err = '{"ok":false,"error":"Noch kein Export vorhanden"}';
  assert.equal(validateLagekarteExport(Buffer.from(err), "geojson").ok, false);
  assert.equal(validateLagekarteExport(Buffer.from(err), "json").ok, false);
});

test("ungültige Inhalte werden abgelehnt", () => {
  assert.equal(validateLagekarteExport(Buffer.from(""), "geojson").ok, false);
  assert.equal(validateLagekarteExport(Buffer.from("<html>"), "geojson").ok, false);
  assert.equal(validateLagekarteExport(Buffer.from('{"a":1}'), "geojson").ok, false);
  assert.equal(validateLagekarteExport(Buffer.from('{"a":1}'), "kml").ok, false);
  assert.equal(validateLagekarteExport(Buffer.from("<kml></kml>"), "kml").ok, true);
  assert.equal(validateLagekarteExport(Buffer.from("<kml><Document>"), "kml").ok, false, "abgeschnittenes KML");
  assert.equal(validateLagekarteExport(Buffer.from('{"layers":[]}'), "json").ok, false, "kein natives Format");
});

test("echter nativer Lagekarte-Export wird angenommen und gezählt", () => {
  const r = validateLagekarteExport(Buffer.from(JSON.stringify(fixture)), "json");
  assert.equal(r.ok, true);
  assert.equal(r.objects, 1);
});

test("abgeschnittener oder strukturell defekter nativer Export wird abgelehnt", () => {
  const text = JSON.stringify(fixture);
  assert.equal(validateLagekarteExport(Buffer.from(text.slice(0, text.length - 20)), "json").ok, false);
  const brokenLayer = structuredClone(fixture); brokenLayer.features[0] = { type: "Feature" };
  assert.equal(validateNativeLagekarte(brokenLayer).ok, false);
  const brokenGeom = structuredClone(fixture); brokenGeom.features[0].features[0].geometry = { type: "Kreis" };
  assert.equal(validateNativeLagekarte(brokenGeom).ok, false);
  const leer = { ...structuredClone(fixture), features: [] };
  assert.deepEqual(validateNativeLagekarte(leer), { ok: true, layers: 0, objects: 0 });
});

test("Speichern ist atomar und behält die vorherige Sicherung", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "lk-export-"));
  try {
    assert.equal(await storeLagekarteExport(dir, "json", Buffer.from("eins")), "lagekarte_aktuell.json");
    await storeLagekarteExport(dir, "json", Buffer.from("zwei"));
    assert.equal(await fs.readFile(path.join(dir, "lagekarte_aktuell.json"), "utf8"), "zwei");
    assert.equal(await fs.readFile(path.join(dir, "lagekarte_vorher.json"), "utf8"), "eins");
    assert.deepEqual((await fs.readdir(dir)).sort(), ["lagekarte_aktuell.json", "lagekarte_vorher.json"]);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
