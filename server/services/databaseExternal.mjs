import {execFile,spawn} from "node:child_process";
import {promisify} from "node:util";
import path from "node:path";
import fs from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {readBackupStabStatus as readStabStatus,coreBackupStatusEnvironment,isOperationalBackupTarget} from "./backupPressure.mjs";
import {backupSshOptions,assertProtectedSshKey,gpgFingerprint,managedBackupGpgHome} from "./backupCredentials.mjs";
import {technicalLog,technicalErrorFields} from "../utils/technicalLogger.mjs";
import {REMOTE_BACKUP_NAME,remoteBackupSuffixes} from "./remoteBackupNames.mjs";
export {REMOTE_BACKUP_NAME};
const fail=(message,status=409)=>Object.assign(new Error(message),{status});
const worker=fileURLToPath(new URL("../scripts/databaseTransferWorker.mjs",import.meta.url));
export async function runProtectedTransfer({dataDir,directory,job,config:e,sourceFile,kind="manual",keep=30,env=process.env}){
  if(!isOperationalBackupTarget(job?.target)&&(await readStabStatus(dataDir)).active!==false)throw fail("Übertragung verschoben: Stabsarbeit hat Vorrang");
  const encrypted=e?.gpgEnabled!==false;
  const recipient=encrypted?(e?.gpgRecipient||env.EINFO_BACKUP_GPG_RECIPIENT):null;
  if(encrypted&&!gpgFingerprint.test(recipient||""))throw fail("Externe Sicherung benötigt einen fest konfigurierten GPG-Empfänger",503);
  if(!e||!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(e.host)||!/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(e.user)||
       !path.isAbsolute(e.keyFile)||!/^\/[A-Za-z0-9._/-]+$/.test(e.remoteDir)||e.remoteDir.split("/").includes(".."))
      throw fail("Geprüftes externes Ziel nicht eingerichtet",503);
  if(!Number.isSafeInteger(keep)||keep<1||keep>365)throw fail("Ungültige Aufbewahrung");
  const knownHosts=path.join(dataDir,"conf","backup_known_hosts");
  await fs.access(knownHosts).catch(()=>{throw fail("SSH-Hostschlüssel vorab prüfen und hinterlegen",503);});
  await fs.mkdir(directory,{recursive:true,mode:0o700});
  const st=await fs.lstat(directory);
  if(!st.isDirectory()||st.isSymbolicLink()||(st.mode&0o077))throw fail("Transferverzeichnis nicht geschützt",503);
  const input=await fs.lstat(sourceFile);
  if(!input.isFile()||input.isSymbolicLink())throw fail("Sicherungsartefakt ungültig",503);
  await assertProtectedSshKey(e.keyFile);
  const managedGpg=encrypted&&e.gpgRecipient?await managedBackupGpgHome(dataDir):null;
  const linux=process.platform==="linux";
  const child=spawn(linux?"ionice":process.execPath,linux?["-c","3","nice","-n","15",process.execPath,worker]:[worker],
    {env:{...coreBackupStatusEnvironment(),...Object.fromEntries(["PATH","HOME","GNUPGHOME","SystemRoot","WINDIR","EINFO_BACKUP_MIN_RAM_MIB","EINFO_BACKUP_MAX_LOAD_PER_CPU","EINFO_BACKUP_MAX_IO_PSI","EINFO_BACKUP_MAX_LOOP_P99_MS","EINFO_BACKUP_MAX_HTTP_P95_MS","EINFO_BACKUP_MAX_ERROR_RATE"].filter(k=>env[k]).map(k=>[k,env[k]]))},
      stdio:["ignore","ignore","ignore","ipc"],shell:false});
  return new Promise((resolve,reject)=>{
    let value;
    child.on("message",r=>{value=r;});
    child.once("error",()=>reject(fail("Transferprozess nicht verfügbar",503)));
    child.once("close",code=>code===0&&value?.ok?resolve(value):reject(fail(value?.deferred?"Übertragung verschoben":"Externe Sicherung fehlgeschlagen",value?.deferred?409:503)));
    child.send({directory,dataDir,job,config:e,sourceFile,recipient,managedGpg,knownHosts,kind,keep});
  });
}
// Externe Sicherung löschen (Anforderung 06.12.2026). Gleiche Zielprüfung wie die
// Übertragung, eigener Kindprozess, Namen ausschließlich vom Server gebildet.
export function remoteBackupNames(target,id){
  if(!/^[a-z][a-z0-9-]*$/.test(target||"")||!/^[a-f0-9-]{36}$/.test(id||""))throw fail("Ungültige Sicherung",400);
  return ["manual","scheduled-external"].flatMap(kind=>[true,false].flatMap(encrypted=>{
    const base="einfo-"+kind+"-"+target+"-"+id;
    const {manifest,artifact,journals}=remoteBackupSuffixes(target,encrypted);
    return [base+artifact,base+journals,base+manifest];
  }));
}
export async function runProtectedRemoteDelete({dataDir,config:e,names,env=process.env,spawnWorker=spawn}){
  if(!e||!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(e.host)||!/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(e.user)||
     !path.isAbsolute(e.keyFile)||!/^\/[A-Za-z0-9._/-]+$/.test(e.remoteDir)||e.remoteDir.split("/").includes(".."))
    throw fail("Geprüftes externes Ziel nicht eingerichtet",503);
  if(!Array.isArray(names)||!names.length||names.some(n=>!REMOTE_BACKUP_NAME.test(n)))throw fail("Ungültige Sicherung",400);
  const knownHosts=path.join(dataDir,"conf","backup_known_hosts");
  await fs.access(knownHosts).catch(()=>{throw fail("SSH-Hostschlüssel vorab prüfen und hinterlegen",503);});
  const child=spawnWorker(process.execPath,[worker],{env:Object.fromEntries(["PATH","HOME","SystemRoot","WINDIR"].filter(k=>env[k]).map(k=>[k,env[k]])),
    stdio:["ignore","ignore","ignore","ipc"],shell:false});
  return new Promise((resolve,reject)=>{
    let value;
    child.on("message",r=>{value=r;});
    child.once("error",()=>reject(fail("Löschprozess nicht verfügbar",503)));
    child.once("close",code=>code===0&&value?.ok?resolve(value):reject(fail("Externe Sicherung konnte nicht gelöscht werden",503)));
    child.send({action:"delete",config:e,knownHosts,names});
  });
}
export function createDatabaseExternal({dataDir,jobs,reserve,loadConfig,env=process.env,packageMode=false,audit}){
  const root=path.resolve(dataDir);
  async function sendExternal(id,kind="manual",keep=30,actor="scheduler"){
    const job=await jobs.read(id);
    if(job.status!=="completed")throw fail("Keine vollständige Sicherung");
    const target=packageMode?"package-"+job.type:job.target;
    if(!["manual","scheduled-external"].includes(kind)||kind!=="manual"&&!["core","config","package-system"].includes(target))
      throw fail("Geo, Web-Orte und Vollpakete dürfen nicht automatisch übertragen werden");
    if(!isOperationalBackupTarget(target)&&(await readStabStatus(root)).active!==false)throw fail("Übertragung verschoben: Stabsarbeit hat Vorrang");
    const {external:config}=await loadConfig();
    const release=reserve();
    const event={id:audit?.newId(),action:"transfer",target:packageMode?"system":target,actor};
    const role=packageMode?"system":target,began=Date.now();
    const trace=(e,fields)=>{try{technicalLog("backup",e,{phase:"database-transfer",role,...fields});}catch{}};
    trace("start",{});
    try{
      await audit?.event({...event,result:"start"});
      const directory=path.join(root,"backups",packageMode?"packages":"database",id);
      const sourceFile=path.join(directory,packageMode?"package.tar":"database.dump");
      const result=await runProtectedTransfer({dataDir:root,directory,sourceFile,job:{...job,target,
        manifest:packageMode?{...job.manifest,sha256:job.sha256,bytes:job.bytes}:job.manifest},config,kind,keep,env});
      await audit?.event({...event,result:"completed"}).catch(()=>{console.error("[backup] Transfer-Audit konnte nicht gespeichert werden");});
      trace("completed",{durationMs:Date.now()-began,...(job.journals?.status==="completed"?{count:job.journals.files.length}:{})});return result;
    }catch(e){trace("failed",{durationMs:Date.now()-began,...technicalErrorFields(e),...(e.status===409&&!e.reason?{reason:"staff-active"}:{})});
      await audit?.event({...event,result:e.status===409?"deferred":"failed"}).catch(()=>{});throw e;}finally{release();}
  }
  // Extern gespeicherte Dateien dieser Sicherung (manuell und geplant) entfernen.
  sendExternal.remove=async function removeExternal(id,actor="admin",{remove=runProtectedRemoteDelete}={}){
    const release=reserve();
    try {
    const job=await jobs.read(id);
    if(job.external?.status==="running")throw fail("Externe Übertragung läuft");
    const target=packageMode?"package-"+job.type:job.target;
    const {external:config}=await loadConfig();
    const role=packageMode?"system":target;
    try{
      const result=await remove({dataDir:root,config,names:remoteBackupNames(target,id),env});
      await jobs.externalState(id,{status:"deleted",at:new Date().toISOString()});
      await audit?.event({id:audit?.newId(),action:"delete",target:role,actor,result:"completed"}).catch(()=>{});
      try{technicalLog("backup","completed",{phase:"database-delete",role,count:result.removed?.length||0});}catch{}
      return result;
    }catch(e){
      try{technicalLog("backup","failed",{phase:"database-delete",role,...technicalErrorFields(e)});}catch{}
      throw e;
    }
    } finally { release(); }
  };
  return sendExternal;
}

