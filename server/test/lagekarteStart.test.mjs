// Lagekarte – Startansicht: Einstellung, Wetter-Gebiet, Einsatzstellen, eigenes Rechteck, aus
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { normalizeStart, validBbox, initLagekarteStart, getStartView, saveStartConfig, getStartConfig } from "../services/lagekarteStart.js";

test("Einstellung prüfen", () => {
  assert.deepEqual(normalizeStart({}), { mode: "area", bbox: null, maxZoom: 14, incidentColumns: ["neu", "in-bearbeitung"] });
  assert.equal(normalizeStart({ mode: "bbox" }).mode, "area", "Rechteck ohne gültige Werte -> Wetter-Gebiet");
  assert.equal(normalizeStart({ mode: "x" }).mode, "area");
  assert.equal(normalizeStart({ maxZoom: 30 }).maxZoom, 19);
  assert.deepEqual(validBbox(["13.8", 46.6, 14.3, 46.92]), [13.8, 46.6, 14.3, 46.92]);
  assert.equal(validBbox([14.3, 46.6, 13.8, 46.92]), null);
  assert.equal(validBbox(["", 46.6, 14.3, 46.92]), null, "leeres Feld ist nicht 0");
  assert.equal(validBbox([null, 46.6, 14.3, 46.92]), null);
});

test("Startansicht: Wetter-Gebiet, Einsatzstellen, Rechteck, aus; Datei bleibt erhalten", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "lk-start-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  initLagekarteStart(dir);

  let v = await getStartView();
  assert.equal(v.enabled, true);
  assert.equal(v.source, "area");
  assert.equal(v.bbox.length, 4);
  assert.ok(v.bbox[0] < v.bbox[2]);

  saveStartConfig({ mode: "incidents", maxZoom: 15 });
  v = await getStartView();
  assert.equal(v.source, "area", "keine Einsätze -> Wetter-Gebiet");

  await fs.writeFile(path.join(dir, "board.json"), JSON.stringify({ columns: {
    neu: { items: [{ id: 1, content: "Brand", latitude: 46.72, longitude: 14.09 }] },
    "in-bearbeitung": { items: [{ id: 2, content: "Wasser", latitude: 46.75, longitude: 14.03 }, { id: 3, content: "ohne Koordinaten" }] },
    erledigt: { items: [{ id: 4, latitude: 47.5, longitude: 15 }] },
  } }));
  v = await getStartView();
  assert.deepEqual([v.source, v.count, v.bbox, v.maxZoom], ["incidents", 2, [14.03, 46.72, 14.09, 46.75], 15]);

  await fs.writeFile(path.join(dir, "conf", "lagekarte.json"), JSON.stringify({ andererSchluessel: 1, start: { mode: "area" } }));
  saveStartConfig({ mode: "bbox", bbox: [13, 46.5, 14, 47] });
  const file = JSON.parse(await fs.readFile(path.join(dir, "conf", "lagekarte.json"), "utf8"));
  assert.equal(file.andererSchluessel, 1, "übrige Schlüssel bleiben");
  v = await getStartView();
  assert.deepEqual([v.source, v.bbox], ["bbox", [13, 46.5, 14, 47]]);

  assert.throws(() => saveStartConfig({ mode: "bbox", bbox: [1, 2] }), /Rechteck/);
  assert.throws(() => saveStartConfig({ mode: "irgendwo" }), /Modus/);
  assert.throws(() => saveStartConfig({ mode: "bbox", bbox: ["", 46.6, 14.3, 46.92] }), /Rechteck/);
  assert.throws(() => saveStartConfig({ mode: "area", maxZoom: null }), /Zoomstufe/);
  saveStartConfig({ mode: "off" });
  assert.deepEqual(await getStartView(), { enabled: false, mode: "off" });

  await fs.writeFile(path.join(dir, "conf", "lagekarte.json"), "{kaputt");
  assert.match(getStartConfig().configError, /lagekarte\.json fehlerhaft/);
  assert.throws(() => saveStartConfig({ mode: "area" }), /wird nicht überschrieben/);
});
