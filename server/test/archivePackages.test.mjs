import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {createArchivePackages,archiveFileName} from "../services/archivePackages.mjs";
import {createArchiveJournalExport} from "../utils/backupJournalExport.mjs";

const sha=b=>createHash("sha256").update(b).digest("hex");
async function fixture({stab=false}={}){
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-archive-"));
  const dumps={},started=[];let reserved=0;
  const jobs={
    async start(target,kind){started.push([target,kind]);const id=["00000000-0000-4000-8000-00000000000"+started.length].join("");
      const body=Buffer.from("PGDMP-"+target);const file=path.join(dataDir,target+".dump");await fs.writeFile(file,body);
      dumps[id]={id,target,status:"completed",file,manifest:{database:"einfo_"+target,bytes:body.length,sha256:sha(body),completedAt:"2026-12-07T07:00:00Z"}};
      return {id,target,status:"running"};},
    async wait(id){return dumps[id];},
    async openDownload(id){const d=dumps[id];return {file:d.file,manifest:d.manifest};},
  };
  const exportJournals=async()=>({title:"Hochwasser Gegendtal / Süd",files:Object.fromEntries(
    ["Einsatztagebuch","Geschaeftsbuch_Uebersicht","Geschaeftsbuch_Meldungshistorie"].flatMap(b=>[[b+".csv",Buffer.from(b+";csv")],[b+".xlsx",Buffer.from("PK"+b)]]))});
  const packages=createArchivePackages({dataDir,jobs,exportJournals,reserve:()=>{reserved++;return ()=>{reserved--;};},
    stageFiles:async({part})=>fs.writeFile(part,"test-file-archive"),verifyFiles:async()=>{},
    readStab:async()=>({active:stab,scenarioId:"scenario",generation:null}),now:()=>new Date("2026-12-07T07:30:00Z")});
  return {dataDir,packages,started,reserved:()=>reserved};
}

test("Dateiname: Einsatztitel + Datum (Wiener Zeit), nur zulässige Zeichen",()=>{
  assert.equal(archiveFileName("Hochwasser Gegendtal / Süd",new Date("2026-12-07T07:30:00Z")),"Hochwasser_Gegendtal_Süd_2026-12-07_08-30.zip");
  assert.equal(archiveFileName("",new Date("2026-07-01T10:05:00Z")),"Einsatz_2026-07-01_12-05.zip");
  assert.equal(archiveFileName("a&b#c'd",new Date("2026-12-07T07:30:00Z")),"a_b_c_d_2026-12-07_08-30.zip");
});

test("Archiv-Paket enthält Core- und Config-Dump sowie ETB und Geschäftsbuch je CSV und Excel",async()=>{
  const {packages,started,reserved}=await fixture();
  const meta=await packages.create("admin");
  assert.deepEqual(started,[["core","manual"],["config","manual"]]);
  assert.equal(meta.name,"Hochwasser_Gegendtal_Süd_2026-12-07_08-30.zip");
  assert.equal(reserved(),0,"Reservierung freigegeben");
  const {file,name}=await packages.openDownload(meta.id);
  assert.equal(name,meta.name);
  const listing=execFileSync("unzip",["-Z1",file],{encoding:"utf8"}).trim().split("\n").sort();
  assert.deepEqual(listing,["Einsatztagebuch.csv","Einsatztagebuch.xlsx","Geschaeftsbuch_Meldungshistorie.csv","Geschaeftsbuch_Meldungshistorie.xlsx",
    "Geschaeftsbuch_Uebersicht.csv","Geschaeftsbuch_Uebersicht.xlsx","archiv-info.json","einfo_config.dump","einfo_core.dump","files.tar.gz"].sort());
  // Dumps unverändert (byteidentisch mit dem rücksicherbaren Sicherungs-Download)
  assert.equal(execFileSync("unzip",["-p",file,"einfo_core.dump"],{encoding:"utf8"}),"PGDMP-core");
  assert.equal(execFileSync("unzip",["-p",file,"einfo_config.dump"],{encoding:"utf8"}),"PGDMP-config");
  const info=JSON.parse(execFileSync("unzip",["-p",file,"archiv-info.json"],{encoding:"utf8"}));
  assert.equal(info.dumps.find(d=>d.entry==="einfo_core.dump").sha256,sha(Buffer.from("PGDMP-core")));
});

test("Archiv-Paket bei aktivem Stab abgelehnt, ohne Sicherungsauftrag",async()=>{
  const {packages,started}=await fixture({stab:true});
  await assert.rejects(packages.create("admin"),e=>e.status===409&&/Stabsende/.test(e.message));
  assert.equal(started.length,0);
  await assert.rejects(packages.openDownload("../x"),e=>e.status===400);
});

test("Archiv-Journale: ETB, Übersicht und Meldungshistorie mit Einsatztitel",async()=>{
  const calls=[];
  const exportArchive=createArchiveJournalExport({dataDir:"/x",etb:{},domain:{},
    download:async(_d,id)=>{calls.push(id);return {body:Buffer.from(id),context:id==="etb"?{einsatztitel:"Normalbetrieb"}:undefined};},
    xlsx:async csv=>Buffer.from("X"+csv)});
  const r=await exportArchive();
  assert.deepEqual(calls,["etb","geschaeftsbuch","meldungsverlauf"]);
  assert.equal(r.title,"Normalbetrieb");
  assert.deepEqual(Object.keys(r.files).sort(),["Einsatztagebuch.csv","Einsatztagebuch.xlsx","Geschaeftsbuch_Meldungshistorie.csv",
    "Geschaeftsbuch_Meldungshistorie.xlsx","Geschaeftsbuch_Uebersicht.csv","Geschaeftsbuch_Uebersicht.xlsx"]);
});
