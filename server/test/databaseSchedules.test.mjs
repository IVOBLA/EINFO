import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {sanitizeDatabaseSchedules,createDatabaseSchedules} from "../services/databaseSchedules.mjs";
import {setStabStatus} from "../utils/stabStatus.mjs";
test("independent schedule persistence and strict automatic target allowlist",async()=>{
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-schedules-"));
  let now=Date.parse("2026-12-03T14:00:00Z"),next=0;
  const all=[],sent=[];
  const jobs={list:async()=>all,start:async(target,kind)=>{
    const job={id:String(++next),target,kind,status:"completed",manifest:{completedAt:new Date(now).toISOString()}};
    all.unshift(job);return job;},wait:async id=>all.find(j=>j.id===id),rotate:async()=>{}};
  const create=()=>createDatabaseSchedules({dataDir,jobs,sendExternal:async id=>sent.push(id),clock:()=>now,reserve:()=>()=>{}});
  try{
    assert.throws(()=>sanitizeDatabaseSchedules({"geo:internal":{enabled:true}}),{status:400});
    assert.throws(()=>sanitizeDatabaseSchedules({"webplaces:external":{enabled:true}}),{status:400});
    await setStabStatus(dataDir,false);
    const service=create();
    const config=sanitizeDatabaseSchedules({"core:internal":{normalMinutes:30},"core:external":{enabled:true,normalMinutes:60},"config:internal":{enabled:false}});
    await service.saveConfig(config);
    await service.tick();await service.tick();
    assert.equal(all.length,1);assert.deepEqual(sent,["1"]);
    let state=await create().getState();
    assert.equal(state.state["core:internal"].lastSuccess.jobId,"1");
    assert.equal(state.state["core:external"].lastSuccess.jobId,"1");
    now+=31*60000;await service.tick();
    state=await service.getState();
    assert.equal(state.state["core:internal"].lastSuccess.jobId,"2");
    assert.equal(state.state["core:external"].lastSuccess.jobId,"1");
    await setStabStatus(dataDir,true);now+=65*60000;await service.tick();
    assert.equal(all.length,2);
    assert.equal((await service.getState()).state["core:internal"].status,"deferred");
  }finally{await fs.rm(dataDir,{recursive:true,force:true});}
});
