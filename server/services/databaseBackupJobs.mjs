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
import {technicalLog,technicalErrorFields} from "../utils/technicalLogger.mjs";
import {readBackupStabStatus as readStabStatus,coreBackupStatusEnvironment,isOperationalBackupTarget,publishCoreBackup} from "./backupPressure.mjs";
import {createHash} from "node:crypto";

const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fail=(message,status=409)=>Object.assign(new Error(message),{status});
const worker=fileURLToPath(new URL("../scripts/databaseDumpWorker.mjs",import.meta.url));
export function launchDatabaseDump({cfg,dataDir,dir,excludeMailPayloads=false}){
  const args=[worker,cfg.target,cfg.kind,dataDir,dir,...(excludeMailPayloads?["without-mail-payloads"]:[])];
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
// Journal-Beilagen einer operativen Sicherung: feste Dateinamen, keine Pfade vom Client.
export const JOURNAL_FILES=Object.freeze(["Einsatztagebuch.csv","Einsatztagebuch.xlsx","Geschaeftsbuch.csv","Geschaeftsbuch.xlsx"]);
// Schreibt die vom Server erzeugten Journale (CSV + Excel) neben den Core-Dump.
// Ein Fehler hier macht den Dump nicht ungültig: Er wird im Auftrag vermerkt.
export async function writeJournalExports(dir,exportJournals){
  const out=path.join(dir,"journals");
  await fs.mkdir(out,{mode:0o700});
  const files=await exportJournals();
  const items=[];
  for(const name of JOURNAL_FILES){
    const body=files?.[name];
    if(!Buffer.isBuffer(body))throw Error("Journal fehlt: "+name);
    await writeFileAtomic(path.join(out,name),body,undefined,{mode:0o600});
    items.push({name,bytes:body.length,sha256:createHash("sha256").update(body).digest("hex")});
  }
  return {status:"completed",exportedAt:new Date().toISOString(),files:items};
}
export function createDatabaseBackupJobs({dataDir,reserve,runWorker=launchDatabaseDump,resolveTarget=backupDatabaseTarget,audit,exportJournals=null,log=technicalLog}){
  // Betriebsdiagnose in BACKUP.log: Ziel, Dauer, Größe und feste Ursache – keine Pfade/Meldungstexte.
  const trace=(event,target,fields={})=>{try{log("backup",event,{phase:"database-job",role:target,...fields});}catch{}};
  const DATA=path.resolve(dataDir),root=path.join(DATA,"backups","database");
  const active=new Map(),activeTransfers=new Set();
  async function ensureRoot(){
    await fs.mkdir(root,{recursive:true,mode:0o700});
    const st=await fs.lstat(root);
    if(!st.isDirectory()||st.isSymbolicLink()||(st.mode&0o077))throw fail("Backup-Verzeichnis nicht geschützt",503);
  }
  function jobDir(id){if(!ID.test(id||""))throw fail("Unzulässige Sicherungs-ID",400);return path.join(root,id);}
  async function save(dir,state){await writeFileAtomic(path.join(dir,"job.json"),JSON.stringify(state,null,2),"utf8",{mode:0o600});}
  async function read(id){
    const dir=jobDir(id);
    const running=active.get(id);
    const st=await fs.lstat(dir);
    if(!st.isDirectory()||st.isSymbolicLink())throw fail("Ungültiges Sicherungsverzeichnis");
    const state=JSON.parse(await fs.readFile(path.join(dir,"job.json"),"utf8"));
    if(state.id!==id)throw fail("Ungültige Sicherungsidentität");
    // A terminal status promises that the administrative reservation is free.
    if(active.has(id))return active.get(id);
    // An in-flight read can still have opened the old file before atomic rename.
    if(state.status==="running")return running??{...state,status:"interrupted"};
    if(state.external?.status==="running"&&!activeTransfers.has(id))return {...state,external:{...state.external,status:"interrupted"}};
    return state;
  }
  async function start(target,kind="manual",actor="scheduler"){
    // Policy and credentials checked before queue/reservation, including
    // manipulated automated geo/webplaces requests.
    const cfg=resolveTarget(target,kind);
    if(!isOperationalBackupTarget(target)&&(await readStabStatus(DATA)).active!==false){
      trace("failed",target,{status:409,reason:"staff-active"});
      throw fail("Sicherung verschoben: Stabsbetrieb hat Vorrang");
    }
    const release=reserve();
    let dir,id;
    try{
      await ensureRoot();
      id=randomUUID();dir=jobDir(id);
      await fs.mkdir(dir,{mode:0o700});
      const state={id,target,kind,status:"running",startedAt:new Date().toISOString()};
      active.set(id,state);
      await save(dir,state);
      await audit?.event({id,target,actor,action:"backup",result:"start"});
      trace("start",target);
      const began=Date.now();
      // Asynchronous job; administrative HTTP request immediately returns ID.
      void (async()=>{
        try{
          const dump=async excludeMailPayloads=>{
            const manifest=await runWorker({cfg,dataDir:DATA,dir,excludeMailPayloads});
            if(manifest.target!==target||manifest.kind!==kind||manifest.database!==cfg.database||manifest.installationId!==cfg.installationId)
              throw fail("Backup-Manifest passt nicht zum Auftrag");
            const st=await fs.stat(path.join(dir,"database.dump"));
            if(st.size!==manifest.bytes)throw fail("Backup-Größe stimmt nicht");
            return manifest;
          };
          let manifest=await dump(false);
          let journals;
          if(isOperationalBackupTarget(target)&&exportJournals){
            try{journals=await writeJournalExports(dir,exportJournals);}
            catch(error){journals={status:"failed",exportedAt:new Date().toISOString(),reason:"Journal-Export fehlgeschlagen"};
              console.error("[backup] Journal-Export zur Core-Sicherung fehlgeschlagen");
              try{log("backup","failed",{phase:"journals",role:target,reason:"journal-export",...technicalErrorFields(error)});}catch{}}
          }
          const complete=()=>save(dir,{...state,status:"completed",manifest,...(journals?{journals}:{})});
          const published=await publishCoreBackup(DATA,manifest.mailBackupEpoch,complete).catch(error=>{
            if(manifest.mailBackupEpoch===undefined)throw error;
            return false;
          });
          if(!published){
            await fs.rm(path.join(dir,"database.dump"),{force:true});
            await fs.rm(path.join(dir,"manifest.json"),{force:true});
            manifest=await dump(true);
            await complete();
          }
          trace("completed",target,{durationMs:Date.now()-began,bytes:manifest.bytes,...(journals?{count:journals.files?.length??0}:{})});
          await audit?.event({id,target,actor,action:"backup",result:"completed"}).catch(async()=>{
            console.error("[backup] Abschluss-Audit konnte nicht gespeichert werden");
            await save(dir,{...state,status:"completed",manifest,...(journals?{journals}:{}),auditIncomplete:true}).catch(()=>{});
          });
        }catch(error){
          const deferred=error.code==="EINFO_BACKUP_DEFERRED";
          trace("failed",target,{durationMs:Date.now()-began,status:deferred?409:error.status??503,
            reason:deferred?(/Stabs/.test(error.message)?"staff-active":"resource-pressure"):/Manifest|Größe/.test(error.message)?"manifest-mismatch":"worker-failed"});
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
  // Journal-Beilage einer Sicherung lesen (nur feste Namen, keine Symlinks, Prüfsumme).
  async function openJournal(id,name){
    const state=await read(id);
    const item=state.journals?.status==="completed"&&JOURNAL_FILES.includes(name)?state.journals.files.find(f=>f.name===name):null;
    if(!item)throw fail("Journal nicht vorhanden",404);
    const file=path.join(jobDir(id),"journals",name),st=await fs.lstat(file);
    if(!st.isFile()||st.isSymbolicLink()||st.size!==item.bytes)throw fail("Journal beschädigt");
    const body=await fs.readFile(file);
    if(createHash("sha256").update(body).digest("hex")!==item.sha256)throw fail("Prüfsumme des Journals stimmt nicht");
    return {name:"einfo-"+state.startedAt.replace(/[:.]/g,"-")+"-"+name,body};
  }
  async function wait(id){
    for(;;){const state=await read(id);if(state.status!=="running")return state;await new Promise(r=>setTimeout(r,200));}
  }
  async function rotate(target,kind,keep){
    if(!["core","config"].includes(target)||!["scheduled-internal","scheduled-external"].includes(kind)||
       !Number.isSafeInteger(keep)||keep<1)return;
    // Operative Sicherungen laufen auch im Stabsbetrieb; ohne Rotation würde der
    // Datenträger volllaufen. Löschen alter Verzeichnisse ist leichtgewichtig.
    const operational=isOperationalBackupTarget(target);
    if(!operational&&(await readStabStatus(DATA)).active!==false)return;
    const release=reserve();
    try{
      const done=(await list()).filter(j=>j.target===target&&j.kind===kind&&j.status==="completed");
      for(const job of done.slice(keep)){if(!operational&&(await readStabStatus(DATA)).active!==false)break;await fs.rm(jobDir(job.id),{recursive:true,force:true});}
    }finally{release();}
  }
  // Löschen der lokalen Sicherung (Anforderung 06.12.2026). Nicht während Erstellung
  // oder externer Übertragung; nur das eigene Auftragsverzeichnis (ID-geprüft).
  async function remove(id,actor="admin"){
    const job=await read(id);
    if(job.status==="running"||active.has(id))throw fail("Sicherung läuft noch");
    if(job.external?.status==="running"||activeTransfers.has(id))throw fail("Externe Übertragung läuft");
    await fs.rm(jobDir(id),{recursive:true,force:true});
    await audit?.event({id,target:job.target,actor,action:"delete",result:"completed"}).catch(()=>{});
    trace("completed",job.target,{status:200,count:0,reason:undefined,phase:"database-delete"});
    return {ok:true,id};
  }
  async function externalState(id,external){
    const job=await read(id);
    if(job.status!=="completed")throw fail("Sicherung nicht vollständig");
    if(external.status==="running")activeTransfers.add(id);else activeTransfers.delete(id);
    await save(jobDir(id),{...job,external});
  }
  return {start,list,read,openDownload,openJournal,wait,rotate,externalState,remove};
}
