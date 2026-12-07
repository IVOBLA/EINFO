// Shared PostgreSQL tool runner. No HTTP handling and no application data access
// except through the caller's explicit payload-validation callback.
import { technicalLog, technicalErrorFields } from "../utils/technicalLogger.mjs";
import os from "node:os";
import path from "node:path";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { createWriteStream, createReadStream } from "node:fs";
import { Transform, Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import pg from "pg";
import {payloadValidationCommand} from "./restorePayloadValidation.mjs";
export const execFileAsync = promisify(execFile);
export function executable(command) {
  const dir = process.env.EINFO_PG_BIN_DIR;
  return dir ? path.join(path.resolve(dir), command + (process.platform === "win32" ? ".exe" : "")) : command;
}
export async function readRestoreArchiveToc(file, env) {
  return (await execFileAsync(executable("pg_restore"),["--list",file],{env,timeout:60000,maxBuffer:64*1024**2})).stdout;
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
export function databaseClient(cfg, database, queryTimeout = 10000) {
  return new pg.Client({host:cfg.host,port:Number(cfg.port),database,user:cfg.user,password:cfg.password,
    ssl:cfg.sslMode==="disabled"?false:{rejectUnauthorized:cfg.sslMode==="verify-full"},connectionTimeoutMillis:10000,query_timeout:queryTimeout});
}
export async function verifyTools(client, env, restore = false) {
  const version = await client.query("SHOW server_version_num");
  const versions = {};
  for (const command of ["pg_dump","pg_restore", ...(restore ? ["psql"] : [])]) {
    try { versions[command] = (await execFileAsync(executable(command), ["--version"], {env,timeout:10000,maxBuffer:8192,windowsHide:true})).stdout; }
    catch(e) { throw new Error(`${command} nicht verfügbar`,{cause:e}); }
  }
  assertMatchingMajor(version.rows[0]?.server_version_num, versions);
}
export function databaseEnv(cfg) {
  // Prevent inherited PG* variables (service, options, hostaddr etc.) from silently altering the connection.
  const env = Object.fromEntries(["PATH","SystemRoot","WINDIR"].filter(key=>process.env[key]!==undefined).map(key=>[key,process.env[key]]));
  return {...env,PGPASSWORD:cfg.password||"",PGPASSFILE:os.devNull,PGSSLMODE:cfg.sslMode==="disabled"?"disable":cfg.sslMode,PGCONNECT_TIMEOUT:"10"};
}
export function run(command, args, env, source="restore") {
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
export async function restoreSql(cfg, database, sql, env, freeze, validation="",payloadCheck) {
  const child = spawn(executable("psql"), ["--no-psqlrc","--no-password",
    "--host",String(cfg.host),"--port",String(cfg.port),"--username",String(cfg.user),
    "--dbname",database,"--set","ON_ERROR_STOP=1","--quiet","--tuples-only","--no-align","--file=-"],
    {env,shell:false,stdio:["pipe","pipe","pipe"]});
  child.stderr.resume();
  child.stdin.on("error",()=>{});
  const manifest=payloadValidationCommand(payloadCheck?.role);
  const manifestFile=sql+".refs";
  let outputBytes=0;
  const capture=manifest?pipeline(child.stdout,new Transform({transform(chunk,_enc,cb){
    outputBytes+=chunk.length;
    if(outputBytes>128*1024**2)return cb(new Error("Dateireferenz-Manifestausgabe zu groß"));
    cb(null,chunk);
  }}),createWriteStream(manifestFile,{flags:"wx",mode:0o600})).then(()=>null,err=>{
    child.kill("SIGKILL");return err;
  }):null;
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
      yield "\n"+validation+(manifest?.sql||"");
    })()),child.stdin);
    if (!await exit) throw new Error("psql-Restore fehlgeschlagen");
    if(capture){
      if(await capture)throw new Error("Dateireferenz-Manifest konnte nicht gelesen werden");
      await payloadCheck.verifyManifest({role:payloadCheck.role,file:manifestFile,marker:manifest.marker});
    }
  } catch(e) {
    child.kill("SIGKILL");
    await exit;
    if(capture)await capture;
    throw e;
  } finally { clearTimeout(timer); }
}


// Static validation shared by the in-process development adapter and the
// privileged worker; named dollar quotes avoid accidental delimiter changes.
export const INACTIVE_CORE_PACKAGE_SQL="\nDO $einfo_package$ BEGIN IF NOT EXISTS (SELECT 1 FROM public.scenario_state WHERE singleton AND NOT active) THEN RAISE EXCEPTION 'Active package'; END IF; END $einfo_package$;\n";
