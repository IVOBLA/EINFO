import { technicalLog, technicalErrorFields } from "../utils/technicalLogger.mjs";
// Nur manueller Admin-Download; keine periodische Ausführung, kein DB-Backup im Datenverzeichnis.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { createWriteStream, createReadStream } from "node:fs";
import { Transform, Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import pg from "pg";
import { loadConfig, lockDatabaseConfig } from "./postgisConfigStore.js";
import { replaceDatabase, assertSupportedArchive } from "./postgresRestoreSwap.js";
import { resolveTypedRestore } from "../db/restoreTargets.mjs";
import { verifyDatabaseIdentity,readDatabaseBootstrap,DATABASE_ROLES } from "../db/registry.mjs";
import { readStabStatus } from "../utils/stabStatus.mjs";

let busy = false;
const execFileAsync = promisify(execFile);
function executable(command) {
  const dir = process.env.EINFO_PG_BIN_DIR;
  return dir ? path.join(path.resolve(dir), command + (process.platform === "win32" ? ".exe" : "")) : command;
}
export function postgresToolMajor(version) {
  const m = /\(PostgreSQL\)\s+(\d+)/.exec(String(version));
  if (!m || Number(m[1]) < 10) throw new Error("PostgreSQL-Clientversion nicht ermittelbar");
  return Number(m[1]);
}
export function assertMatchingMajor(serverVersionNum, versions) {
  const major = Math.floor(Number(serverVersionNum) / 10000);
  if (!Number.isInteger(major) || major < 10) throw new Error("PostgreSQL-Serverversion nicht ermittelbar");
  for (const [command, version] of Object.entries(versions)) {
    const toolMajor = postgresToolMajor(version);
    if (toolMajor !== major) throw Object.assign(new Error(`${command}: Client ${toolMajor} passt nicht zu PostgreSQL ${major}. EINFO_PG_BIN_DIR auf passende Werkzeuge setzen.`), {status:409});
  }
}
function databaseClient(cfg, database, queryTimeout = 10000) {
  return new pg.Client({host:cfg.host,port:Number(cfg.port),database,user:cfg.user,password:cfg.password,
    ssl:cfg.sslMode==="disabled"?false:{rejectUnauthorized:cfg.sslMode==="verify-full"},connectionTimeoutMillis:10000,query_timeout:queryTimeout});
}
async function verifyTools(client, env, restore = false) {
  const version = await client.query("SHOW server_version_num");
  const versions = {};
  for (const command of ["pg_dump","pg_restore", ...(restore ? ["psql"] : [])]) {
    try { versions[command] = (await execFileAsync(executable(command), ["--version"], {env,timeout:10000,maxBuffer:8192,windowsHide:true})).stdout; }
    catch(e) { throw new Error(`${command} nicht verfügbar`,{cause:e}); }
  }
  assertMatchingMajor(version.rows[0]?.server_version_num, versions);
}
function databaseEnv(cfg) {
  // Prevent inherited PG* variables (service, options, hostaddr etc.) from silently altering the connection.
  const env = Object.fromEntries(["PATH","SystemRoot","WINDIR"].filter(key=>process.env[key]!==undefined).map(key=>[key,process.env[key]]));
  return {...env,PGPASSWORD:cfg.password||"",PGPASSFILE:os.devNull,PGSSLMODE:cfg.sslMode==="disabled"?"disable":cfg.sslMode,PGCONNECT_TIMEOUT:"10"};
}
function run(command, args, env, source="restore") {
  return new Promise((resolve, reject) => {
    const child = spawn(executable(command), args, { env, shell: false, stdio: ["ignore", "ignore", "pipe"] });
    // stderr kann vertrauliche Verbindungsdetails enthalten, nicht an den Browser geben.
    child.stderr.resume();
    const timer = setTimeout(() => child.kill("SIGKILL"), 3600000);
    child.once("error", err => { clearTimeout(timer); technicalLog(source,"failed",{tool:command,...technicalErrorFields(err)}); reject(new Error(`${command} nicht verfügbar`, { cause: err })); });
    child.once("close", code => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else { technicalLog(source,"failed",{tool:command,exitCode:code}); reject(new Error(`${command} fehlgeschlagen (Berechtigungen, Speicherplatz, Dump-Format und Client-Version prüfen; Exit ${code ?? "Signal"})`)); }
    });
  });
}
// Keep one psql connection open while the maintenance connection closes the
// staging database to new sessions. No SQL is executed before that barrier.
async function restoreSql(cfg, database, sql, env, freeze, validation="") {
  const child = spawn(executable("psql"), ["--no-psqlrc","--no-password",
    "--host",String(cfg.host),"--port",String(cfg.port),"--username",String(cfg.user),
    "--dbname",database,"--set","ON_ERROR_STOP=1","--quiet","--tuples-only","--no-align","--file=-"],
    {env,shell:false,stdio:["pipe","pipe","pipe"]});
  child.stderr.resume();
  child.stdin.on("error",()=>{});
  let readyResolve, readyReject, output = "";
  const ready = new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject;});
  let connected = false;
  child.stdout.on("data", chunk => {
    if (connected) return;
    output += chunk.toString();
    const match = /(?:^|\n)EINFO_READY_(\d+)\r?\n/.exec(output);
    if (match) { connected = true; readyResolve(Number(match[1])); }
    else if (output.length > 4096) readyReject(new Error("psql-Verbindungsprüfung fehlgeschlagen"));
  });
  const exit = new Promise(resolve => {
    child.once("error",err=>{technicalLog("restore","failed",{tool:"psql",...technicalErrorFields(err)});readyReject(new Error("psql nicht verfügbar"));resolve(false);});
    child.once("close",code=>{if(code!==0)technicalLog("restore","failed",{tool:"psql",exitCode:code});readyReject(new Error("psql-Verbindung beendet"));resolve(code===0);});
  });
  const timer = setTimeout(()=>{readyReject(new Error("psql-Zeitlimit"));child.kill("SIGKILL");},3600000);
  try {
    child.stdin.write("SELECT 'EINFO_READY_' || pg_catalog.pg_backend_pid();\n");
    const pid = await ready;
    await freeze(pid);
    await pipeline(Readable.from((async function*(){
      yield* createReadStream(sql);
      yield "\n"+validation;
    })()),child.stdin);
    if (!await exit) throw new Error("psql-Restore fehlgeschlagen");
  } catch(e) {
    child.kill("SIGKILL");
    await exit;
    throw e;
  } finally { clearTimeout(timer); }
}

