import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {createHash,randomUUID} from "node:crypto";
import {createDatabaseBackupJobs} from "../services/databaseBackupJobs.mjs";
import {runProtectedRemoteDelete,remoteBackupNames,REMOTE_BACKUP_NAME,createDatabaseExternal} from "../services/databaseExternal.mjs";
import {setStabStatus} from "../utils/stabStatus.mjs";
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

test("lokales Löschen einer DB-Sicherung: auch bei aktivem Stab, nicht während Lauf/Übertragung, mit Audit",async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-backup-delete-"));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  await setStabStatus(dir,true,{scenarioId:"x"});
  const audits=[];let gate;
  const jobs=createDatabaseBackupJobs({dataDir:dir,reserve:()=>()=>{},audit:{event:async e=>{audits.push(e);}},
    resolveTarget:(target,kind)=>({target,kind,database:"einfo_"+target,installationId:"test"}),
    runWorker:async({cfg,dir:d})=>{await gate;const b=Buffer.from("PGDMP");await fs.writeFile(path.join(d,"database.dump"),b);
      return {...cfg,bytes:b.length,sha256:createHash("sha256").update(b).digest("hex")};}});
  let open;gate=new Promise(r=>{open=r;});
  const job=await jobs.start("core","manual");
  await assert.rejects(jobs.remove(job.id),{status:409});
  open();
  for(let n=0;n<100&&(await jobs.read(job.id)).status==="running";n++)await sleep(10);
  await jobs.externalState(job.id,{status:"running",at:new Date().toISOString()});
  await assert.rejects(jobs.remove(job.id),/Übertragung/);
  await jobs.externalState(job.id,{status:"completed",at:new Date().toISOString()});
  assert.deepEqual(await jobs.remove(job.id,"admin"),{ok:true,id:job.id});
  assert.equal((await jobs.list()).some(j=>j.id===job.id),false);
  await assert.rejects(fs.access(path.join(dir,"backups","database",job.id)));
  assert.ok(audits.some(e=>e.action==="delete"&&e.result==="completed"&&e.target==="core"));
  await assert.rejects(jobs.remove("../x"));
});

test("externe Dateinamen: nur eigene, streng geprüfte Namen für manuelle und geplante Übertragungen",()=>{
  const id=randomUUID();
  const names=remoteBackupNames("core",id);
  assert.deepEqual(names,["manual","scheduled-external"].flatMap(k=>[".dump.gpg",".journals.tar.gpg",".json",".dump",".journals.tar",".plain.json"].map(x=>"einfo-"+k+"-core-"+id+x)));
  assert.ok(remoteBackupNames("files",id)[0].endsWith(".tar.gz.gpg"));
  assert.ok(remoteBackupNames("package-system",id)[0].endsWith(".tar.gpg"));
  for(const n of [...names,...remoteBackupNames("files",id)])assert.match(n,REMOTE_BACKUP_NAME);
  for(const bad of ["einfo-manual-core-"+id+".dump.gpg; rm -rf /","*.json","einfo-manual-core-../x.json","einfo-other-core-"+id+".json"])
    assert.doesNotMatch(bad,REMOTE_BACKUP_NAME);
  assert.throws(()=>remoteBackupNames("core","x; rm"),{status:400});
  assert.throws(()=>remoteBackupNames("Core;",id),{status:400});
});

