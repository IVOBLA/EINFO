// Technical diagnostics: only bounded, structured metadata, never arbitrary
// console arguments, SQL, request bodies, raw URLs, credentials or stack traces.
import fs from "node:fs";
import path from "node:path";
import { getLogDirCandidates } from "./logDirectories.mjs";

const names = { server:"server.log", wms:"wms.log", backup:"BACKUP.log", restore:"POSTGRES_RESTORE.log" };
const tags = new Set(["socket","mail-archive","mail-poll","activity","auto-stop","types","Log.txt","Chatbot Proxy","etb automation","roles","auto-import","auto-config","ai-analysis","Lagekarte","FATAL","kanban","backup","mailbox","speech","weather","pegel","WMS","WMS-lite","http","background","mail-schedule","api-schedule","auto-print","line-print","scan-ki"]);
const phases = new Set(["start","validation","maintenance","upload","format","tools","archive","operator","freeze","create","restore","cutover","cleanup","resume","completed","failed","rollback","recovery-required","download","external","manual","auto","pre-restore","file-restore","file-upload","database-download","drain-timeout","prepared","file-publication","open","opened","verified","discard","discarded","retained","verification","swap","worker-bootstrap","worker-status","database-job","database-package","database-transfer","journals","database-delete"]);
const codes = new Set(["EACCES","EPERM","ENOENT","ENOSPC","EDQUOT","EIO","ECONNREFUSED","ECONNRESET","ETIMEDOUT","EPIPE","ERR_STREAM_PREMATURE_CLOSE","ERR_STREAM_DESTROYED","ERR_STREAM_WRITE_AFTER_END"]);
const restoreReasons=new Set(["foreign-session","prepared-transaction","autovacuum","lock-held","database-unavailable","restore-rights","database-acl","database-properties","unsupported-db-properties","staging-session",
  // Sicherung: feste, nicht-geheime Ursachen für die Betriebsdiagnose (kein Freitext).
  "bootstrap-missing","package-storage","backup-credentials","staff-active","resource-pressure","busy","maintenance","journal-export","manifest-mismatch","worker-failed"]);
const benchmarkFields={runId:/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,phase:/^(aborted|failed|recovery)$/,task:/^[a-z-]{1,40}$/,
  caseId:/^[a-z0-9-]{1,80}$/i,model:/^[a-z0-9._:/-]{1,200}$/i,serverId:/^[a-z0-9._-]{1,80}$/i};
