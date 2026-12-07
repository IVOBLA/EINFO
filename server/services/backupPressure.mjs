// Advisory protection for administrative workers only. Never rejects,
 // throttles or acquires a lock on an operational HTTP request.
import fs from "node:fs/promises";
import {randomBytes,timingSafeEqual} from "node:crypto";
import path from "node:path";
import os from "node:os";
import {monitorEventLoopDelay,performance} from "node:perf_hooks";
import {readStabStatus} from "../utils/stabStatus.mjs";
import {writeFileAtomic} from "../utils/atomicFile.mjs";
const threshold=(key,fallback)=>{const n=Number(process.env[key]??fallback);return Number.isFinite(n)&&n>0?n:fallback;};
const delayed=reason=>Object.assign(Error("Sicherung verschoben: "+reason),{status:409,code:"EINFO_BACKUP_DEFERRED",reason});
const cache=new Map();
export const PRESSURE_REL="conf/backup-pressure.json";
// Fachliche Vorgabe (06.12.2026): Die Sicherung der operativen Daten (Core)
// darf weder wegen Stabsarbeit noch wegen Lastspitzen verschoben werden. Sie
// läuft weiterhin mit niedrigster CPU/IO-Priorität (ionice -c3, nice 15) und
// mit Zeit-, Größen- und Speicherreserve-Grenzen. Config, Dateien, Geo und
// Systempakete bleiben unverändert an einen ruhigen Stab gebunden.
// "files": Dateisicherung im SQL-Betrieb (Dateiablage, Core-Payloads/Anhänge).
export const isOperationalBackupTarget=target=>target==="core"||target==="files";
// Parent selects the authoritative status once at Core cutover. Backup and
// transfer subprocesses get only a read-only status token, never the
// general worker token or Core runtime credentials.
// The lifetime of an idle period is part of the backup decision. A start
// followed by an end still invalidates a dump begun in the previous period.
export const mailBackupEpoch=status=>status.active===false?
  JSON.stringify([status.scenarioId??null,status.generation??null,status.startedAt??null,status.endedAt??null,status.changedAt??null]):null;
