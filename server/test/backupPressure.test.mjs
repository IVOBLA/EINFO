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
