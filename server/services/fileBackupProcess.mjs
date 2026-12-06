import {spawn} from "node:child_process";
import path from "node:path";
import {withFileLock} from "../utils/atomicFile.mjs";
import {fileURLToPath} from "node:url";
import {checkBackupPressure,coreBackupStatusEnvironment} from "./backupPressure.mjs";
import {readBackupStabStatus as readStabStatus} from "./backupPressure.mjs";
const worker=fileURLToPath(new URL("../scripts/fileBackupWorker.mjs",import.meta.url));
export const deferred=()=>Object.assign(new Error("Sicherung verschoben: Stabsbetrieb hat Vorrang"),{status:409,code:"EINFO_BACKUP_DEFERRED"});
export async function requireIdle(dataDir){
  if((await readStabStatus(dataDir)).active!==false)throw deferred();
}
export async function stageFileBackup({dataDir,stage,part,kind,checkPressure=checkBackupPressure,operational=false},spawnWorker=spawn){
  // operational: SQL-Betrieb – Dateisicherung operativer Daten nie wegen Stab/Last verschieben.
  const guard=async()=>{if(operational)return;await requireIdle(dataDir);await checkPressure(dataDir);};
  await guard();
  const linux=process.platform==="linux",args=[worker,dataDir,stage,part,kind];
  const statusEnv=coreBackupStatusEnvironment();
  const child=spawnWorker(linux?"ionice":process.execPath,linux?["-c","3","nice","-n","15",process.execPath,...args]:args,
    {env:{...statusEnv,...Object.fromEntries(["PATH","HOME","SystemRoot","WINDIR","EINFO_BACKUP_MIN_RAM_MIB","EINFO_BACKUP_MAX_LOAD_PER_CPU","EINFO_BACKUP_MAX_IO_PSI","EINFO_BACKUP_MAX_LOOP_P99_MS","EINFO_BACKUP_MAX_HTTP_P95_MS","EINFO_BACKUP_MAX_ERROR_RATE"].filter(k=>process.env[k]).map(k=>[k,process.env[k]]))},
      stdio:["ignore","ignore","ignore","ipc"],detached:linux,shell:false});
  let stopped=false,checking=false,value,closed=false,boardTask,releaseBoard;
  const abort=()=>{if(closed||stopped)return;stopped=true;try{if(linux)process.kill(-child.pid,"SIGKILL");else child.kill("SIGKILL");}catch{}};
  const monitor=setInterval(async()=>{
    if(checking)return;checking=true;
    try{await guard();}catch{abort();}finally{checking=false;}
  },500);
  const timer=setTimeout(abort,3600000);
  try{
    return await new Promise((resolve,reject)=>{
      child.on("message",v=>{
        if(v?.boardLock==="acquire" && statusEnv.EINFO_BACKUP_CORE_SCOPE==="1"){
          abort(); // SQL workers must never request a retired Board lock.
        }else if(v?.boardLock==="acquire" && !boardTask && !closed && !stopped){
          // The supervisor owns the cross-process board lock, not the killable worker.
          // On Stab activation/pressure abort, release only after the worker has exited.
          boardTask=withFileLock(path.join(dataDir,"board.json.lock"),async()=>{
            if(stopped||closed)return;
            await requireIdle(dataDir);
            if(stopped||closed)return;
            await new Promise(resolve=>{
              // A slow or stalled snapshot must never consume the writer's 5s lock timeout.
              const snapshotDeadline=setTimeout(abort,2000);
              releaseBoard=()=>{clearTimeout(snapshotDeadline);resolve();};
              try{child.send({boardLock:"granted"},error=>{if(error)abort();});}
              catch{abort();}
            });
          },{timeoutMs:500}).catch(()=>{
            if(!closed&&!stopped){try{child.send({boardLock:"denied"},error=>{if(error)abort();});}catch{abort();}}
          });
        }else if(v?.boardLock==="release"){
          releaseBoard?.();
        }else value=v;
      });
      child.once("error",reject);
      child.once("close",code=>{
        closed=true;releaseBoard?.();
        if(stopped)reject(deferred());
        else if(code===0&&value?.ok)resolve(value.result);
        else reject(Error("Dateisicherungsprozess fehlgeschlagen (Dateien oder Speicher prüfen)"));
      });
    });
  }finally{closed=true;releaseBoard?.();clearInterval(monitor);clearTimeout(timer);await boardTask;}
}
