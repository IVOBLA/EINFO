import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { randomUUID, createHash } from "node:crypto";
import { Readable } from "node:stream";
import { createOperationalPayloads } from "../services/operationalPayloads.mjs";

const source = bytes => Readable.from([Buffer.from(bytes)]);
async function fixture(t, options={}) {
  const dataDir = await fs.mkdtemp(path.join(process.env.EINFO_TEST_TMPDIR || os.tmpdir(),"einfo-payload-"));
  t.after(()=>fs.rm(dataDir,{recursive:true,force:true}));
  const rows = [], pins = new Set(), queries=[];
  const scenarioId = "scenario_test", parent = {kind:"task",id:randomUUID()};
  let failInsert = false;
  const db = {query:async(sql,p)=>{
    queries.push({sql,p});
    assert.doesNotMatch(sql,/SELECT\s+(?:[a-z]\.)?\*|RETURNING\s+\*/i);
    if(sql.includes("pg_advisory_xact_lock")) return {rows:[]};
    if(sql.includes("SELECT DISTINCT ON(storage_key)")){
      const latest=new Map();
      for(const r of rows.filter(r=>r.scenario_id===p[0]&&r.task_id===p[1]).sort((a,b)=>Number(a.version)-Number(b.version)))latest.set(r.storage_key,r);
      return {rows:[...latest.values()].filter(r=>r.state==="published")};
    }
    if(sql.includes("FROM public.attachment_references WHERE scenario_id=$1 AND id=$2"))return {rows:rows.filter(r=>r.scenario_id===p[0]&&r.id===p[1])};
    if(sql.startsWith("UPDATE public.attachment_references SET state=")){
      rows.find(r=>r.id===p[0]&&r.scenario_id===p[1]).state="delete_pending";return {rowCount:1};
    }
    if(sql.includes("WHERE id=ANY($1::uuid[])"))return {rows:rows.filter(r=>p[0].includes(r.id))};
    if(sql.includes("FROM public.attachment_references WHERE id=$1")) return {rows:rows.filter(r=>r.id===p[0]&&(p[1]===undefined||r.scenario_id===p[1])&&(!sql.includes("state='published'")||r.state==="published"))};
    if(sql.includes("FROM public.attachment_references WHERE storage_key=")) return {rows:rows.filter(r=>r.storage_key===p[0]).sort((a,b)=>Number(b.version)-Number(a.version)).slice(0,1)};
    if(sql.startsWith("INSERT INTO public.attachment_references")) {
      if(failInsert)throw Error("SQL unavailable");
      const [id,scenario_id,storage_key,version,sha256,byte_count,original_name,protocol_id,incident_id,task_id]=p;
      const row={id,scenario_id,storage_key,version:String(version),sha256,byte_count:String(byte_count),original_name,protocol_id,incident_id,task_id,mailbox_message_id:null,state:"published"};
      rows.push(row);
      return {rows:[row]};
    }
    if(sql.startsWith("SELECT 1 FROM public.attachment_backup_sets")) return {rowCount:pins.has(p[0])?1:0};
    if(sql.startsWith("SELECT 1 FROM public.scenarios")) return {rowCount:p[0]===scenarioId?1:0};
    if(sql.startsWith("INSERT INTO public.attachment_backup_sets")){pins.add(p[0]);return {rowCount:1};}
    if(sql.includes("WITH pinned AS")){return {rows:rows.filter(r=>r.scenario_id===p[1])};}
    assert.fail("unexpected SQL: "+sql);
  }};
  const svc=createOperationalPayloads({dataDir,transaction:fn=>fn(db),...options});
  const publish=(bytes,extra={})=>svc.publish({scenarioId,parent,originalName:"Lageplan.pdf",source:source(bytes),requestId:randomUUID(),...extra});
  return {svc,publish,dataDir,scenarioId,parent,rows,queries,setFail:(value=true)=>{failInsert=value;}};
}
const filePath=(dir,ref)=>path.join(dir,ref.storage_key,ref.version+"-"+ref.id);

