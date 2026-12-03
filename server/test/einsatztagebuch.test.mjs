import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {etbCsv,validateEtbInput,createEtbService} from "../utils/einsatztagebuch.mjs";
import {validateJournalCsv} from "../../e2e/support/journal-integrity.mjs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

test("ETB S3: exakte Reihenfolge, Registrierungszeit, Ein/Aus, GZ, Ereigniszeit und Korrektur",()=>{
  const base={registered_at:"2026-07-01T22:10:01Z",stab:"Bezirk",event:"Sturm"};
  const rows=[{...base,nr:1,direction:"intern",address:"",information:'Lage; "Nord"',notes:"Grund"},
    {...base,nr:2,direction:"aus",address:"Gemeinde",information:"Anforderung",gz:9,event_time:"2026-07-01T21:00:00Z",correction_of:1,notes:"Nachtrag"}];
  assert.deepEqual(validateJournalCsv(etbCsv(rows),"Einsatztagebuch.csv"),[
    ["1","02.07.2026","00:10:01","","","","Lage; \"Nord\"","Grund","Bezirk","Sturm"],
    ["2","02.07.2026","00:10:01","","x","Gemeinde","Anforderung","siehe Ablage GZ 9; Ereigniszeit: 01.07.2026 23:00:00; Korrektur zu ETB 1; Nachtrag","Bezirk","Sturm"]]);
});
test("ETB Eingaben: eigenständige Information, optionaler GZ-Verweis, eindeutiger Vorgang, keine unklare Zeit",()=>{
  const valid={requestId:randomUUID(),information:"Lage",direction:"intern"};
  assert.equal(validateEtbInput(valid).information,"Lage");
  for(const bad of [{...valid,information:""},{...valid,information:"",gz:9},{...valid,direction:"ein"},{...valid,requestId:"x"},{...valid,gz:-1},{...valid,eventTime:"2026-12-03T10:01"}])assert.throws(()=>validateEtbInput(bad));
});
test("ETB DB-Fehler führt zu Rollback, niemals Erfolg ohne dauerhafte Speicherung",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"etb-rollback-"));
  const sql=[];
  try{
    await fs.writeFile(path.join(dir,"scenario_config.json"),JSON.stringify({scenarioId:"test"}));
    const service=createEtbService({dataDir:dir,withClient:async fn=>fn({query:async q=>{sql.push(q);if(q.includes("CREATE TABLE"))throw new Error("disk full");return {rows:[]}}})});
    await assert.rejects(service.add({requestId:randomUUID(),information:"Lage"},{id:1,role:"S3"}),/disk full/);
    assert.equal(sql.at(-1),"ROLLBACK");assert.ok(!sql.includes("COMMIT"));
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test("ETB-Exporter lehnt versehentlich übergebene Geschäftsbuch-Datensätze ab",()=>{
  assert.throws(()=>etbCsv([{nr:1,id:"gz",betreff:"Meldung",information:"Meldung",history:[{action:"create",ts:1000}]}]),/Ungültige Einsatztagebuch/);
});