export function technicalErrorFields(error) {
  const code = error?.code;
  return {
    ...(codes.has(code) || (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) && /^\d/.test(code)) ? { code } : {}),
    ...(Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599 ? { status:error.status } : {}),
    ...(error?.maintenanceRequired === true ? { maintenanceRequired:true } : {}),
    ...(restoreReasons.has(error?.reason)?{reason:error.reason}:{}),
  };
}
export function createTechnicalLogger({ directory = getLogDirCandidates()[0], maxBytes = 5*1024**2, generations = 4, onFailure = () => {} } = {}) {
  // Directory is separate from application data and database restore staging.
  const dir = path.join(directory, "technical");
  if (!Number.isSafeInteger(maxBytes) || maxBytes<1 || !Number.isSafeInteger(generations) || generations<1) throw Error("Invalid log rotation settings");
  let warned = false;
  function size(file) {
    try {
      const st = fs.lstatSync(file);
      if (!st.isFile() || st.nlink !== 1) throw Error("Not a private regular log file");
      return st.size;
    } catch (e) { if (e.code === "ENOENT") return 0; throw e; }
  }
  function record(source, event, fields = {}) {
    if (!Object.hasOwn(names,source) || !phases.has(event) && !["console","http-error","startup","shutdown","scan-ai","benchmark-run-failed"].includes(event)) return;
    const row = { at:new Date().toISOString(), source, event };
    for (const key of ["bytes","durationMs","status","exitCode","count"])
      if (Number.isSafeInteger(fields[key]) && fields[key] >= 0) row[key] = fields[key];
    if (["log","info","warn","error"].includes(fields.level)) row.level=fields.level;
    if (tags.has(fields.tag)) row.tag=fields.tag;
    if (event === "scan-ai" && source === "server") {
      if (typeof fields.field === "string" && /^(datum|zeit|nr|zu|anvon|kanal|information|informationAddition|rueckmeldung1|ergehtAnText|m[0-4]\.(massnahme|verantwortlich))$/.test(fields.field)) row.field=fields.field;
      if (["normal","sensitive","line"].includes(fields.strategy)) row.strategy=fields.strategy;
      if (["read","unreadable","truncated","error"].includes(fields.outcome)) row.outcome=fields.outcome;
    }
    // Fehlgeschlagener Benchmarklauf: Kennungen des Laufplans und die vom Modul
    // bereinigte Fehlermeldung (ohne Prompt, Antwort oder Wissensbasis-Text).
    if (event === "benchmark-run-failed" && source === "server") {
      for (const [key,pattern] of Object.entries(benchmarkFields))
        if (typeof fields[key] === "string" && pattern.test(fields[key])) row[key]=fields[key];
      if (Number.isSafeInteger(fields.caseIndex) && fields.caseIndex >= 0) row.caseIndex=fields.caseIndex;
      if (typeof fields.code === "string" && /^[A-Z_]{1,40}$/.test(fields.code)) row.failureCode=fields.code;
      if (typeof fields.message === "string") row.message=fields.message.replace(/[\u0000-\u001f\u007f]/g," ").slice(0,500);
    }
    if (phases.has(fields.phase)) row.phase=fields.phase;
    if (["core","config","geo","system"].includes(fields.role)) row.role=fields.role;
    if (restoreReasons.has(fields.reason)) row.reason=fields.reason;
    if (codes.has(fields.code) || (typeof fields.code === "string" && /^\d[0-9A-Z]{4}$/.test(fields.code))) row.code=fields.code;
    if (fields.maintenanceRequired === true) row.maintenanceRequired=true;
    if (["pg_dump","pg_restore","psql"].includes(fields.tool)) row.tool=fields.tool;
    if (["GET","POST","PUT","PATCH","DELETE","HEAD","OPTIONS"].includes(fields.method)) row.method=fields.method;
    if (httpAreas.includes(fields.area) || ["unknown","api-other","non-api"].includes(fields.area)) row.area=fields.area;
    if (routeTemplate(fields.route)) row.route=fields.route;
    const line = JSON.stringify(row)+"\n";
    try {
      fs.mkdirSync(dir,{recursive:true,mode:0o700});
      if (!fs.lstatSync(dir).isDirectory()) throw Error("Invalid log directory");
      const file = path.join(dir,names[source]);
      if (size(file)+Buffer.byteLength(line)>maxBytes) {
        for (let i=generations;i>=1;i--) {
          const from=i===1?file:file+"."+(i-1);
          if(size(from)>0) fs.renameSync(from,file+"."+i);
        }
      }
      const fd=fs.openSync(file,fs.constants.O_WRONLY|fs.constants.O_APPEND|fs.constants.O_CREAT|(fs.constants.O_NOFOLLOW||0),0o600);
      try {
        const st=fs.fstatSync(fd);
        if(!st.isFile() || st.nlink!==1) throw Error("Invalid log file");
        fs.fchmodSync(fd,0o600);
        fs.writeFileSync(fd,line);
      } finally { fs.closeSync(fd); }
      warned=false;
    } catch {
      if(!warned) { warned=true; try { onFailure(); } catch {} }
    }
  }
  return { record };
}
const rawError = console.error.bind(console);
const logger=createTechnicalLogger({onFailure:()=>rawError("[technical-logs] Logdatei nicht beschreibbar; Journal prüfen.")});
export const technicalLog = logger.record;
export function installTechnicalConsole(source) {
  technicalLog(source,"startup");
  for(const level of ["log","info","warn","error"]) {
    const original=console[level].bind(console);
    console[level]=(...args)=>{
      original(...args);
      const tag=typeof args[0]==="string" ? /^\[([^\]]{1,32})\]/.exec(args[0])?.[1] : undefined;
      // Only tagged informational messages and warnings/errors; no payloads.
      if(level==="warn" || level==="error" || (tags.has(tag) && tag!=="mail-poll"))
        technicalLog(source,"console",{level,tag,...technicalErrorFields(args.find(a=>a instanceof Error))});
    };
  }
  process.once("exit",()=>technicalLog(source,"shutdown"));
}
// Fixed API namespaces only; never persist request paths, IDs or query strings.
const httpAreas = ["admin/backup","admin/postgis","admin/speech","admin/mail","admin/mailbox","admin/textinput","admin","user","speech","mail","mailbox","weather","pegel","hydro","files","protokolle","contacts","lagekarte","llm","sim","print","tileproxy","assetproxy","textinput"];
function httpArea(url) {
  if (typeof url !== "string") return "unknown";
  const pathname=url.split("?",1)[0];
  return httpAreas.find(area=>pathname === "/api/"+area || pathname.startsWith("/api/"+area+"/")) || (pathname.startsWith("/api/") ? "api-other" : "non-api");
}
// Express route.path is the registered template, not the incoming path.
function routeTemplate(route) {
  return typeof route === "string" && route.length <= 150 && /^\/[a-zA-Z0-9_/:.-]*$/.test(route) ? route : undefined;
}
export function technicalHttpErrors(source, record=technicalLog) {
  return (req,res,next)=>{
    const start=Date.now();
    res.once("finish",()=>{
      if(res.statusCode>=400) record(source,"http-error",{status:res.statusCode,method:req.method,durationMs:Date.now()-start,area:httpArea(req.originalUrl),route:routeTemplate(req.route?.path)});
    });
    next();
  };
}