// Remote history is read on demand and parsed as data. Only published manifests
// with an existing object of the advertised size are considered.
const REMOTE_INVENTORY=/^einfo-(manual|scheduled-external)-(core|config|geo|webplaces|files|package-operational|package-system|package-full)-([a-f0-9-]{36})(\.plain)?\.json$/;
function remoteArtifact(name){
  const match=REMOTE_INVENTORY.exec(name);
  if(!match||!REMOTE_BACKUP_NAME.test(name))throw fail("Unzulässiges externes Sicherungsmanifest",400);
  const [,kind,target,id,plain]=match;
  const encrypted=!plain;
  const {artifact,journals,manifest}=remoteBackupSuffixes(target,encrypted);
  const base=name.slice(0,-manifest.length);
  return {kind,target,id,encrypted,file:base+artifact,journalsFile:base+journals};
}

export function parseRemoteInventory(stdout){
  return stdout.split("\n").flatMap(line=>{
    const [name,size,data]=line.split("\t");
    if(!REMOTE_INVENTORY.test(name)||!/^\d+$/.test(size??"")||!data) return [];
    const bytes=Number(size);
    try{
      const meta=JSON.parse(Buffer.from(data,"base64").toString("utf8"));
      const artifact=remoteArtifact(name);
      const dataAt=meta.snapshotWindowEndedAt??meta.completedAt;
      if(meta.encrypted!==artifact.encrypted||meta.bytes!==bytes||!Number.isSafeInteger(bytes)||bytes<=0||
         !/^[a-f0-9]{64}$/.test(meta.sha256??"")||!Number.isFinite(Date.parse(dataAt)))return [];
      return [{...artifact,name,bytes,dataAt,date:Number.isFinite(Date.parse(meta.startedAt))?meta.startedAt:dataAt,sha256:meta.sha256}];
    }catch{return [];}
  });
}

