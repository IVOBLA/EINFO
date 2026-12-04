import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {readBackupStabStatus,checkBackupPressure,PRESSURE_REL} from "../services/backupPressure.mjs";
test("Stab transition and protected operational pressure prevent backup start",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"backup-pressure-"));
  try{
    await fs.mkdir(path.join(dir,"conf"));await fs.writeFile(path.join(dir,"conf","stab_status.json"),'{"active":false}');
    assert.equal((await readBackupStabStatus(dir)).active,false);
    await fs.writeFile(path.join(dir,"conf","stab_start_pending.json"),"{}");
    assert.equal((await readBackupStabStatus(dir)).active,null);
    await fs.writeFile(path.join(dir,PRESSURE_REL),JSON.stringify({at:Date.now(),count:30,httpP95:9999,errorRate:0,eventLoopP99:5}));
    await assert.rejects(checkBackupPressure(dir),{code:"EINFO_BACKUP_DEFERRED"});
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test("Core backup status accepts only a verified authoritative reply and fails closed",async()=>{
  const {readCoreBackupStatus}=await import("../services/backupPressure.mjs");
  assert.equal((await readCoreBackupStatus({read:async()=>({active:true,scenarioId:"exercise"})})).active,true);
  assert.equal((await readCoreBackupStatus({read:async()=>{throw Error("DB unavailable");}})).active,null);
  const env={EINFO_BACKUP_STATUS_TOKEN:"read-only",EINFO_BACKUP_STATUS_PORT:"4321"};
  const status=await readCoreBackupStatus({read:null,env,fetchImpl:async(url,options)=>{
    assert.equal(url,"http://127.0.0.1:4321/api/internal/backup-status");
    assert.deepEqual(options.headers,{"X-EINFO-Backup-Status":"read-only"});
    assert.equal(options.redirect,"error");
    return {ok:true,json:async()=>({active:false})};
  }});
  assert.equal(status.active,false);
  assert.equal((await readCoreBackupStatus({read:null,env,fetchImpl:async()=>({ok:false,status:503})})).active,null);
});
