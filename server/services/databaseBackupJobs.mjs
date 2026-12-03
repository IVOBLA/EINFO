import fs from "node:fs/promises";
import path from "node:path";
import {randomUUID} from "node:crypto";
import {spawn} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createReadStream} from "node:fs";
import {createHash} from "node:crypto";
import {backupDatabaseTarget,backupWorkerEnvironment} from "../db/backupTargets.mjs";
import {writeFileAtomic} from "../utils/atomicFile.mjs";
import {readStabStatus} from "../utils/stabStatus.mjs";

const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fail=(message,status=409)=>Object.assign(new Error(message),{status});
const worker=fileURLToPath(new URL("../scripts/databaseDumpWorker.mjs",import.meta.url));
function launch({cfg,dataDir,dir}){
  const args=[worker,cfg.target,cfg.kind,dataDir,dir];
  // Child and its PostgreSQL tools inherit the background priority. No
  // credentials in argv; no standard output/error data forwarded or logged.
  const linux=process.platform==="linux";
  const child=spawn(linux?"ionice":process.execPath,linux?["-c","3","nice","-n","15",process.execPath,...args]:args,
    {env:backupWorkerEnvironment(cfg),shell:false,stdio:["ignore","ignore","ignore","ipc"],windowsHide:true});
  return new Promise((resolve,reject)=>{
    let result;
    child.on("message",message=>{result=message;});
    child.once("error",()=>reject(fail("Backup-Hintergrundprozess konnte nicht gestartet werden",503)));
    child.once("close",code=>{
      if(code===0&&result?.ok===true)return resolve(result.manifest);
      if(result?.deferred)return reject(Object.assign(fail("Sicherung verschoben: Stabsbetrieb hat Vorrang"),{code:"EINFO_BACKUP_DEFERRED"}));
      reject(fail("Datenbanksicherung fehlgeschlagen",503));
    });
  });
}
export function createDatabaseBackupJobs({dataDir,reserve,runWorker=launch,resolveTarget=backupDatabaseTarget}){
  const DATA=path.resolve(dataDir),root=path.join(DATA,"backups","database");
  const active=new Set();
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
    return state;
  }
  async function start(target,kind="manual"){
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
      // Asynchronous job; administrative HTTP request immediately returns ID.
      void (async()=>{
        try{
          const manifest=await runWorker({cfg,dataDir:DATA,dir});
          if(manifest.target!==target||manifest.kind!==kind||manifest.database!==cfg.database||manifest.installationId!==cfg.installationId)
            throw fail("Backup-Manifest passt nicht zum Auftrag");
          const st=await fs.stat(path.join(dir,"database.dump"));
          if(st.size!==manifest.bytes)throw fail("Backup-Größe stimmt nicht");
          await save(dir,{...state,status:"completed",manifest});
        }catch(error){
          await save(dir,{...state,status:error.code==="EINFO_BACKUP_DEFERRED"?"deferred":"failed",
            completedAt:new Date().toISOString()}).catch(()=>{});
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
    // A completed dump is immutable. Verify content before transfer; hash in
    // a stream (no allocation proportional to dump size).
    const hash=createHash("sha256");
    for await(const chunk of createReadStream(file)) hash.update(chunk);
    if(hash.digest("hex")!==state.manifest.sha256)throw fail("Prüfsumme der Sicherung stimmt nicht");
    return {file,name:`einfo-${state.target}-${state.startedAt.replace(/[:.]/g,"-")}.dump`,manifest:state.manifest};
  }
  return {start,list,read,openDownload};
}