export async function inspectRemoteInventory({dataDir,config:e,exec=execFile}){
  if(!e||!/^[-a-zA-Z0-9._]+$/.test(e.host)||!/^[a-zA-Z0-9]/.test(e.host)||
     !/^[A-Za-z0-9_][A-Za-z0-9_-]*$/.test(e.user)||!Number.isInteger(e.port)||e.port<1||e.port>65535||
     !/^\/[A-Za-z0-9._/-]+$/.test(e.remoteDir)||e.remoteDir.split("/").includes(".."))
    throw fail("Externes Ziel mit absolutem Zielverzeichnis einrichten",400);
  await assertProtectedSshKey(e.keyFile);
  const knownHosts=path.join(dataDir,"conf","backup_known_hosts");
  await fs.access(knownHosts).catch(()=>{throw fail("SSH-Hostschlüssel zuerst prüfen und bestätigen",409);});
  const script="cd -- "+e.remoteDir+" || exit 1; "+
    'for name in einfo-*.json; do [ -f "$name" ] || continue; base=${name%.json}; '+
    'case "$base" in *-package-*) ext=.tar;; *-files-*) ext=.tar.gz;; *) ext=.dump;; esac; '+
    'case "$base" in *.plain) base=${base%.plain};; *) ext=$ext.gpg;; esac; '+
    'size=$(stat -c %s -- "$base$ext" 2>/dev/null) || continue; '+
    '[ "$(stat -c %s -- "$name")" -le 16384 ] || continue; '+
    'printf "%s\\t%s\\t" "$name" "$size"; base64 -w0 -- "$name"; printf "\\n"; done';
  try{
    const {stdout}=await promisify(exec)("ssh",[...backupSshOptions(e.keyFile,knownHosts),"-p",String(e.port),"--",
      e.user+"@"+e.host,script],{timeout:30000,maxBuffer:8*1024*1024,windowsHide:true});
    return parseRemoteInventory(stdout);
  }catch{throw fail("Externe Bestandsprüfung fehlgeschlagen. Verbindung und Zielverzeichnis prüfen.",502);}
}

export function remoteInventoryDeleteNames(name){
  const {file,journalsFile}=remoteArtifact(name);
  return [file,journalsFile,name];
}

export async function openRemoteArchive({dataDir,config,name}){
  const artifact=remoteArtifact(name);
  if((await readStabStatus(dataDir)).active!==false)throw fail("Download verschoben: Stabsarbeit hat Vorrang");
  const entry=(await inspectRemoteInventory({dataDir,config})).find(candidate=>candidate.name===name);
  if(!entry)throw fail("Externe Sicherung nicht verfügbar",404);
  const knownHosts=path.join(dataDir,"conf","backup_known_hosts");
  const child=spawn("ssh",[...backupSshOptions(config.keyFile,knownHosts),"-p",String(config.port),"--",
    config.user+"@"+config.host,"cat -- "+config.remoteDir.replace(/\/$/,"")+"/"+artifact.file],
    {signal:AbortSignal.timeout(3600000),stdio:["ignore","pipe","ignore"],windowsHide:true});
  return {child,entry};
}
