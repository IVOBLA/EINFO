import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {createHash} from "node:crypto";
import {createDatabaseBackupJobs} from "../services/databaseBackupJobs.mjs";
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
    await setStabStatus(dir,true,{scenarioId:"x"});
    await assert.rejects(jobs.start("core"),/Stabsbetrieb/);
    assert.equal(locked,false);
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