export async function createDatabaseDump() {
  if (busy) throw Object.assign(new Error("Eine Datenbanksicherung läuft bereits"), { status: 409 });
  busy = true;
  let dir, unlockConfig, cleanupPromise;
  const cleanup = () => cleanupPromise ||= (async () => {
    try { if (dir) await fs.rm(dir, { recursive: true, force: true, maxRetries:3, retryDelay:100 }); }
    finally { unlockConfig?.(); busy = false; }
  })();
  try {
    unlockConfig = lockDatabaseConfig();
    const cfg = await loadConfig();
    if (!cfg.database || !cfg.user || !cfg.host || !/^[a-zA-Z0-9_.-]+$/.test(cfg.database))
      throw new Error("PostgreSQL-Verbindung nicht vollständig konfiguriert");
    const env = databaseEnv(cfg);
    const source = databaseClient(cfg,cfg.database);
    try { await source.connect(); await verifyTools(source,env); }
    finally { await source.end().catch(()=>{}); }
    // Keine Filter für Tabellen oder Schemas. Kein Shell-Parsing.
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "einfo-db-manual-"));
    await fs.chmod(dir, 0o700);
    const file = path.join(dir, "database.dump");
    await run("pg_dump", ["--no-password", "--host", String(cfg.host), "--port", String(cfg.port), "--username", String(cfg.user), "--dbname", cfg.database, "--format=custom", "--file", file], env,"backup");
    await run("pg_restore", ["--list", file], env,"backup");
    if (!(await fs.stat(file)).size) throw new Error("Datenbanksicherung ist leer");
    return { file, name: "einfo-db-" + new Date().toISOString().replace(/[:.]/g, "-") + ".dump", cleanup };
  } catch (err) { await cleanup(); throw err; }
}

