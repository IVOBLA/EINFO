import test from "node:test";
import assert from "node:assert/strict";
import { validateLagekarteExport } from "../utils/lagekarteExport.mjs";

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
  assert.equal(validateLagekarteExport(Buffer.from("<kml/>"), "kml").ok, true);
  assert.equal(validateLagekarteExport(Buffer.from('{"layers":[]}'), "json").ok, true); // Lagekarte-Format
});