test("externes Löschen über den Transfer-Worker: vorhandene Dateien weg, Manifest zuletzt, Fremdes bleibt",async t=>{
  if(process.platform==="win32")return t.skip();
  const base=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-remote-delete-"));
  t.after(()=>fs.rm(base,{recursive:true,force:true}));
  const bin=path.join(base,"bin"),remote=path.join(base,"remote"),data=path.join(base,"data"),log=path.join(base,"ssh.log");
  await fs.mkdir(bin);await fs.mkdir(remote);await fs.mkdir(path.join(data,"conf"),{recursive:true});
  await fs.writeFile(path.join(data,"conf","backup_known_hosts"),"");
  // Fake-ssh: führt das übergebene Kommando lokal aus und protokolliert es.
  await fs.writeFile(path.join(bin,"ssh"),'#!/bin/sh\nfor last; do :; done\nprintf "%s\\n" "$last" >> "'+log+'"\nexec sh -c "$last"\n',{mode:0o755});
  const id=randomUUID(),names=remoteBackupNames("core",id);
  for(const n of names.slice(0,6))await fs.writeFile(path.join(remote,n),"x");
  await fs.writeFile(path.join(remote,"einfo-scheduled-external-core-"+randomUUID()+".json"),"andere");
  const config={enabled:true,host:"nas",port:22,user:"backup",keyFile:"/nonexistent/id",remoteDir:remote};
  const env={...process.env,PATH:bin+":"+process.env.PATH};
  const result=await runProtectedRemoteDelete({dataDir:data,config,names,env});
  assert.deepEqual(result.removed,[names[0],names[1],names[3],names[4],names[2],names[5]]);
  assert.equal(result.removed.at(-1).endsWith(".json"),true);
  assert.equal((await fs.readdir(remote)).length,1);
  const commands=await fs.readFile(log,"utf8");
  assert.doesNotMatch(commands,/\*/);
  await assert.rejects(runProtectedRemoteDelete({dataDir:data,config,names:["../../etc/passwd"],env}),{status:400});
  await assert.rejects(runProtectedRemoteDelete({dataDir:data,config:{...config,remoteDir:"/x;rm"},names,env}),{status:503});
});

test("sendExternal.remove: Paketnamen, Audit und Sperre während laufender Übertragung",async()=>{
  const id=randomUUID(),calls=[],audits=[];
  let state={status:"completed",type:"system",external:{status:"running"}};
  const remove=createDatabaseExternal({dataDir:os.tmpdir(),jobs:{read:async()=>state,externalState:async(_id,external)=>{state={...state,external};}},reserve:()=>()=>{},packageMode:true,
    loadConfig:async()=>({external:{enabled:true}}),audit:{newId:()=>"a",event:async e=>{audits.push(e);}}}).remove;
  await assert.rejects(remove(id),{status:409});
  state={...state,external:{status:"completed"}};
  const r=await remove(id,"admin",{remove:async o=>{calls.push(o.names);return {ok:true,removed:[o.names[3]]};}});
  assert.equal(r.ok,true);
  assert.ok(calls[0].every(n=>n.includes("-package-system-"+id)));
  assert.deepEqual(audits.map(a=>[a.action,a.target,a.result]),[["delete","system","completed"]]);
  assert.equal(state.external.status,"deleted");
});

test("Externe Löschung hält Reservierung bis einschließlich Statusaktualisierung",async()=>{
  const id=randomUUID();let held=false,releaseRemove,markStatus;
  const entered=new Promise(r=>{releaseRemove=r;});
  let unblockRemote;const remoteGate=new Promise(r=>{unblockRemote=r;});
  const marking=new Promise(r=>{markStatus=r;});
  let unblockStatus;const statusGate=new Promise(r=>{unblockStatus=r;});
  const reserve=()=>{if(held)throw Object.assign(Error("Reserviert"),{status:409});held=true;return()=>{held=false;};};
  const jobs={read:async()=>({status:"completed",target:"core",external:{status:"completed"}}),
    externalState:async(_id,receipt)=>{assert.equal(held,true);assert.equal(receipt.status,"deleted");markStatus();await statusGate;}};
  const send=createDatabaseExternal({dataDir:os.tmpdir(),jobs,reserve,loadConfig:async()=>({external:{enabled:true}})});
  const deleting=send.remove(id,"admin",{remove:async()=>{releaseRemove();await remoteGate;return {ok:true,removed:[]};}});
  try{
    await entered;
    await assert.rejects(send(id),{status:409});
    unblockRemote();await marking;
    await assert.rejects(send(id),{status:409});
  }finally{unblockRemote();unblockStatus();await deleting;}
  assert.equal(held,false);
  await assert.rejects(send.remove(id,"admin",{remove:async()=>{throw Error("SSH fehlgeschlagen");}}),/SSH fehlgeschlagen/);
  assert.equal(held,false);
});
