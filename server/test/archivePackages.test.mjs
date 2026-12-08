import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {createArchivePackages,archiveFileName} from "../services/archivePackages.mjs";
import {createReadStream} from "node:fs";
import {createBackupService} from "../services/backupService.js";
import {verifyPayloadRows} from "../services/restorePayloadValidation.mjs";
import {createArchiveJournalExport} from "../utils/backupJournalExport.mjs";

const sha=b=>createHash("sha256").update(b).digest("hex");
async function fixture({stab=false,readStab,onWait,stageFiles,verifyFiles,tmpRoot=os.tmpdir()}={}){
  const dataDir=await fs.mkdtemp(path.join(tmpRoot,"einfo-archive-"));
  const dumpDir=path.join(dataDir,"backups","test-dumps");await fs.mkdir(dumpDir,{recursive:true});
  const dumps={},started=[];let reserved=0;
  const jobs={
    async start(target,kind){started.push([target,kind]);const id=["00000000-0000-4000-8000-00000000000"+started.length].join("");
      const body=Buffer.from("PGDMP-"+target);const file=path.join(dumpDir,target+".dump");await fs.writeFile(file,body);
      dumps[id]={id,target,status:"completed",file,manifest:{database:"einfo_"+target,bytes:body.length,sha256:sha(body),completedAt:"2026-12-07T07:00:00Z"}};
      return {id,target,status:"running"};},
    async wait(id){await onWait?.(dumps[id]);return dumps[id];},
    async openDownload(id){const d=dumps[id];return {file:d.file,manifest:d.manifest};},
  };
  const exportJournals=async()=>({title:"Hochwasser Gegendtal / Süd",files:Object.fromEntries(
    ["Einsatztagebuch","Geschaeftsbuch_Uebersicht","Geschaeftsbuch_Meldungshistorie"].flatMap(b=>[[b+".csv",Buffer.from(b+";csv")],[b+".xlsx",Buffer.from("PK"+b)]]))});
  const packages=createArchivePackages({dataDir,jobs,exportJournals,reserve:()=>{reserved++;return ()=>{reserved--;};},
    stageFiles:stageFiles|| (async({part})=>fs.writeFile(part,"test-file-archive")),verifyFiles:verifyFiles|| (async()=>{}),
    readStab:readStab|| (async()=>({active:stab,scenarioId:"scenario",generation:null})),now:()=>new Date("2026-12-07T07:30:00Z")});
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

test("Archiv-ZIP stellt referenzierte Dateien auf leerem Ersatzsystem wieder bereit",async t=>{
  const id="00000000-0000-4000-8000-000000000001";
  const storageId="00000000-0000-4000-8000-000000000002";
  const archiveId="00000000-0000-4000-8000-000000000003";
  const objectId="00000000-0000-4000-8000-000000000004";
  const attachment=Buffer.from("handwritten scan"),archive=Buffer.from("core archive"),object=Buffer.from("config document");
  const key="operational-payloads/"+storageId,archiveName="core-"+archiveId+".zip";
  const ref=(data,details)=>({ref:JSON.stringify({...details,bytes:String(data.length),sha256:sha(data)})});
  const core=[ref(attachment,{id,key,version:"1"}),ref(archive,{kind:"archive",id:archiveId,name:archiveName})];
  const config=[ref(object,{id:objectId})];
  const verify=async dataDir=>{
    await verifyPayloadRows({dataDir,role:"core",rows:core});
    await verifyPayloadRows({dataDir,role:"config",rows:config});
  };
  const {dataDir,packages}=await fixture({
    // The production backup intentionally rejects RAM filesystems.
    tmpRoot:process.cwd(),
    stageFiles:async({dataDir,stage,part,kind})=>createBackupService({dataDir,coreMode:true}).stageFileArchive({stage,part,kind}),
    verifyFiles:verify,
  });
  const replacement=await fs.mkdtemp(path.join(process.cwd(),"einfo-archive-target-"));
  t.after(()=>Promise.all([dataDir,replacement].map(dir=>fs.rm(dir,{recursive:true,force:true}))));
  for(const [rel,content] of [[key+"/1-"+id,attachment],["archive/operational-core/"+archiveName,archive],["files/.objects/"+objectId,object]]){
    const target=path.join(dataDir,rel);await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,content);
  }
  const meta=await packages.create("admin",{id:"scenario",generation:null});
  const {file}=await packages.openDownload(meta.id);
  const bytes=execFileSync("unzip",["-p",file,"files.tar.gz"]);
  const info=JSON.parse(execFileSync("unzip",["-p",file,"archiv-info.json"],{encoding:"utf8"}));
  assert.equal(info.files.sha256,sha(bytes));
  assert.equal(info.files.bytes,bytes.length);
  const upload=path.join(replacement,"upload.tar.gz");
  await fs.writeFile(upload,bytes);
  const target=path.join(replacement,"data");await fs.mkdir(target);
  await assert.rejects(verify(target),{status:409});
  const result=await createBackupService({dataDir:target,coreMode:true}).restoreUpload(createReadStream(upload),{contentLength:bytes.length});
  assert.equal(result.ok,true);
  assert.equal(result.restored,3);
  await verify(target);
});

test("Archiv-Paket verwirft veralteten Scope vor oder während der Dump-Erstellung",async t=>{
  for(const stage of ["before","core","config"]){
    let generation=stage==="before"?"new":"old";
    const {packages,started,dataDir,reserved}=await fixture({
      readStab:async()=>({active:false,scenarioId:"scenario",generation}),
      onWait:async job=>{if(job.target===stage)generation="new";},
    });
    t.after(()=>fs.rm(dataDir,{recursive:true,force:true}));
    await assert.rejects(packages.create("admin",{id:"scenario",generation:"old"}),{status:409});
    assert.equal(started.length,stage==="before"?0:stage==="core"?1:2);
    assert.deepEqual(await packages.list(),[]);
    assert.equal(reserved(),0);
  }
});