// Nur die aktive Konfiguration ist autoritativ; kein frei wählbares oder separates Ziel.
export function validateRestoreTarget(config, target) {
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,62}$/.test(target || "") ||
      !config.database || target !== config.database ||
      ["postgres","template0","template1"].includes(target.toLowerCase()))
    throw Object.assign(new Error("Nur die konfigurierte EINFO-Datenbank ist als Restore-Ziel zulässig"), {status:409});
  return target;
}
export async function databaseRestoreTarget() {
  const config = await loadConfig();
  const target = config.database;
  try { return { enabled: true, target: validateRestoreTarget(config, target) }; }
  catch { return { enabled: false, target: null }; }
}
// The upload and format checks happen before entering maintenance. A restore
// is allowed only on explicitly confirmed idle Stab, and checks again after drain.
export async function restoreDatabaseUpload(stream, { contentLength, role, target, trusted = false, quiesce, journal, dataDir, env=process.env } = {}) {
  if (busy) throw Object.assign(new Error("Eine Datenbankoperation läuft bereits"), {status:409});
  if (trusted !== true) throw Object.assign(new Error("Vertrauenswürdige Herkunft des Dumps muss bestätigt werden"), {status:400});
  if (!dataDir || !quiesce) throw Object.assign(new Error("Restore-Wartung nicht eingerichtet"),{status:503});
  const {cfg,operator}=resolveTypedRestore(role,target,env);
  const checkIdle=async()=>{
    if((await readStabStatus(dataDir)).active!==false)
      throw Object.assign(new Error("Rücksicherung nur außerhalb aktiver Stabsarbeit"),{status:409});
  };
  await checkIdle();
  busy = true;
  const started=Date.now();
  let phase="start", completed=false, failed=false;
  const step=(next,fields={})=>{phase=next;technicalLog("restore",next,{role,target,...fields});};
  step("start",{bytes:contentLength});
  let entered = false, maintenance = false, dir, client;
  try {
    const limit = Number(env.EINFO_DB_RESTORE_MAX_BYTES || 20 * 1024 ** 3);
    if (!Number.isSafeInteger(limit) || limit < 1) throw new Error("Ungültiges Restore-Uploadlimit");
    if (contentLength != null && (!Number.isSafeInteger(contentLength) || contentLength < 1 || contentLength > limit))
      throw Object.assign(new Error("Ungültige oder zu große Dump-Datei"), {status:413});
    const root=path.join(path.resolve(dataDir),"backups","restore-staging");
    await fs.mkdir(root,{recursive:true,mode:0o700});
    const stat=await fs.lstat(root);
    if(!stat.isDirectory()||stat.isSymbolicLink()||(stat.mode&0o077))throw new Error("Restore-Verzeichnis ungeschützt");
    const space=async(required=512*1024**2)=>{
      const st=await fs.statfs(root),type=Number(st.type)>>>0;
      if([0x01021994,0x858458f6].includes(type)||Number(st.bavail)*Number(st.bsize)<required)
        throw Object.assign(new Error("Restore benötigt persistenten freien Speicherplatz"),{status:507});
    };
    await space((contentLength||0)+512*1024**2);
    dir=await fs.mkdtemp(path.join(root,"restore-"));
    await fs.chmod(dir,0o700);
    const file=path.join(dir,"database.dump");
    let bytes=0, checked=0;
    step("upload");
    await pipeline(stream,new Transform({transform(chunk,_enc,cb){
      bytes+=chunk.length;
      if(bytes>limit)return cb(Object.assign(new Error("Dump zu groß"),{status:413}));
      if(bytes-checked>=16*1024**2){checked=bytes;space().then(()=>cb(null,chunk),cb);}
      else cb(null,chunk);
    }}),createWriteStream(file,{flags:"wx",mode:0o600}));
    if (!bytes || (contentLength != null && bytes !== contentLength)) throw Object.assign(new Error("Dump leer oder unvollständig"),{status:400});
    step("format",{bytes});
    const handle=await fs.open(file,"r");
    try{
      const signature=Buffer.alloc(5);
      await handle.read(signature,0,5,0);
      if(signature.toString()!=="PGDMP")throw Object.assign(new Error("Nur PostgreSQL-Custom-Dumps zulässig"),{status:400});
    }finally{await handle.close();}
    step("tools");
    const pgEnv=databaseEnv(cfg);
    client=databaseClient(cfg,cfg.database);
    await client.connect();
    await verifyDatabaseIdentity(client,cfg);
    await verifyTools(client,pgEnv,true);
    await client.end();client=null;
    step("archive");
    let toc;
    try{toc=(await execFileAsync(executable("pg_restore"),["--list",file],{env:pgEnv,timeout:60000,maxBuffer:64*1024**2,windowsHide:true})).stdout;}
    catch{throw Object.assign(new Error("Dump-Inhaltsverzeichnis ungültig oder zu groß"),{status:400});}
    assertSupportedArchive(toc);
    if(!/^\s*\d+;\s+\d+\s+\d+\s+TABLE DATA einfo_meta database_identity /m.test(toc))
      throw Object.assign(new Error("Kein vollständiger EINFO-Datenbankdump"),{status:400});
    step("maintenance");
    await checkIdle();
    await quiesce.enter();entered=true;
    await checkIdle();
    await space();
    step("operator");
    await replaceDatabase({cfg:operator,expected:cfg,file,dir,env:databaseEnv(operator),run,restoreSql,
      connect:(config,database)=>databaseClient(config,database,3600000),
      journal:async record=>{if(record)step(record.phase);await journal?.(record);}});
    // Reconnect using the normal login before releasing the maintenance gate.
    try{
      for(const currentRole of DATABASE_ROLES){
        const check=readDatabaseBootstrap(env,[currentRole])[currentRole];
        client=databaseClient(check,check.database);await client.connect();await verifyDatabaseIdentity(client,check);
        await client.end();client=null;
      }
      await quiesce.verify?.(role);
      await journal?.(null);
    }catch{
      // The durable swap journal still contains both OIDs and the verification phase.
      throw Object.assign(new Error("Rücksicherung durchgeführt; Wiederanlaufprüfung fehlgeschlagen. Wartung bleibt aktiv."),{status:503,maintenanceRequired:true});
    }
    completed=true;
    return {ok:true,target,role,activationRequired:false};
  }catch(e){
    failed=true;maintenance=!!e.maintenanceRequired;
    technicalLog("restore",maintenance?"recovery-required":"failed",{phase,role,target,durationMs:Date.now()-started,...technicalErrorFields(e)});
    if(e.status)throw e;
    throw Object.assign(new Error("PostgreSQL-Rücksicherung fehlgeschlagen. Dump, Werkzeuge und Verbindung prüfen."),{status:500});
  }finally{
    try{
      try{if(client)await client.end().catch(()=>{});if(dir)await fs.rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
      finally{try{if(entered&&!maintenance)await quiesce.leave();}finally{busy=maintenance;}}
    }catch(e){technicalLog("restore","failed",{phase:"cleanup",...technicalErrorFields(e)});throw e;}
    if(completed&&!failed)technicalLog("restore","completed",{role,target,durationMs:Date.now()-started});
  }
}