let corePublication=null;
export async function publishCoreBackup(dataDir,epoch,publish){
  if(epoch===undefined)return publish().then(()=>true);
  if(corePublication)return corePublication(async status=>{
    if(mailBackupEpoch(status)!==epoch)return false;
    await publish();
    return true;
  });
  if(mailBackupEpoch(await readBackupStabStatus(dataDir))!==epoch)return false;
  await publish();
  return true;
}
let coreStatusProvider=null,coreStatusPort=null,coreStatusToken=null;
export function configureCoreBackupStatus({read,port,publication=null}){
  if(typeof read!=="function"||!Number.isInteger(Number(port))||Number(port)<1||Number(port)>65535)
    throw TypeError("Core-Statusquelle fehlt");
  corePublication=publication;
  coreStatusProvider=read;coreStatusPort=Number(port);coreStatusToken=randomBytes(32).toString("hex");
}
const privateLegacyFixture=()=>Boolean(process.env.NODE_TEST_CONTEXT)&&process.env.NODE_ENV!=="production";
export function coreBackupStatusEnvironment(){
  if(coreStatusProvider)return {EINFO_BACKUP_CORE_SCOPE:"1",EINFO_BACKUP_STATUS_PORT:String(coreStatusPort),EINFO_BACKUP_STATUS_TOKEN:coreStatusToken};
  // Test-only subprocess transport. A standalone worker in regular runtime
  // without the authenticated status endpoint must fail closed.
  return privateLegacyFixture()?{NODE_ENV:"test",NODE_TEST_CONTEXT:process.env.NODE_TEST_CONTEXT}:{EINFO_BACKUP_CORE_SCOPE:"1"};
}
export async function handleCoreBackupStatus(req,res){
  const token=req.get("X-EINFO-Backup-Status"),address=req.socket?.remoteAddress;
  if(!coreStatusProvider||!["127.0.0.1","::1","::ffff:127.0.0.1"].includes(address)||typeof token!=="string"||
    Buffer.byteLength(token)!==Buffer.byteLength(coreStatusToken)||!timingSafeEqual(Buffer.from(token),Buffer.from(coreStatusToken)))
    return res.status(401).json({ok:false,error:"UNAUTHORIZED"});
  const status=await readBackupStabStatus();
  res.set("Cache-Control","no-store").status(status.active===null?503:200).json(status);
}
export async function readCoreBackupStatus({read=coreStatusProvider,env=process.env,fetchImpl=globalThis.fetch}={}){
  try{
    let status;
    if(read)status=await read();
    else{
      const token=env.EINFO_BACKUP_STATUS_TOKEN,port=Number(env.EINFO_BACKUP_STATUS_PORT);
      if(!token||!Number.isInteger(port)||port<1||port>65535)throw Error("Arbeitsbereich nicht verfügbar");
      const response=await fetchImpl("http://127.0.0.1:"+port+"/api/internal/backup-status",{
        headers:{"X-EINFO-Backup-Status":token},signal:AbortSignal.timeout(3000),redirect:"error"
      });
      if(!response.ok)throw Error("Core-Stabsstatus nicht verfügbar");
      status=await response.json();
    }
    if(typeof status?.active!=="boolean")throw Error("Core-Stabsstatus ungültig");
    return status;
  }catch{return {active:null,reason:"Core-Stabsstatus nicht verifizierbar"};}
}
export async function readBackupStabStatus(dataDir){
  if(coreStatusProvider||process.env.EINFO_BACKUP_CORE_SCOPE==="1"||!privateLegacyFixture())return readCoreBackupStatus();
  try{await fs.lstat(path.join(dataDir,"conf","stab_start_pending.json"));return {active:null,reason:"Stabsstart läuft"};}catch(e){if(e.code!=="ENOENT")return {active:null,reason:"Stabsstatus nicht verifizierbar"};}
  return readStabStatus(dataDir);
}
export async function checkBackupPressure(dataDir){
  const now=Date.now(),recent=cache.get(dataDir);
  if(recent&&now-recent.at<1000){if(recent.reason)throw delayed(recent.reason);return;}
  let reason;
  if(os.freemem()<threshold("EINFO_BACKUP_MIN_RAM_MIB",256)*1024**2)reason="RAM-Reserve";
  if(os.loadavg()[0]/os.availableParallelism()>threshold("EINFO_BACKUP_MAX_LOAD_PER_CPU",2))reason="CPU-Last";
  if(process.platform==="linux"){
    const psi=await fs.readFile("/proc/pressure/io","utf8").catch(()=>null);
    const stall=Number(/^full avg10=([\d.]+)/m.exec(psi||"")?.[1]);
    if(Number.isFinite(stall)&&stall>threshold("EINFO_BACKUP_MAX_IO_PSI",25))reason="Datenträgerlast";
  }
  try{
    const sample=JSON.parse(await fs.readFile(path.join(dataDir,PRESSURE_REL),"utf8"));
    if(now-sample.at<20000&&(sample.blockedUntil>now||sample.eventLoopP99>threshold("EINFO_BACKUP_MAX_LOOP_P99_MS",100)||
      sample.count>=10&&(sample.httpP95>threshold("EINFO_BACKUP_MAX_HTTP_P95_MS",600)||sample.errorRate>threshold("EINFO_BACKUP_MAX_ERROR_RATE",0.05))))reason="Operative Lastspitze";
  }catch{}
  cache.set(dataDir,{at:now,reason});if(reason)throw delayed(reason);
}
export function monitorBackupPressure(dataDir){
  const delay=monitorEventLoopDelay({resolution:20});delay.enable();
  let samples=[],errors=0,count=0,writing=false,blockedUntil=0;
  const timer=setInterval(async()=>{
    if(writing)return;writing=true;
    const batch=samples;const n=count,e=errors;samples=[];count=0;errors=0;
    batch.sort((a,b)=>a-b);
    const eventLoopP99=delay.percentile(99)/1e6,httpP95=batch[Math.max(0,Math.ceil(batch.length*.95)-1)]||0,errorRate=n?e/n:0;delay.reset();
    const high=eventLoopP99>threshold("EINFO_BACKUP_MAX_LOOP_P99_MS",100)||n>=10&&(httpP95>threshold("EINFO_BACKUP_MAX_HTTP_P95_MS",600)||errorRate>threshold("EINFO_BACKUP_MAX_ERROR_RATE",0.05));
    if(high)blockedUntil=Date.now()+30000;
    try{await writeFileAtomic(path.join(dataDir,PRESSURE_REL),JSON.stringify({at:Date.now(),count:n,eventLoopP99,httpP95,errorRate,blockedUntil}),"utf8",{mode:0o600});}catch{}finally{writing=false;}
  },5000);timer.unref();
  const middleware=(req,res,next)=>{
    if(!req.path.startsWith("/api/")||req.path.startsWith("/api/admin/backup"))return next();
    const start=performance.now();
    res.once("finish",()=>{count++;if(res.statusCode>=500)errors++;if(samples.length<4096)samples.push(performance.now()-start);});
    next();
  };
  return {middleware,close:()=>{clearInterval(timer);delay.disable();}};
}