test("immutable revisions, parent/scenario separation and verified reads",async t=>{
  const {svc,publish,dataDir,scenarioId,parent}=await fixture(t);
  const first=await publish("Original");
  const second=await publish("Revision",{previousId:first.id});
  assert.equal(first.version,1);
  assert.equal(second.version,2);
  assert.equal(first.storage_key,second.storage_key);
  assert.notEqual(first.id,second.id);
  assert.equal(first.sha256,createHash("sha256").update("Original").digest("hex"));
  assert.equal(await fs.readFile(filePath(dataDir,first),"utf8"),"Original");
  assert.equal(await fs.readFile(filePath(dataDir,second),"utf8"),"Revision");
  await assert.rejects(publish("stale",{previousId:first.id}),{status:409});
  await assert.rejects(publish("other",{previousId:second.id,parent:{kind:"task",id:randomUUID()}}),{status:404});
  await assert.rejects(svc.openVerified({scenarioId:"other",parent,id:first.id}),{status:404});
  await assert.rejects(svc.openVerified({scenarioId,parent:{kind:"incident",id:parent.id},id:first.id}),{status:404});
  const opened=await svc.openVerified({scenarioId,parent,id:first.id});
  try{
    const chunks=[];
    for await(const chunk of opened.handle.createReadStream({start:0,autoClose:false}))chunks.push(chunk);
    assert.equal(Buffer.concat(chunks).toString(),"Original");
  }finally{await opened.handle.close();}
  const manifest=await svc.pinScenario({scenarioId,backupId:randomUUID(),expiresAt:new Date(Date.now()+60_000)});
  assert.deepEqual(manifest.map(r=>r.id),[first.id,second.id]);
  assert.equal(manifest[0].relativePath,first.storage_key+"/1-"+first.id);
});
test("bounds, malformed identity, unsafe names and symlink roots rejected",async t=>{
  const {publish,dataDir,rows}=await fixture(t,{maxBytes:5});
  await assert.rejects(publish("123456"),{status:413});
  await assert.rejects(publish("x",{originalName:"../escape"}),{status:400});
  await assert.rejects(publish("x",{parent:{kind:"task",id:"../../etc"}}),{status:400});
  assert.deepEqual(rows,[]);
  assert.deepEqual(await fs.readdir(path.join(dataDir,"operational-payloads",".staging")),[]);
  await fs.rm(path.join(dataDir,"operational-payloads"),{recursive:true});
  const elsewhere=path.join(dataDir,"elsewhere");
  await fs.mkdir(elsewhere);
  await fs.symlink(elsewhere,path.join(dataDir,"operational-payloads"),"dir");
  await assert.rejects(publish("x"),{status:503});
  assert.deepEqual(await fs.readdir(elsewhere),[]);
});
test("same-size corruption, symlink swap and unpublished refs fail closed",async t=>{
  const {svc,publish,dataDir,scenarioId,parent,rows}=await fixture(t);
  const ref=await publish("hello");
  const file=filePath(dataDir,ref);
  await fs.chmod(file,0o600);
  await fs.writeFile(file,"world");
  await assert.rejects(svc.openVerified({scenarioId,parent,id:ref.id}),{status:503});
  await fs.unlink(file);
  await fs.symlink(path.join(dataDir,"absent"),file);
  await assert.rejects(svc.openVerified({scenarioId,parent,id:ref.id}));
  rows[0].state="pending";
  await assert.rejects(svc.openVerified({scenarioId,parent,id:ref.id}),{status:404});
});
test("ambiguous SQL failure preserves bytes but not visibility; staging is cleaned",async t=>{
  const {publish,dataDir,rows,setFail}=await fixture(t);
  setFail();
  await assert.rejects(publish("not-yet-visible"),/SQL unavailable/);
  assert.deepEqual(rows,[]);
  const root=path.join(dataDir,"operational-payloads");
  assert.deepEqual(await fs.readdir(path.join(root,".staging")),[]);
  const [logical]= (await fs.readdir(root)).filter(x=>x!==".staging");
  const [payload]=await fs.readdir(path.join(root,logical));
  assert.equal(await fs.readFile(path.join(root,logical,payload),"utf8"),"not-yet-visible");
});
test("pin IDs cannot be reused for a different snapshot; invalid expiration rejected",async t=>{
  const {svc,publish,scenarioId}=await fixture(t);
  await publish("one");
  const backupId=randomUUID(), expiresAt=new Date(Date.now()+60_000);
  const snapshot=await svc.pinScenario({scenarioId,backupId,expiresAt});
  await publish("two");
  assert.equal(snapshot.length,1);
  await assert.rejects(svc.pinScenario({scenarioId,backupId,expiresAt}),{status:409});
  await assert.rejects(svc.pinScenario({scenarioId,backupId:randomUUID(),expiresAt:new Date(0)}),{status:400});
});

