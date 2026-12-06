import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {createHash} from "node:crypto";
import {createDatabaseBackupJobs,JOURNAL_FILES} from "../services/databaseBackupJobs.mjs";
import {setStabStatus} from "../utils/stabStatus.mjs";
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
test("database job returns immediately, shares the administrative reservation and only publishes complete dumps",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-backup-jobs-"));
  let locked=false,finish;
  const cfg=(target,kind)=>{if(target!=="core")throw new Error("invalid");return {target,kind,database:"einfo_core",installationId:"test"};};
  try{
    await setStabStatus(dir,false);
    const reserve=()=>{if(locked)throw new Error("busy");locked=true;return()=>{locked=false;};};
    const jobs=createDatabaseBackupJobs({dataDir:dir,reserve,resolveTarget:cfg,
      runWorker:async({cfg,dir})=>{
        await new Promise(resolve=>{finish=resolve;});
        const dump=Buffer.from("PGDMP-test");
        await fs.writeFile(path.join(dir,"database.dump"),dump);
        return {target:cfg.target,kind:cfg.kind,database:cfg.database,installationId:cfg.installationId,bytes:dump.length,
          sha256:createHash("sha256").update(dump).digest("hex")};
      }});
    const job=await jobs.start("core");
    assert.equal(job.status,"running");assert.equal(locked,true);
    await assert.rejects(jobs.start("core"),/busy/);
    await assert.rejects(jobs.start("einfo_core"),/invalid/);
    await assert.rejects(jobs.openDownload(job.id),/nicht vollständig/);
    finish();
    for(let i=0;i<100&&locked;i++)await sleep(10);
    assert.equal(locked,false);
    assert.equal((await jobs.read(job.id)).status,"completed");
    assert.match((await jobs.openDownload(job.id)).name,/^einfo-core-/);
    await fs.appendFile(path.join(dir,"backups","database",job.id,"database.dump"),"bad");
    await assert.rejects(jobs.openDownload(job.id),/beschädigt/);
    // Operative Core-Sicherung läuft auch im Stabsbetrieb (Vorgabe 06.12.2026).
    await setStabStatus(dir,true,{scenarioId:"x"});
    const active=await jobs.start("core");
    finish();
    for(let i=0;i<100&&locked;i++)await sleep(10);
    assert.equal(locked,false);
    assert.equal((await jobs.read(active.id)).status,"completed");
    await assert.rejects(jobs.openDownload(active.id),/Stabsbetrieb/); // Download bleibt Admin-Ruhezeit vorbehalten
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test("a completed and verified artifact is retained if the final audit write fails",async(t)=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-backup-audit-"));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  await setStabStatus(dir,false);
  let locked=false;
  const jobs=createDatabaseBackupJobs({dataDir:dir,reserve:()=>{locked=true;return()=>{locked=false;}},
    resolveTarget:(target,kind)=>({target,kind,database:"einfo_core",installationId:"test"}),
    audit:{event:async record=>{if(record.result==="completed")throw Error("audit disk error");}},
    runWorker:async({cfg,dir})=>{
      const bytes=Buffer.from("PGDMP-test");await fs.writeFile(path.join(dir,"database.dump"),bytes);
      return {...cfg,bytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")};
    }});
  const job=await jobs.start("core");
  for(let i=0;i<100&&locked;i++)await sleep(10);
  assert.equal(locked,false);
  const final=await jobs.read(job.id);
  assert.equal(final.status,"completed");assert.equal(final.auditIncomplete,true);
  assert.match((await jobs.openDownload(job.id)).name,/^einfo-core-/);
});

test("config backups still wait for an idle staff; core rotation runs during active staff work",async(t)=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-backup-policy-"));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  let started=0;
  const jobs=createDatabaseBackupJobs({dataDir:dir,reserve:()=>()=>{},
    resolveTarget:(target,kind)=>({target,kind,database:"einfo_"+target,installationId:"test"}),
    runWorker:async({cfg,dir})=>{started++;const bytes=Buffer.from("PGDMP-"+started);await fs.writeFile(path.join(dir,"database.dump"),bytes);
      return {...cfg,bytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")};}});
  await setStabStatus(dir,true,{scenarioId:"x"});
  await assert.rejects(jobs.start("config","scheduled-internal"),/Stabsbetrieb/);
  assert.equal(started,0);
  for(let i=0;i<3;i++){const job=await jobs.start("core","scheduled-internal");
    for(let n=0;n<100&&(await jobs.read(job.id)).status==="running";n++)await sleep(10);await sleep(5);}
  await jobs.rotate("core","scheduled-internal",1);
  assert.equal((await jobs.list()).filter(j=>j.target==="core").length,1);
});

test("core backups carry ETB and Geschäftsbuch as CSV and Excel; export errors do not invalidate the dump",async(t)=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-backup-journals-"));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  await setStabStatus(dir,true,{scenarioId:"x"});
  let broken=false;
  const files=Object.fromEntries(JOURNAL_FILES.map(name=>[name,Buffer.from("inhalt "+name)]));
  const jobs=createDatabaseBackupJobs({dataDir:dir,reserve:()=>()=>{},
    resolveTarget:(target,kind)=>({target,kind,database:"einfo_"+target,installationId:"test"}),
    exportJournals:async()=>{if(broken)throw Error("ETB offline /srv/secret");return files;},
    runWorker:async({cfg,dir})=>{const bytes=Buffer.from("PGDMP");await fs.writeFile(path.join(dir,"database.dump"),bytes);
      return {...cfg,bytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")};}});
  const done=async job=>{for(let n=0;n<100&&(await jobs.read(job.id)).status==="running";n++)await sleep(10);return jobs.read(job.id);};
  const ok=await done(await jobs.start("core","scheduled-internal"));
  assert.equal(ok.status,"completed");assert.equal(ok.journals.status,"completed");
  assert.deepEqual(ok.journals.files.map(f=>f.name),JOURNAL_FILES);
  for(const name of JOURNAL_FILES){
    const item=await jobs.openJournal(ok.id,name);
    assert.deepEqual(item.body,files[name]);assert.match(item.name,new RegExp(name.replace(".","\\.")+"$"));
  }
  await assert.rejects(jobs.openJournal(ok.id,"../job.json"),{status:404});
  await fs.appendFile(path.join(dir,"backups","database",ok.id,"journals","Geschaeftsbuch.csv"),"x");
  await assert.rejects(jobs.openJournal(ok.id,"Geschaeftsbuch.csv"),/beschädigt/);
  broken=true;
  const failed=await done(await jobs.start("core","scheduled-internal"));
  assert.equal(failed.status,"completed");
  assert.equal(failed.journals.status,"failed");
  assert.doesNotMatch(JSON.stringify(failed.journals),/srv|secret/);
  await assert.rejects(jobs.openJournal(failed.id,"Einsatztagebuch.csv"),{status:404});
});
