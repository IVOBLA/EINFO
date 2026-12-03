import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {createDatabaseAudit} from "../services/databaseAudit.mjs";
test("Audit survives Config unavailable and replays idempotently after restore",async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"audit-"));
  try{
    let available=false;
    const records=new Map();
    const audit=createDatabaseAudit(root,{query:async(sql,params)=>{
      if(!available)throw Error("offline");
      assert.match(sql,/ON CONFLICT/);records.set(params.slice(2).join(":"),params);
    }});
    const id=audit.newId();
    await audit.event({id,action:"restore",target:"config",actor:"admin-id",result:"start"});
    assert.equal(records.size,0);
    available=true;
    await audit.event({id,action:"restore",target:"config",actor:"admin-id",result:"completed"});
    assert.equal(records.size,2);
    records.clear();
    await audit.replay();await audit.replay();
    assert.equal(records.size,2);
    const files=await fs.readdir(path.join(root,"conf","backup-audit"));assert.equal(files.length,2);
    for(const name of files)assert.equal((await fs.stat(path.join(root,"conf","backup-audit",name))).mode&0o777,0o600);
  }finally{await fs.rm(root,{recursive:true,force:true});}
});
