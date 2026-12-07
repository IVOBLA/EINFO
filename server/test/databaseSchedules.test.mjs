import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {sanitizeDatabaseSchedules,createDatabaseSchedules} from "../services/databaseSchedules.mjs";
import {alignBackupSchedule} from "../services/backupCalendar.mjs";
import {setStabStatus} from "../utils/stabStatus.mjs";
const testConfigStore=()=>{
  let value=sanitizeDatabaseSchedules();
  return {get:async()=>structuredClone(value),update:async fn=>value=fn(value)};
};
test("independent schedule persistence and strict automatic target allowlist",async()=>{
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-schedules-"));
  let now=Date.parse("2026-12-03T14:00:00Z"),next=0;
  const all=[],sent=[];
  const jobs={list:async()=>all,start:async(target,kind)=>{
    const job={id:String(++next),target,kind,status:"completed",manifest:{completedAt:new Date(now).toISOString()}};
    all.unshift(job);return job;},wait:async id=>all.find(j=>j.id===id),rotate:async()=>{}};
  const configStore=testConfigStore();
  const create=()=>createDatabaseSchedules({dataDir,configStore,jobs,sendExternal:async id=>sent.push(id),clock:()=>now,reserve:()=>()=>{}});
  try{
    assert.throws(()=>sanitizeDatabaseSchedules({"geo:internal":{enabled:true}}),{status:400});
    assert.throws(()=>sanitizeDatabaseSchedules({"webplaces:external":{enabled:true}}),{status:400});
    await setStabStatus(dataDir,false);
    const service=create();
    const config=sanitizeDatabaseSchedules({"core:internal":{normalMinutes:30},"core:external":{enabled:true,normalMinutes:60},"config:internal":{enabled:false},"system:internal":{enabled:false}});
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
    // Operative Core-Sicherung wird im Stabsbetrieb nicht verschoben, Config schon.
    await service.saveConfig(sanitizeDatabaseSchedules({...config,"config:internal":{enabled:true,normalMinutes:30}}));
    await setStabStatus(dataDir,true);now+=65*60000;
    for(let i=0;i<4;i++)await service.tick();
    state=await service.getState();
    assert.equal(all.filter(j=>j.target==="config").length,0);
    assert.equal(state.state["config:internal"].status,"deferred");
    assert.equal(state.state["core:internal"].status,"completed");
    assert.equal(state.state["core:internal"].lastSuccess.jobId,"3");
  }finally{await fs.rm(dataDir,{recursive:true,force:true});}
});

test("external retry retains the selected artifact; later schedules never transfer an older data snapshot",async(t)=>{
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-schedules-retry-"));
  t.after(()=>fs.rm(dataDir,{recursive:true,force:true}));
  let now=Date.parse("2026-12-03T14:00:00Z"),count=0,fail=true;
  const makeJob=(id,at)=>({id,target:"core",kind:"scheduled-internal",status:"completed",manifest:{completedAt:new Date(at).toISOString()}});
  const all=[makeJob("new",now-500),makeJob("old",now-30_000)],sent=[];
  const jobs={list:async()=>all,start:async(target,kind)=>{
    const job={...makeJob("created-"+(++count),now),target,kind};all.unshift(job);return job;
  },wait:async id=>all.find(j=>j.id===id)};
  const configStore=testConfigStore();
  const create=()=>createDatabaseSchedules({dataDir,configStore,jobs,sendExternal:async id=>{
    sent.push(id);if(fail)throw Error("temporarily unavailable");
  },clock:()=>now,reserve:()=>()=>{}});
  await setStabStatus(dataDir,false);
  const service=create();
  await service.saveConfig(sanitizeDatabaseSchedules({"core:internal":{enabled:false},"core:external":{enabled:true,normalMinutes:60,onEnd:true},"config:internal":{enabled:false},"system:internal":{enabled:false}}));
  await service.tick();
  assert.equal((await service.getState()).state["core:external"].jobId,"new");
  now+=61_000;all.unshift(makeJob("newer",now-1000));fail=false;
  await create().tick();
  assert.deepEqual(sent,["new","new"]);assert.equal(count,0);
  // A lifecycle-triggered job is due before the time interval. All
  // previous artifacts are still fresh; only a newer data time qualifies.
  const trigger=async()=>{now+=1000;await fs.writeFile(path.join(dataDir,"conf","stab_status.json"),JSON.stringify({active:false,endedAt:new Date(now).toISOString()}));};
  await trigger();await service.tick();
  assert.equal(sent[2],"newer");
  await trigger();await service.tick();
  assert.equal(sent[3],"created-1");
  assert.equal(count,1);
});

