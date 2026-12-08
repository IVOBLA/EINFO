// Private, length-bounded protocol for one restore operation per Unix socket.
// Binary archive data has an explicit length; all control messages are JSONL.
// The worker never accepts filesystem paths, executables or SQL from the caller.
import fs from "node:fs/promises";
import {createReadStream,createWriteStream,constants} from "node:fs";
import {pipeline} from "node:stream/promises";
import {Readable} from "node:stream";
import net from "node:net";
import {DATABASE_ROLES,databaseName} from "../db/registry.mjs";

export const RESTORE_SOCKET="/run/einfo-restore.sock";
const MAX_FRAME=1024*1024;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const bad=()=>Object.assign(Error("Ungültiges Restore-Worker-Protokoll"),{status:400});
export function validateWorkerRequest(request,maxBytes){
  if(!request||!["replace","open","discard","status"].includes(request.operation))throw bad();
  if(request.operation==="status"){
    if(Object.keys(request).length!==1)throw bad();
    return request;
  }
  const {role,target,installationId}=request;
  if(!DATABASE_ROLES.includes(role)||target!==databaseName(role)||!uuid.test(installationId))throw bad();
  const common=["operation","role","target","installationId"];
  if(request.operation==="replace"){
    if(Object.keys(request).some(k=>![...common,"bytes","system"].includes(k))||
       !Number.isSafeInteger(request.bytes)||request.bytes<5||request.bytes>maxBytes||typeof request.system!=="boolean")throw bad();
  }else{
    if(Object.keys(request).some(k=>![...common,"replacement","capability"].includes(k))||typeof request.capability!=="string"||!/^[a-f0-9]{64}$/.test(request.capability))throw bad();
    const r=request.replacement;
    if(!r||Object.keys(r).some(k=>!["target","previous","staging","stagingOid","targetOid"].includes(k))||
       r.target!==target||!/^einfo_old_[a-f0-9]{24}$/.test(r.previous)||
       r.staging!==r.previous.replace("einfo_old_","einfo_restore_")||
       ![r.targetOid,r.stagingOid].every(x=>Number.isSafeInteger(x)&&x>0&&x<=4294967295)||r.targetOid===r.stagingOid)throw bad();
  }
  return request;
}
export function createRestoreChannel(socket){
  const iterator=socket[Symbol.asyncIterator]();
  let pending=Buffer.alloc(0);
  async function fill(){
    const next=await iterator.next();
    if(next.done)throw Error("Restore-Worker-Verbindung beendet");
    pending=pending.length?Buffer.concat([pending,next.value]):next.value;
  }
  async function read(){
    for(;;){
      const newline=pending.indexOf(10);
      if(newline>=0){
        if(newline>MAX_FRAME)throw bad();
        const line=pending.subarray(0,newline);pending=pending.subarray(newline+1);
        try{return JSON.parse(line.toString("utf8"));}catch{throw bad();}
      }
      if(pending.length>MAX_FRAME)throw bad();
      await fill();
    }
  }
  const write=buffer=>new Promise((resolve,reject)=>socket.write(buffer,e=>e?reject(e):resolve()));
  async function send(frame){
    const line=Buffer.from(JSON.stringify(frame)+"\n");
    if(line.length>MAX_FRAME)throw bad();
    await write(line);
  }
  async function receiveFile(file,bytes,checkSpace){
    await pipeline(Readable.from((async function*(){
      let left=bytes,checked=0;
      while(left){
        if(!pending.length)await fill();
        const count=Math.min(left,pending.length);
        const chunk=pending.subarray(0,count);pending=pending.subarray(count);
        left-=count;checked+=count;
        if(checked>=16*1024**2){await checkSpace?.();checked=0;}
        yield chunk;
      }
    })()),createWriteStream(file,{flags:"wx",mode:0o600}));
  }
  async function sendFile(file,bytes){
    let sent=0;
    const stream=createReadStream(file,{flags:constants.O_RDONLY|(constants.O_NOFOLLOW||0)});
    for await(const chunk of stream){
      sent+=chunk.length;if(sent>bytes)throw bad();
      await write(chunk);
    }
    if(sent!==bytes)throw bad();
  }
  return {read,send,receiveFile,sendFile};
}
export async function exchangeRestoreWorker(socket,{request,file,journal,verifyRows}){
  // On any broken connection after request dispatch we cannot infer whether a
  // database mutation committed. Keep maintenance and the durable journal.
  let sent=false;
  socket.on("error",()=>{});
  try{
    const channel=createRestoreChannel(socket);
    sent=true;await channel.send(request);
    // Read early error frames while the upload is still subject to socket backpressure.
    const upload=request.operation==="replace"?channel.sendFile(file,request.bytes):Promise.resolve();
    const uploadFailure=upload.then(()=>new Promise(()=>{}));
    let seq=0;
    for(;;){
      const frame=await Promise.race([channel.read(),uploadFailure]);
      if(frame?.event==="result"){await upload;return frame.value;}
      if(frame?.event==="error"){
        const status=[400,409,413,503,507].includes(frame.status)?frame.status:503;
        throw Object.assign(Error("Privilegierte PostgreSQL-Rücksicherung fehlgeschlagen; technische Diagnose prüfen."),{status,maintenanceRequired:frame.maintenanceRequired===true,workerResponse:true});
      }
      if(frame?.seq!==++seq||!["journal","refs"].includes(frame.event))throw bad();
      try{
        if(frame.event==="journal"){
          if(typeof journal!=="function")throw bad();
          await journal(frame.value);
        }else{
          if(typeof verifyRows!=="function"||!Array.isArray(frame.value)||frame.value.length>256)throw bad();
          await verifyRows(frame.value);
        }
        await channel.send({ack:seq,ok:true});
      }catch{
        await channel.send({ack:seq,ok:false});
      }
    }
  }catch(error){
    if(error.workerResponse)throw error;
    throw Object.assign(Error("Restore-Worker nicht erreichbar oder Verbindung unterbrochen"),{status:503,maintenanceRequired:sent&&request.operation!=="status"});
  }finally{socket.destroy();}
}
export async function requestRestoreWorker(options){
  const socket=net.createConnection(options.socketPath||RESTORE_SOCKET);
  socket.on("error",()=>{});
  socket.setTimeout(options.request.operation==="status"?10000:3700000,()=>socket.destroy(Error("Restore-Worker-Zeitlimit")));
  try{
    await new Promise((resolve,reject)=>{socket.once("connect",resolve);socket.once("error",reject);});
  }catch{
    socket.destroy();
    throw Object.assign(Error("Restore-Worker nicht erreichbar"),{status:503,maintenanceRequired:false});
  }
  return exchangeRestoreWorker(socket,options);
}
export async function managedRestoreStatus(socketPath=RESTORE_SOCKET){
  try{
    const stat=await fs.lstat(socketPath);
    if(!stat.isSocket()||stat.uid!==0||(stat.mode&0o007))return false;
    const value=await requestRestoreWorker({socketPath,request:{operation:"status"}});
    return value?.ready===true;
  }catch{return false;}
}
