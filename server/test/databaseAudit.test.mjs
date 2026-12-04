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

test("A later unrelated audit retries pending correlations; restore forces full replay",async(t)=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"audit-pending-"));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const records=new Map();
  let available=false,calls=0,failAt=Infinity;
  const query=async(sql,params)=>{
    if(!available||calls>=failAt)throw Error("offline");
    assert.match(sql,/ON CONFLICT/);
    calls++;
    records.set(params.slice(2).join(":"),params);
  };
  const audit=createDatabaseAudit(root,{query});
  const other=createDatabaseAudit(root,{query});
  const a=audit.newId(),b=other.newId(),c=audit.newId();
  await audit.event({id:a,action:"backup",target:"core",result:"start"});
  await audit.event({id:a,action:"backup",target:"core",result:"completed"});
  assert.equal(records.size,0);
  available=true;
  await other.event({id:b,action:"backup",target:"geo",result:"start"});
  assert.equal(records.size,3);
  await Promise.all([
    audit.event({id:c,action:"package",target:"system",result:"start"}),
    other.event({id:b,action:"backup",target:"geo",result:"completed"}),
  ]);
  assert.equal(records.size,5);
  const before=calls;
  await other.event({id:b,action:"backup",target:"geo",result:"completed"});
  assert.equal(calls,before); // no repeated SQL for already delivered records
  records.clear(); // Config replacement; connection drops mid-replay
  failAt=calls+2;
  await assert.rejects(audit.replay(),/offline/);
  assert.equal(records.size,2);
  failAt=Infinity;
  await other.event({id:c,action:"package",target:"system",result:"completed"});
  assert.equal(records.size,6);
});

test("A damaged retained record is reported but does not block unrelated valid audit events",async(t)=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"audit-damaged-"));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const directory=path.join(root,"conf","backup-audit");
  await fs.mkdir(directory,{recursive:true,mode:0o700});
  await fs.writeFile(path.join(directory,"00000000-0000-0000-0000-000000000000-backup-start.json"),"{",{mode:0o600});
  const rows=[];
  const audit=createDatabaseAudit(root,{query:async(sql,params)=>rows.push(params)});
  await audit.event({id:audit.newId(),action:"backup",target:"core",result:"start"});
  assert.equal(rows.length,1);
  await assert.rejects(audit.replay(),/Ungültiger Audit-Datensatz/);
  assert.equal(rows.length,2);
  assert.equal((await fs.readdir(directory)).length,2);
});
