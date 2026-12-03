import {spawn} from "node:child_process";
import {fileURLToPath} from "node:url";
import {readStabStatus} from "../utils/stabStatus.mjs";
const worker=fileURLToPath(new URL("../scripts/fileBackupWorker.mjs",import.meta.url));
export const deferred=()=>Object.assign(new Error("Sicherung verschoben: Stabsbetrieb hat Vorrang"),{status:409,code:"EINFO_BACKUP_DEFERRED"});
export async function requireIdle(dataDir){
  if((await readStabStatus(dataDir)).active!==false)throw deferred();
}
export async function stageFileBackup({dataDir,stage,part,kind}){
  await requireIdle(dataDir);
  const linux=process.platform==="linux",args=[worker,dataDir,stage,part,kind];
  const child=spawn(linux?"ionice":process.execPath,linux?["-c","3","nice","-n","15",process.execPath,...args]:args,
    {env:Object.fromEntries(["PATH","HOME","SystemRoot","WINDIR"].filter(k=>process.env[k]).map(k=>[k,process.env[k]])),
      stdio:["ignore","ignore","ignore","ipc"],detached:linux,shell:false});
  let stopped=false,checking=false,value;
  const abort=()=>{stopped=true;try{if(linux)process.kill(-child.pid,"SIGKILL");else child.kill("SIGKILL");}catch{}};
  const monitor=setInterval(async()=>{
    if(checking)return;checking=true;
    try{await requireIdle(dataDir);}catch{abort();}finally{checking=false;}
  },500);
  const timer=setTimeout(abort,3600000);
  try{
    return await new Promise((resolve,reject)=>{
      child.on("message",v=>{value=v;});
      child.once("error",reject);
      child.once("close",code=>stopped?reject(deferred()):code===0&&value?.ok?resolve(value.result):reject(Error("Dateisicherungsprozess fehlgeschlagen (Dateien oder Speicher prüfen)")));
    });
  }finally{clearInterval(monitor);clearTimeout(timer);}
}
