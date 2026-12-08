import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import {Duplex,PassThrough} from "node:stream";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {fileURLToPath} from "node:url";
import {createRestoreChannel,requestRestoreWorker,exchangeRestoreWorker,validateWorkerRequest} from "../services/restoreWorkerProtocol.mjs";

const base={operation:"replace",role:"core",target:"einfo_core",installationId:"12345678-1234-1234-1234-123456789abc",bytes:8,system:false};
test("restore worker accepts only fixed logical operations and bounded binary upload",()=>{
  assert.deepEqual(validateWorkerRequest(base,100),base);
  for(const request of [{...base,target:"postgres"},{...base,role:"arbitrary"},{...base,bytes:101},{...base,bytes:0},
    {...base,path:"/etc/shadow"},{...base,sql:"DROP DATABASE"},{...base,operation:"shell"},{...base,installationId:"invalid"}])
    assert.throws(()=>validateWorkerRequest(request,100),{status:400});
  const r={target:"einfo_core",previous:"einfo_old_"+"a".repeat(24),staging:"einfo_restore_"+"a".repeat(24),targetOid:1,stagingOid:2};
  const finish={operation:"discard",role:base.role,target:base.target,installationId:base.installationId,replacement:r,capability:"a".repeat(64)};
  assert.deepEqual(validateWorkerRequest(finish,100),finish);
  assert.throws(()=>validateWorkerRequest({...finish,capability:"invalid"},100),{status:400});
  for(const replacement of [{...r,target:"einfo_geo"},{...r,previous:"postgres"},{...r,stagingOid:r.targetOid},{...r,stagingOid:0},{...r,stagingOid:"2"}])
    assert.throws(()=>validateWorkerRequest({...finish,replacement},100),{status:400});
});
async function streamFixture(t,handler){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-restore-stream-"));
  const a=new PassThrough(),b=new PassThrough();
  const client=Duplex.from({readable:a,writable:b}),server=Duplex.from({readable:b,writable:a});
  client.on("error",()=>{});server.on("error",()=>{});
  const done=handler(server,dir).catch(e=>{server.destroy(e);throw e;});
  done.catch(()=>{});
  t.after(async()=>{client.destroy();server.destroy();await done;await fs.rm(dir,{recursive:true,force:true});});
  return {dir,client};
}
async function fixture(t, handler){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-restore-ipc-"));
  const socketPath=path.join(dir,"socket");
  const server=net.createServer({pauseOnConnect:true},socket=>{socket.on("error",()=>{});void handler(socket,dir).catch(()=>socket.destroy());});
  await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(socketPath,resolve);});
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await fs.rm(dir,{recursive:true,force:true});});
  return {dir,socketPath};
}
test("archive bytes and journal acknowledgments cross the socket before result",async t=>{
  const bytes=Buffer.from([80,71,68,77,80,10,0,255]),events=[];
  const {dir,client}=await streamFixture(t,async(socket,root)=>{
    const ch=createRestoreChannel(socket);
    assert.deepEqual(await ch.read(),base);
    const copy=path.join(root,"copy");
    await ch.receiveFile(copy,bytes.length);
    assert.deepEqual(await fs.readFile(copy),bytes);
    await ch.send({event:"journal",seq:1,value:{phase:"freeze"}});
    assert.deepEqual(await ch.read(),{ack:1,ok:true});events.push("journal-confirmed");
    await ch.send({event:"refs",seq:2,value:[{ref:"{}"}]});
    assert.deepEqual(await ch.read(),{ack:2,ok:true});events.push("refs-confirmed");
    await ch.send({event:"result",value:{ok:true}});socket.end();
  });
  const file=path.join(dir,"dump");await fs.writeFile(file,bytes);
  const r=await exchangeRestoreWorker(client,{request:base,file,journal:async value=>{assert.equal(value.phase,"freeze");events.push("journal-persisted");},
    verifyRows:async rows=>{assert.deepEqual(rows,[{ref:"{}"}]);events.push("files-verified");}});
  assert.deepEqual(r,{ok:true});
  assert.deepEqual(events,["journal-persisted","journal-confirmed","files-verified","refs-confirmed"]);
});
test("failed file verification returns a negative ACK; connection loss after dispatch fails closed",async t=>{
  const {dir,client}=await streamFixture(t,async(socket,root)=>{
    const ch=createRestoreChannel(socket);await ch.read();await ch.receiveFile(path.join(root,"copy"),8);
    await ch.send({event:"refs",seq:1,value:[{ref:"{}"}]});assert.deepEqual(await ch.read(),{ack:1,ok:false});socket.end();
  });
  const file=path.join(dir,"dump");await fs.writeFile(file,"PGDMP123");
  await assert.rejects(exchangeRestoreWorker(client,{request:base,file,verifyRows:async()=>{throw Error("not verified");}}),{status:503,maintenanceRequired:true});
});
test("socket-activated worker reads the connected fd and rejects an invalid request safely",{skip:process.env.GITHUB_ACTIONS!=="true"},async t=>{
  const worker=fileURLToPath(new URL("../scripts/restoreWorker.mjs",import.meta.url));
  const {socketPath}=await fixture(t,async(socket,dir)=>{
    // Production invokes the worker via the root-owned current symlink.
    const current=path.join(dir,"current");
    await fs.symlink(path.dirname(worker),current,"dir");
    const child=spawn(process.execPath,[path.join(current,path.basename(worker))],{stdio:[socket,"ignore","pipe"],env:process.env});
    child.stderr.resume();
    // The parent must not also consume the accepted descriptor.
    socket.unref();
    await once(child,"exit");socket.destroy();
  });
  await assert.rejects(requestRestoreWorker({socketPath,request:{operation:"arbitrary"}}),{status:400,maintenanceRequired:false});
});

// No socket permission is needed to reproduce Node\'s symlink entrypoint semantics.
test("worker invoked through published symlink actually enters the fd handler",async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-worker-entry-"));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const worker=fileURLToPath(new URL("../scripts/restoreWorker.mjs",import.meta.url));
  await fs.symlink(path.dirname(worker),path.join(dir,"current"),"dir");
  const child=spawn(process.execPath,[path.join(dir,"current",path.basename(worker))],{stdio:["ignore","ignore","pipe"]});
  let err="";child.stderr.on("data",chunk=>{err+=chunk;});
  const [code]=await once(child,"close");
  // fd 0 is /dev/null, not an accepted socket. The real entrypoint must try it
  // and fail (the previous symlink comparison silently exited with code 0).
  assert.notEqual(code,0);
  assert.match(err,/ERR_INVALID_FD_TYPE|ERR_INVALID_ARG|ENOTSOCK|Unsupported fd type/);
});

test("early 507 restore rejection aborts a backpressured upload", {timeout:3000}, async t=>{
  const bytes=32*1024*1024;
  const {dir,client}=await streamFixture(t,async socket=>{
    const ch=createRestoreChannel(socket);
    assert.equal((await ch.read()).bytes,bytes);
    await ch.send({event:"error",status:507,maintenanceRequired:false});
    socket.end();
    // Do not drain the dump, as a worker rejecting insufficient disk space would not.
  });
  const file=path.join(dir,"dump");
  const handle=await fs.open(file,"w");
  try { await handle.truncate(bytes); } finally { await handle.close(); }
  await assert.rejects(exchangeRestoreWorker(client,{request:{...base,bytes},file}),{status:507,maintenanceRequired:false,workerResponse:true});
});