test("a scheduled internal system package only succeeds after its checksum is verified",async(t)=>{
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-schedules-package-"));
  t.after(()=>fs.rm(dataDir,{recursive:true,force:true}));
  await setStabStatus(dataDir,false);
  let now=Date.parse("2026-12-03T14:00:00Z"),valid=false,locked=false,verified=0;
  const packages={list:async()=>[{id:"system",type:"system",status:"completed",completedAt:new Date(now-1000).toISOString()}],
    openDownload:async id=>{assert.equal(id,"system");assert.equal(locked,true);verified++;if(!valid)throw Error("bad checksum");}};
  const reserve=()=>{assert.equal(locked,false);locked=true;return()=>{locked=false;}};
  const service=createDatabaseSchedules({dataDir,configStore:testConfigStore(),packages,clock:()=>now,reserve});
  await service.saveConfig(sanitizeDatabaseSchedules({"core:internal":{enabled:false},"config:internal":{enabled:false},"system:internal":{enabled:true,normalMinutes:30}}));
  await service.tick();
  let state=(await service.getState()).state["system:internal"];
  assert.equal(state.status,"failed");assert.equal(state.lastSuccess,undefined);assert.equal(locked,false);
  now+=61_000;valid=true;await service.tick();
  state=(await service.getState()).state["system:internal"];
  assert.equal(state.status,"completed");assert.equal(state.lastSuccess.jobId,"system");assert.equal(verified,2);assert.equal(locked,false);
});

test("fixed daily and weekly jobs use the next calendar date despite a late completion or DST",async(t)=>{
  const last=new Date(2026,11,4,2,0,15).getTime();
  for(const days of [1,7]){
    assert.equal(alignBackupSchedule(last+days*86400000,days*1440,"02:00",false,last),
      new Date(2026,11,4+days,2).getTime());
  }
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-schedules-daily-"));
  t.after(()=>fs.rm(dataDir,{recursive:true,force:true}));
  await setStabStatus(dataDir,false);
  const service=createDatabaseSchedules({dataDir,configStore:testConfigStore(),clock:()=>last,reserve:()=>()=>{}});
  const config=sanitizeDatabaseSchedules({"core:internal":{normalMinutes:1440},"core:external":{enabled:true,normalMinutes:1440}});
  await service.saveConfig(config);
  const file=path.join(dataDir,"conf","database-backup-runtime-state.json");
  const value={state:{}};
  for(const k of ["core:internal","core:external"])value.state[k]={lastSuccess:{at:new Date(last).toISOString()}};
  await fs.writeFile(file,JSON.stringify(value));
  const state=await service.getState();
  for(const k of ["core:internal","core:external"])assert.equal(state.next[k],new Date(2026,11,5,2).toISOString());
  const beforeDST=new Date(2026,2,28,3,0,15).getTime();
  assert.equal(alignBackupSchedule(beforeDST+86400000,1440,"03:00",false,beforeDST),new Date(2026,2,29,3).getTime());
});

test("DB outage or old schedule file cannot start automatic backups",async t=>{
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-schedules-offline-"));
  t.after(()=>fs.rm(dataDir,{recursive:true,force:true}));
  await setStabStatus(dataDir,false);
  const config=sanitizeDatabaseSchedules();
  await fs.writeFile(path.join(dataDir,"conf","database-backup-schedule.json"),JSON.stringify({config,state:{}}));
  const service=createDatabaseSchedules({dataDir,configStore:{get:async()=>{throw Object.assign(Error("DB offline"),{status:503});}},
    jobs:{list:async()=>assert.fail("backup must not start")},reserve:()=>()=>{}});
  await assert.rejects(service.tick(),{status:503});
  await assert.rejects(service.getState(),{status:503});
  await assert.rejects(fs.stat(path.join(dataDir,"conf","database-backup-runtime-state.json")),{code:"ENOENT"});
});

test("master switches suspend independent schedules without changing their saved settings",async t=>{
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-schedule-masters-"));
  t.after(()=>fs.rm(dataDir,{recursive:true,force:true}));
  await setStabStatus(dataDir,false);
  const runs=[],sent=[];
  const jobs={list:async()=>runs,start:async(target,kind)=>{
    const job={id:String(runs.length+1),target,kind,status:"completed",manifest:{completedAt:new Date().toISOString()}};
    runs.push(job);return job;
  },wait:async id=>runs.find(job=>job.id===id)};
  const policy={autoInternal:false,autoExternal:false};
  const svc=createDatabaseSchedules({dataDir,jobs,configStore:testConfigStore(),automaticPolicy:async()=>policy,
    sendExternal:async id=>sent.push(id),reserve:()=>()=>{}});
  const config=sanitizeDatabaseSchedules({"core:external":{enabled:true,normalMinutes:55},
    "config:internal":{enabled:false},"system:internal":{enabled:false}});
  const suspended=await svc.saveConfig(config);
  for(const name of ["core:internal","core:external"])assert.equal(suspended.next[name],null);
  await svc.tick();
  assert.equal(runs.length,0);
  policy.autoExternal=true;
  await svc.tick();
  assert.equal(runs[0].kind,"scheduled-external");
  assert.deepEqual(sent,["1"]);
  assert.deepEqual((await svc.getState()).config,config);
  assert.equal((await svc.getState()).next["core:internal"],null);
});
