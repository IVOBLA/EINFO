import fs from "node:fs/promises";
import path from "node:path";
import {randomUUID} from "node:crypto";
import {spawn} from "node:child_process";
import {fileURLToPath} from "node:url";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
const exec=promisify(execFile);
import {backupDatabaseTarget,backupWorkerEnvironment} from "../db/backupTargets.mjs";
import {writeFileAtomic} from "../utils/atomicFile.mjs";
import {readBackupStabStatus as readStabStatus,coreBackupStatusEnvironment} from "./backupPressure.mjs";

const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fail=(message,status=409)=>Object.assign(new Error(message),{status});
const worker=fileURLToPath(new URL("../scripts/databaseDumpWorker.mjs",import.meta.url));
export function launchDatabaseDump({cfg,dataDir,dir}){
  const args=[worker,cfg.target,cfg.kind,dataDir,dir];
  // Child and its PostgreSQL tools inherit the background priority. No
  // credentials in argv; no standard output/error data forwarded or logged.
  const linux=process.platform==="linux";
  const child=spawn(linux?"ionice":process.execPath,linux?["-c","3","nice","-n","15",process.execPath,...args]:args,
    {env:{...backupWorkerEnvironment(cfg),...coreBackupStatusEnvironment()},shell:false,stdio:["ignore","ignore","ignore","ipc"],windowsHide:true});
  return new Promise((resolve,reject)=>{
    let result;
    child.on("message",message=>{result=message;});
    child.once("error",()=>reject(fail("Backup-Hintergrundprozess konnte nicht gestartet werden",503)));
    child.once("close",code=>{
      if(code===0&&result?.ok===true)return resolve(result.manifest);
      if(result?.deferred)return reject(Object.assign(fail("Sicherung verschoben: "+(result.reason||"Stabsbetrieb oder Ressourcenlast hat Vorrang")),{code:"EINFO_BACKUP_DEFERRED"}));
      reject(fail("Datenbanksicherung fehlgeschlagen",503));
    });
  });
}
export function createDatabaseBackupJobs({dataDir,reserve,runWorker=launchDatabaseDump,resolveTarget=backupDatabaseTarget,audit}){
  const DATA=path.resolve(dataDir),root=path.join(DATA,"backups","database");
  const active=new Set(),activeTransfers=new Set();
  async function ensureRoot(){
    await fs.mkdir(root,{recursive:true,mode:0o700});
    const st=await fs.lstat(root);
    if(!st.isDirectory()||st.isSymbolicLink()||(st.mode&0o077))throw fail("Backup-Verzeichnis nicht geschützt",503);
  }
  function jobDir(id){if(!ID.test(id||""))throw fail("Unzulässige Sicherungs-ID",400);return path.join(root,id);}
  async function save(dir,state){await writeFileAtomic(path.join(dir,"job.json"),JSON.stringify(state,null,2),"utf8",{mode:0o600});}
  async function read(id){
    const dir=jobDir(id);
    const st=await fs.lstat(dir);
    if(!st.isDirectory()||st.isSymbolicLink())throw fail("Ungültiges Sicherungsverzeichnis");
    const state=JSON.parse(await fs.readFile(path.join(dir,"job.json"),"utf8"));
    if(state.id!==id)throw fail("Ungültige Sicherungsidentität");
    if(state.status==="running"&&!active.has(id))return {...state,status:"interrupted"};
    if(state.external?.status==="running"&&!activeTransfers.has(id))return {...state,external:{...state.external,status:"interrupted"}};
    return state;
  }
  async function start(target,kind="manual",actor="scheduler"){
    // Policy and credentials checked before queue/reservation, including
    // manipulated automated geo/webplaces requests.
    const cfg=resolveTarget(target,kind);
    if((await readStabStatus(DATA)).active!==false)throw fail("Sicherung verschoben: Stabsbetrieb hat Vorrang");
    const release=reserve();
    let dir,id;
    try{
      await ensureRoot();
      id=randomUUID();dir=jobDir(id);
      await fs.mkdir(dir,{mode:0o700});
      const state={id,target,kind,status:"running",startedAt:new Date().toISOString()};
      active.add(id);
      await save(dir,state);
      await audit?.event({id,target,actor,action:"backup",result:"start"});
      // Asynchronous job; administrative HTTP request immediately returns ID.
      void (async()=>{
        try{
          const manifest=await runWorker({cfg,dataDir:DATA,dir});
          if(manifest.target!==target||manifest.kind!==kind||manifest.database!==cfg.database||manifest.installationId!==cfg.installationId)
            throw fail("Backup-Manifest passt nicht zum Auftrag");
          const st=await fs.stat(path.join(dir,"database.dump"));
          if(st.size!==manifest.bytes)throw fail("Backup-Größe stimmt nicht");
          await save(dir,{...state,status:"completed",manifest});
          await audit?.event({id,target,actor,action:"backup",result:"completed"}).catch(async()=>{
            console.error("[backup] Abschluss-Audit konnte nicht gespeichert werden");
            await save(dir,{...state,status:"completed",manifest,auditIncomplete:true}).catch(()=>{});
          });
        }catch(error){
          await save(dir,{...state,status:error.code==="EINFO_BACKUP_DEFERRED"?"deferred":"failed",
            completedAt:new Date().toISOString(),reason:error.code==="EINFO_BACKUP_DEFERRED"?error.message:"Sicherungsauftrag nicht abgeschlossen"}).catch(()=>{});
          await audit?.event({id,target,actor,action:"backup",result:error.code==="EINFO_BACKUP_DEFERRED"?"deferred":"failed"}).catch(()=>{});
        }finally{active.delete(id);release();}
      })();
      return state;
    }catch(error){if(id)active.delete(id);release();throw error;}
  }
  async function list(){
    await ensureRoot();
    const names=await fs.readdir(root);
    return (await Promise.all(names.filter(id=>ID.test(id)).map(id=>read(id).catch(()=>null)))).filter(Boolean)
      .sort((a,b)=>b.startedAt.localeCompare(a.startedAt));
  }
  async function openDownload(id){
    const state=await read(id);
    if(state.status!=="completed")throw fail("Sicherung nicht vollständig verfügbar",404);
    const file=path.join(jobDir(id),"database.dump"),st=await fs.lstat(file);
    if(!st.isFile()||st.isSymbolicLink()||st.size!==state.manifest.bytes)throw fail("Sicherung beschädigt");
    if((await readStabStatus(DATA)).active!==false)throw fail("Download verschoben: Stabsbetrieb hat Vorrang");
    // Hash outside the HTTP event loop, with a low-priority subprocess.
    const linux=process.platform==="linux";
    const controller=new AbortController();
    const monitor=setInterval(async()=>{if((await readStabStatus(DATA)).active!==false)controller.abort();},500);
    let stdout;
    try{({stdout}=await exec(linux?"ionice":process.execPath,linux?["-c","3","nice","-n","15","sha256sum","--",file]:
      ["-e","const fs=require('fs'),h=require('crypto').createHash('sha256');fs.createReadStream(process.argv[1]).on('data',b=>h.update(b)).on('end',()=>console.log(h.digest('hex')))",file],
      {timeout:3600000,maxBuffer:8192,signal:controller.signal}));}
    finally{clearInterval(monitor);}
    if(stdout.trim().split(/\s+/)[0]!==state.manifest.sha256)throw fail("Prüfsumme der Sicherung stimmt nicht");
    return {file,name:`einfo-${state.target}-${state.startedAt.replace(/[:.]/g,"-")}.dump`,manifest:state.manifest};
  }
  async function wait(id){
    for(;;){const state=await read(id);if(state.status!=="running")return state;await new Promise(r=>setTimeout(r,200));}
  }
  async function rotate(target,kind,keep){
    if(!["core","config"].includes(target)||!["scheduled-internal","scheduled-external"].includes(kind)||
       !Number.isSafeInteger(keep)||keep<1)return;
    if((await readStabStatus(DATA)).active!==false)return;
    const release=reserve();
    try{
      const done=(await list()).filter(j=>j.target===target&&j.kind===kind&&j.status==="completed");
      for(const job of done.slice(keep)){if((await readStabStatus(DATA)).active!==false)break;await fs.rm(jobDir(job.id),{recursive:true,force:true});}
    }finally{release();}
  }
  async function externalState(id,external){
    const job=await read(id);
    if(job.status!=="completed")throw fail("Sicherung nicht vollständig");
    if(external.status==="running")activeTransfers.add(id);else activeTransfers.delete(id);
    await save(jobDir(id),{...job,external});
  }
  return {start,list,read,openDownload,wait,rotate,externalState};
}
