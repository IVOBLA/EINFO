import {spawn} from "node:child_process";
import path from "node:path";
import fs from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {readStabStatus} from "../utils/stabStatus.mjs";
const fail=(message,status=409)=>Object.assign(new Error(message),{status});
const worker=fileURLToPath(new URL("../scripts/databaseTransferWorker.mjs",import.meta.url));
export function createDatabaseExternal({dataDir,jobs,reserve,loadConfig,env=process.env}){
  const root=path.resolve(dataDir);
  return async function sendExternal(id,kind="manual",keep=30){
    const job=await jobs.read(id);
    if(job.status!=="completed")throw fail("Keine vollständige Sicherung");
    if(!["manual","scheduled-external"].includes(kind)||kind!=="manual"&&!["core","config"].includes(job.target))
      throw fail("Geo und Web-Orte dürfen nicht automatisch übertragen werden");
    if((await readStabStatus(root)).active!==false)throw fail("Übertragung verschoben: Stabsarbeit hat Vorrang");
    const recipient=env.EINFO_BACKUP_GPG_RECIPIENT;
    if(!/^[A-Fa-f0-9]{40,64}$/.test(recipient||""))throw fail("Externe Sicherung benötigt einen fest konfigurierten GPG-Empfänger",503);
    const {external:e}=await loadConfig();
    if(!e.enabled||!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(e.host)||!/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(e.user)||
       !path.isAbsolute(e.keyFile)||!/^\/[A-Za-z0-9._/-]+$/.test(e.remoteDir)||e.remoteDir.split("/").includes(".."))
      throw fail("Geprüftes externes Ziel nicht eingerichtet",503);
    if(!Number.isSafeInteger(keep)||keep<1||keep>365)throw fail("Ungültige Aufbewahrung");
    const knownHosts=path.join(root,"conf","backup_known_hosts");
    await fs.access(knownHosts).catch(()=>{throw fail("SSH-Hostschlüssel vorab prüfen und hinterlegen",503);});
    const release=reserve();
    try{
      const directory=path.join(root,"backups","database",id);
      const linux=process.platform==="linux";
      const child=spawn(linux?"ionice":process.execPath,linux?["-c","3","nice","-n","15",process.execPath,worker]:[worker],
        {env:Object.fromEntries(["PATH","HOME","GNUPGHOME","SystemRoot","WINDIR"].filter(k=>env[k]).map(k=>[k,env[k]])),
          stdio:["ignore","ignore","ignore","ipc"],shell:false});
      const result=await new Promise((resolve,reject)=>{
        let value;
        child.on("message",r=>{value=r;});
        child.once("error",()=>reject(fail("Transferprozess nicht verfügbar",503)));
        child.once("close",code=>code===0&&value?.ok?resolve(value):reject(fail(value?.deferred?"Übertragung verschoben":"Externe Sicherung fehlgeschlagen",value?.deferred?409:503)));
        child.send({directory,dataDir:root,job,config:e,recipient,knownHosts,kind,keep});
      });
      return result;
    }finally{release();}
  };
}
