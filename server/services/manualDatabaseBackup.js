// Nur manueller Admin-Download; keine periodische Ausführung, kein DB-Backup im Datenverzeichnis.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { createWriteStream } from "node:fs";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import pg from "pg";
import { loadConfig } from "./postgisConfigStore.js";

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
function databaseClient(cfg, database) {
  return new pg.Client({host:cfg.host,port:Number(cfg.port),database,user:cfg.user,password:cfg.password,
    ssl:cfg.sslMode==="disabled"?false:{rejectUnauthorized:cfg.sslMode==="verify-full"},connectionTimeoutMillis:10000,query_timeout:10000});
}
async function verifyTools(client, env) {
  const version = await client.query("SHOW server_version_num");
  const versions = {};
  for (const command of ["pg_dump","pg_restore"]) {
    try { versions[command] = (await execFileAsync(executable(command), ["--version"], {env,timeout:10000,maxBuffer:8192,windowsHide:true})).stdout; }
    catch(e) { throw new Error(`${command} nicht verfügbar`,{cause:e}); }
  }
  assertMatchingMajor(version.rows[0]?.server_version_num, versions);
}
function databaseEnv(cfg) {
  // Prevent inherited PG* variables (service, options, hostaddr etc.) from silently altering the connection.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("PG")));
  return {...env,PGPASSWORD:cfg.password||"",PGSSLMODE:cfg.sslMode==="disabled"?"disable":cfg.sslMode,PGCONNECT_TIMEOUT:"10"};
}
function run(command, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable(command), args, { env, shell: false, stdio: ["ignore", "ignore", "pipe"] });
    // stderr kann vertrauliche Verbindungsdetails enthalten, nicht an den Browser geben.
    child.stderr.resume();
    const timer = setTimeout(() => child.kill("SIGKILL"), 3600000);
    child.once("error", err => { clearTimeout(timer); reject(new Error(`${command} nicht verfügbar`, { cause: err })); });
    child.once("close", code => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${command} fehlgeschlagen (Berechtigungen, Speicherplatz, Dump-Format und Client-Version prüfen; Exit ${code ?? "Signal"})`));
    });
  });
}
export async function createDatabaseDump() {
  if (busy) throw Object.assign(new Error("Eine Datenbanksicherung läuft bereits"), { status: 409 });
  busy = true;
  let dir;
  const cleanup = async () => {
    try { if (dir) await fs.rm(dir, { recursive: true, force: true }); }
    finally { busy = false; }
  };
  try {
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
    await run("pg_dump", ["--no-password", "--host", String(cfg.host), "--port", String(cfg.port), "--username", String(cfg.user), "--dbname", cfg.database, "--format=custom", "--file", file], env);
    await run("pg_restore", ["--list", file], env);
    if (!(await fs.stat(file)).size) throw new Error("Datenbanksicherung ist leer");
    return { file, name: "einfo-db-" + new Date().toISOString().replace(/[:.]/g, "-") + ".dump", cleanup };
  } catch (err) { await cleanup(); throw err; }
}

// Ausschließlich eine explizit vorbereitete, andere Zieldatenbank verwenden.
// Kein DROP DATABASE, kein pg_dump vor Restore, keine automatischen GRANTs.
export function validateRestoreTarget(config, target) {
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,62}$/.test(target || "") ||
      !config.database || target === config.database ||
      ["postgres","template0","template1"].includes(target.toLowerCase()))
    throw Object.assign(new Error("Separate, leere Restore-Zieldatenbank muss serverseitig konfiguriert sein"), {status:409});
  return target;
}
export async function databaseRestoreTarget() {
  const config = await loadConfig();
  const target = process.env.EINFO_DB_RESTORE_TARGET || "";
  try { return { enabled: true, target: validateRestoreTarget(config, target) }; }
  catch { return { enabled: false, target: null }; }
}
export async function restoreDatabaseUpload(stream, { contentLength, target } = {}) {
  if (busy) throw Object.assign(new Error("Eine Datenbankoperation läuft bereits"), {status:409});
  const cfg = await loadConfig();
  const db = validateRestoreTarget(cfg, process.env.EINFO_DB_RESTORE_TARGET);
  if (target !== db) throw Object.assign(new Error("Zieldatenbank wurde nicht bestätigt"), {status:400});
  if (!cfg.host || !cfg.user) throw new Error("PostgreSQL-Verbindung nicht vollständig konfiguriert");
  const limit = Number(process.env.EINFO_DB_RESTORE_MAX_BYTES || 20 * 1024 ** 3);
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error("Ungültiges Restore-Uploadlimit");
  if (contentLength != null && (!Number.isSafeInteger(contentLength) || contentLength < 1 || contentLength > limit))
    throw Object.assign(new Error("Ungültige oder zu große Dump-Datei"), {status:413});
  if (busy) throw Object.assign(new Error("Eine Datenbankoperation läuft bereits"), {status:409});
  busy = true;
  let dir, client;
  try {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "einfo-db-restore-"));
    await fs.chmod(dir, 0o700);
    const file = path.join(dir, "database.dump");
    let bytes = 0;
    await pipeline(stream, new Transform({transform(chunk, enc, cb) {
      bytes += chunk.length;
      if (bytes > limit) return cb(Object.assign(new Error("Dump zu groß"), {status:413}));
      cb(null,chunk);
    }}), createWriteStream(file,{flags:"wx",mode:0o600}));
    if (!bytes || (contentLength != null && bytes !== contentLength)) throw new Error("Dump leer oder unvollständig");
    const handle = await fs.open(file,"r");
    try {
      const signature = Buffer.alloc(5);
      await handle.read(signature,0,5,0);
      if (signature.toString() !== "PGDMP") throw Object.assign(new Error("Nur PostgreSQL-Custom-Dumps zulässig"), {status:400});
    } finally { await handle.close(); }
    const current = await loadConfig();
    if (JSON.stringify([current.host,current.port,current.database,current.user,current.password,current.sslMode]) !== JSON.stringify([cfg.host,cfg.port,cfg.database,cfg.user,cfg.password,cfg.sslMode]))
      throw Object.assign(new Error("Datenbank-Konfiguration wurde geändert; erneut starten"), {status:409});
    const env = databaseEnv(cfg);
    client = databaseClient(cfg,db);
    await client.connect();
    await verifyTools(client,env);
    await run("pg_restore",["--list",file],env);
    // Ziel muss leer sein, ohne PostGIS-/Anwendungserweiterungen, und exklusiv reserviert.
    const empty = await client.query(`SELECT
      NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname NOT IN ('public','information_schema') AND nspname NOT LIKE 'pg_%')
      AND NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public')
      AND NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public')
      AND NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public')
      AND NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname <> 'plpgsql')
      AND NOT EXISTS (SELECT 1 FROM pg_largeobject_metadata)
      AND NOT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()) AS empty`);
    if (!empty.rows[0]?.empty) throw Object.assign(new Error("Restore-Ziel ist nicht leer oder wird bereits verwendet"),{status:409});
    await client.end(); client=null;
    // Ohne --create/--clean: die laufende Datenbank wird nicht verändert.
    await run("pg_restore",["--no-password","--host",String(cfg.host),"--port",String(cfg.port),"--username",String(cfg.user),"--dbname",db,"--single-transaction","--exit-on-error",file],env);
    return {ok:true,target:db,activationRequired:true};
  } finally {
    try { if(client) await client.end().catch(()=>{}); if(dir) await fs.rm(dir,{recursive:true,force:true}); }
    finally { busy=false; }
  }
}