test("request IDs are idempotent and a failed SQL commit can reuse verified orphan bytes",async t=>{
  const {publish,rows,setFail}=await fixture(t);
  const requestId=randomUUID();
  setFail();
  await assert.rejects(publish("retry me",{requestId}),/SQL unavailable/);
  setFail(false);
  const first=await publish("retry me",{requestId});
  assert.equal(first.id,requestId);
  assert.deepEqual(await publish("retry me",{requestId}),first);
  await assert.rejects(publish("different",{requestId}),{status:409});
  const secondId=randomUUID();
  const second=await publish("next",{previousId:first.id,requestId:secondId});
  const third=await publish("latest",{previousId:second.id});
  assert.equal(third.version,3);
  assert.equal((await publish("next",{previousId:first.id,requestId:secondId})).id,second.id);
  assert.equal(rows.length,3);
});

test("logical deletion never reveals a previous version or destroys backup bytes",async t=>{
  const {svc,publish,dataDir,scenarioId,parent}=await fixture(t);
  const first=await publish("one");
  const latest=await publish("two",{previousId:first.id});
  assert.deepEqual((await svc.list({scenarioId,parent})).map(r=>r.id),[latest.id]);
  await assert.rejects(svc.remove({scenarioId,parent,id:first.id}),{status:409});
  assert.deepEqual(await svc.remove({scenarioId,parent,id:latest.id}),{removed:true});
  assert.deepEqual(await svc.remove({scenarioId,parent,id:latest.id}),{removed:false});
  assert.deepEqual(await svc.list({scenarioId,parent}),[]);
  await assert.rejects(svc.openVerified({scenarioId,parent,id:latest.id}),{status:404});
  assert.equal(await fs.readFile(filePath(dataDir,latest),"utf8"),"two");
  const manifest=await svc.pinScenario({scenarioId,backupId:randomUUID(),expiresAt:new Date(Date.now()+60_000)});
  assert.deepEqual(manifest.map(r=>r.id),[first.id,latest.id]);
});

test("upload and prior revision IDs use one batched SQL read; latest is rechecked after locking",async t=>{
  const {publish,queries}=await fixture(t);
  const first=await publish("old");
  queries.length=0;
  const requestId=randomUUID();
  await publish("new",{previousId:first.id,requestId});
  const reads=queries.filter(q=>q.sql.includes("FROM public.attachment_references"));
  assert.equal(reads.length,2);
  assert.match(reads[0].sql,/WHERE id=ANY\(\$1::uuid\[\]\)/);
  assert.deepEqual(reads[0].p,[[requestId,first.id]]);
  assert.match(reads[1].sql,/WHERE storage_key=\$1 ORDER BY version DESC LIMIT 1/);
  assert.ok(queries.findIndex(q=>q.sql.includes("71356"))<queries.indexOf(reads[1]));
});
