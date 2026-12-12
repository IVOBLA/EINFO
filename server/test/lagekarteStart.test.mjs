// Lagekarte – Startansicht: Einstellung, Wetter-Gebiet, Einsatzstellen, eigenes Rechteck, aus
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { normalizeStart, validBbox, createLagekarteStart } from "../services/lagekarteStart.js";

test("Einstellung prüfen", () => {
  assert.deepEqual(normalizeStart({}), { mode: "area", bbox: null, maxZoom: 14, incidentColumns: ["neu", "in-bearbeitung"], linkMetadata: true });
  assert.equal(normalizeStart({ linkMetadata: false }).linkMetadata, false, "Verknüpfung in Lagekarte-Dateien abschaltbar");
  assert.equal(normalizeStart({ linkMetadata: "nein" }).linkMetadata, true);
  assert.equal(normalizeStart({ mode: "bbox" }).mode, "area", "Rechteck ohne gültige Werte -> Wetter-Gebiet");
  assert.equal(normalizeStart({ mode: "x" }).mode, "area");
  assert.equal(normalizeStart({ maxZoom: 30 }).maxZoom, 19);
  assert.deepEqual(validBbox(["13.8", 46.6, 14.3, 46.92]), [13.8, 46.6, 14.3, 46.92]);
  assert.equal(validBbox([14.3, 46.6, 13.8, 46.92]), null);
  assert.equal(validBbox(["", 46.6, 14.3, 46.92]), null, "leeres Feld ist nicht 0");
  assert.equal(validBbox([null, 46.6, 14.3, 46.92]), null);
});

test("Startansicht: Wetter-Gebiet, Einsatzstellen, Rechteck, aus; keine Dateifallbacks", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "lk-start-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  let settings=normalizeStart({}),audit=0,actors=[];
  const query=async(sql,args)=> {
    if(sql.includes("LEFT JOIN public.module_settings"))return {rows:[{settings}]};
    if(sql.startsWith("SELECT 1"))return {rowCount:1};
    if(sql.includes("INSERT INTO public.module_settings")){settings=JSON.parse(args[0]);return {rows:[{settings,revision:1}]};}
    if(sql.includes("INSERT INTO public.system_audit")){audit++;actors.push(args[0]);return {rows:[]};}
    throw Error("Unexpected SQL");
  };
  const run=fn=>fn({query});
  let board={columns:{}};
  const {getStartConfig,saveStartConfig,getStartView}=createLagekarteStart({readOperationalBoard:async()=>board,read:run,transaction:run});

  let v = await getStartView();
  assert.equal(v.enabled, true);
  assert.equal(v.source, "area");
  assert.equal(v.bbox.length, 4);
  assert.ok(v.bbox[0] < v.bbox[2]);

  await saveStartConfig({ mode: "incidents", maxZoom: 15 },"admin");
  v = await getStartView();
  assert.equal(v.source, "area", "keine Einsätze -> Wetter-Gebiet");

  await fs.writeFile(path.join(dir,"board.json"),"{kaputt");
  board={ columns: {
    neu: { items: [{ id: 1, content: "Brand", latitude: 46.72, longitude: 14.09 }] },
    "in-bearbeitung": { items: [{ id: 2, content: "Wasser", latitude: 46.75, longitude: 14.03 }, { id: 3, content: "ohne Koordinaten" }] },
    erledigt: { items: [{ id: 4, latitude: 47.5, longitude: 15 }] },
  } };
  v = await getStartView();
  assert.deepEqual([v.source, v.count, v.bbox, v.maxZoom], ["incidents", 2, [14.03, 46.72, 14.09, 46.75], 15]);

  await fs.mkdir(path.join(dir,"conf"));
  await fs.writeFile(path.join(dir,"conf","lagekarte.json"),"{kaputt");
  await saveStartConfig({ mode: "bbox", bbox: [13,46.5,14,47] },"admin");
  assert.equal(await fs.readFile(path.join(dir,"conf","lagekarte.json"),"utf8"),"{kaputt");
  v = await getStartView();
  assert.deepEqual([v.source, v.bbox], ["bbox", [13, 46.5, 14, 47]]);

  await assert.rejects(() => saveStartConfig({ mode: "bbox", bbox: [1, 2] }), /Rechteck/);
  await assert.rejects(() => saveStartConfig({ mode: "irgendwo" }), /Modus/);
  await assert.rejects(() => saveStartConfig({ mode: "bbox", bbox: ["", 46.6, 14.3, 46.92] }), /Rechteck/);
  await assert.rejects(() => saveStartConfig({ mode: "area", maxZoom: null }), /Zoomstufe/);
  await assert.rejects(() => saveStartConfig({ mode: "area", linkMetadata: "ja" }), /Verknüpfung/);
  await saveStartConfig({ mode: "off", linkMetadata: false },42);
  assert.deepEqual(await getStartView(), { enabled: false, mode: "off", linkMetadata: false });

  assert.equal((await getStartConfig()).configFile,"einfo_config");
  assert.equal(audit,3);
  assert.deepEqual(actors,["admin","admin","42"]);
  for(const actor of [undefined,null,{},0,-1,NaN,1.5])await assert.rejects(saveStartConfig({mode:"off"},actor),{status:401});
  assert.equal(audit,3);
  const down=createLagekarteStart({dataDir:dir,read:async()=>{throw Object.assign(Error("DB unavailable"),{status:503});}});
  await assert.rejects(down.getStartConfig(),{status:503});
});
