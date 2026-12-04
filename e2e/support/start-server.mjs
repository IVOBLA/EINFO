// Startet einen ISOLIERTEN ESAS-Testserver (eigener Datenordner, eigener Port).
//
// Warum so aufwendig? server/loadEnv.mjs lädt server/dot.env mit override:true. Damit würde
// dort stehendes DATA_DIR=./data jede von außen gesetzte Variable überschreiben und der Test
// würde die ECHTEN Betriebsdaten (server/data) benutzen. Wir bauen deshalb ein temporäres
// Server-Root (ohne dot.env/.env/data) und starten server.js daraus.
// Windows-tauglich: Dateien werden KOPIERT (Datei-Symlinks brauchen unter Windows Adminrechte),
// nur node_modules/dist werden als Verzeichnis-Junction verlinkt (ohne Adminrechte möglich).
import { randomUUID } from "node:crypto";
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Reject unsafe CI configuration before any filesystem changes.
const coreSql=process.env.E2E_CORE_SQL==="1";
if(coreSql&&(process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.E2E_PERF_FIXTURE==="1"))
  throw new Error("Core browser tests require a fresh isolated CI database without load fixtures");
if (process.env.E2E_CI_CONTACTS_DB === "1" &&
    (process.env.GITHUB_ACTIONS !== "true" || process.env.E2E_DATA_DIR ||
     process.env.E2E_BASE_URL || process.env.E2E_REUSE === "1" ||
     process.env.E2E_NO_SERVER === "1")) {
  throw new Error("CI contacts database requires a fresh isolated GitHub Actions test server");
}

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, "..", "..");
const SERVER = path.join(REPO, "server");
const PORT = String(process.env.E2E_PORT || 4141);
if (!fs.existsSync(path.join(REPO, "node_modules"))) {
  console.error(`[e2e] ${path.join(REPO, "node_modules")} fehlt – bitte im Repo-Root einmal "npm install" ausführen (Client-Build und Server brauchen die Abhängigkeiten).`);
  process.exit(1);
}
if (!fs.existsSync(path.join(SERVER, "server.js"))) {
  console.error(`[e2e] ${SERVER}${path.sep}server.js nicht gefunden – der Ordner e2e/ muss direkt im EINFO-Repo-Root liegen (neben client/ und server/).`);
  process.exit(1);
}
// Verzeichnis-Link, der unter Linux (symlink) und Windows (junction, ohne Adminrechte) funktioniert
const linkDir = (target, linkPath) => fs.symlinkSync(target, linkPath, "junction");

// 1) Client in einen EIGENEN Ordner bauen (server/dist bleibt unangetastet – Vite leert outDir!)
const DIST = process.env.E2E_DIST_DIR ? path.resolve(process.env.E2E_DIST_DIR) : path.join(here, "..", ".build", "dist");
if (!fs.existsSync(path.join(DIST, "index.html")) || process.env.E2E_REBUILD === "1") {
  console.log(`[e2e] Baue Client nach ${DIST} …`);
  // execSync mit Kommandozeile: findet unter Windows automatisch npx.cmd (execFileSync("npx") scheitert dort mit ENOENT)
  execSync(`npx vite build --outDir "${DIST}" --emptyOutDir`, { cwd: path.join(REPO, "client"), stdio: "inherit" });
}

// 2) Temporäres Server-Root
const root = fs.mkdtempSync(path.join(os.tmpdir(), "esas-e2e-"));
const srv = path.join(root, "server");
fs.mkdirSync(srv);
linkDir(path.join(REPO, "node_modules"), path.join(root, "node_modules"));
const SKIP = new Set(["dist", "data", "dot.env", "dot.env.local", ".env", ".ENV", "node_modules"]);
for (const name of fs.readdirSync(SERVER)) {
  if (SKIP.has(name)) continue;
  fs.cpSync(path.join(SERVER, name), path.join(srv, name), { recursive: true });
}
linkDir(DIST, path.join(srv, "dist"));
if (fs.existsSync(path.join(SERVER, "node_modules"))) linkDir(path.join(SERVER, "node_modules"), path.join(srv, "node_modules"));

// Refuse external/custom data locations before touching the configured data directory.
if(process.env.E2E_PERF_FIXTURE==="1" &&
   (process.env.E2E_DATA_DIR || process.env.E2E_REUSE==="1" || process.env.E2E_NO_SERVER==="1" || process.env.E2E_BASE_URL))
  throw new Error("Performance fixture requires a fresh isolated local test server");

// 3) Frischer Datenordner: Konfiguration + Initialzustand, aber KEINE Benutzer/Master
const data = process.env.E2E_DATA_DIR ? path.resolve(process.env.E2E_DATA_DIR) : path.join(root, "data");
fs.mkdirSync(data, { recursive: true });
fs.cpSync(path.join(SERVER, "data", "conf"), path.join(data, "conf"), { recursive: true });
const initial = path.join(SERVER, "data", "initial");
if(!coreSql){
for (const f of fs.readdirSync(initial)) {
  if (/^User_/i.test(f)||/\.enc\.json$/i.test(f)) continue;
  fs.cpSync(path.join(initial, f), path.join(data, f), { recursive: true });
}
fs.mkdirSync(path.join(data, "user"), { recursive: true });
fs.writeFileSync(path.join(data, "protocol.json"), "[]");
fs.writeFileSync(path.join(data,"conf","stab_status.json"),JSON.stringify({active:false}));
}else{
  // Poison legacy state, never seed operative SQL from JSON. Startup must
  // provision an empty workspace and all browser actions must use Core.
  for(const f of ["board.json","protocol.json","vehicles-extra.json","vehicles-overrides.json"])
    fs.writeFileSync(path.join(data,f),"retired operational file");
}
if(process.env.E2E_PERF_FIXTURE==="1"){
  // Direct fixture preparation ONLY in a new, private temporary test server. No endpoint or production flag.
  const {seedPerformanceFixture}=await import("./performance-fixture.mjs");
  await seedPerformanceFixture(data,Number(process.env.E2E_PERF_N||300));
  // Exclude external network traffic from the reproducible local benchmark.
  for(const name of ["weather","pegel"]){
    const file=path.join(data,"conf",name+".json");
    const cfg=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,"utf8")):{};
    fs.writeFileSync(file,JSON.stringify({...cfg,enabled:false}));
  }
}
let databaseEnv={},cleanupDb=async()=>{};
if (process.env.E2E_CI_CONTACTS_DB === "1") {
  const {default:pg}=await import("pg");
  const {provisionDatabaseArchitecture}=await import("../../server/db/provision.mjs");
  const cfg={host:"127.0.0.1",port:5432,user:"einfo_ci",password:"einfo_ci_only",database:"einfo_ci",connectionTimeoutMillis:5000};
  const connect=async database=>{const c=new pg.Client({...cfg,database});await c.connect();return c;};
  const admin=await connect("einfo_ci");
  try{
    databaseEnv=await provisionDatabaseArchitecture({admin,connectOwner:connect});
  }finally{await admin.end();}
  const policyDb=await connect("einfo_config");
  try{await policyDb.query("UPDATE public.session_policy SET idle_minutes=240 WHERE singleton");}
  finally{await policyDb.end();}
  const backupMode=process.env.E2E_BACKUP_LOAD_MODE;
  if(backupMode){
    if(!["baseline","internal","external","both"].includes(backupMode)||process.env.E2E_PERF_FIXTURE!=="1")throw Error("Isolierter Backup-Lasttest erforderlich");
    const {createDatabaseBackupJobs}=await import("../../server/services/databaseBackupJobs.mjs");
    const {backupDatabaseTarget}=await import("../../server/db/backupTargets.mjs");
    const jobs=createDatabaseBackupJobs({dataDir:data,resolveTarget:(target,kind)=>backupDatabaseTarget(target,kind,databaseEnv),reserve:()=>()=>{}});
    const {checkBackupPressure}=await import("../../server/services/backupPressure.mjs");
    for(let i=0;;i++){try{await checkBackupPressure(data);break;}catch(e){if(i>=60)throw e;await new Promise(r=>setTimeout(r,2000));}}
    const job=await jobs.start("core","manual");
    if((await jobs.wait(job.id)).status!=="completed")throw Error("Isolierter echter Ausgangsdump fehlgeschlagen");
    const scenarioId="load-"+randomUUID(),generation=randomUUID(),startedAt=new Date().toISOString();
    const core=await connect("einfo_core");
    try{await core.query(`INSERT INTO public.einfo_etb(id,scenario_id,nr,direction,address,information,notes,stab,event,actor_id,actor_name,actor_roles,request_id,request_payload,lifecycle_key,sender)
      VALUES($1,$2,1,'intern','Teststab','Stabsarbeit aufgenommen','','Teststab','Lasttest','fixture','Teststab',ARRAY['LTSTB'],$3,$4,'start','Teststab')`,[generation,scenarioId,randomUUID(),JSON.stringify({kind:"start",lifecycleStartedAt:startedAt})]);}finally{await core.end();}
    fs.writeFileSync(path.join(data,"scenario_config.json"),JSON.stringify({scenarioId,dienststelle:"Teststab",einsatztitel:"Lasttest"}));
    fs.writeFileSync(path.join(data,"conf","stab_status.json"),JSON.stringify({active:true,scenarioId,generation,startedAt}));
    const schedule={};
    for(const target of ["core","config","system"])for(const dest of ["internal","external"])schedule[target+":"+dest]={enabled:target!=="system"&&(backupMode===dest||backupMode==="both"),normalMinutes:1,activeMinutes:1,keep:5,at:"00:00"};
    const configDb=await connect("einfo_config");
    try{
      await configDb.query("INSERT INTO public.module_settings(module,revision,settings,changed_by) VALUES('databaseBackupSchedule',1,$1::jsonb,'fixture')",
        [JSON.stringify(schedule)]);
      await configDb.query("INSERT INTO public.module_settings(module,revision,settings,changed_by) VALUES('fileBackup',1,$1::jsonb,'fixture')",
        [JSON.stringify({enabled:false,external:{enabled:false}})]);
    }finally{await configDb.end();}
  }
  cleanupDb=async()=>{
    const db=await connect("einfo_ci");
    try {
      // The CI safety gate above rejects every custom server/data location.
      // Only DBs successfully created by this exact process may be removed.
      for(const role of ["core","geo","config"])await db.query('DROP DATABASE "einfo_'+role+'"');
      for(const key of Object.keys(databaseEnv).filter(k=>k.endsWith("_USER"))){
        const user=databaseEnv[key];
        if(/^einfo_[a-z_]+$/.test(user))await db.query('DROP ROLE "'+user+'"');
      }
    }finally{await db.end();}
  };
}

// Private, unique handoff of the actual isolated data directory to load-test workers.
const manifest = process.env.E2E_PERF_FIXTURE === "1" && process.env.E2E_REALISTIC_MODE
  ? process.env.E2E_JOURNAL_MANIFEST : null;
if (manifest) {
  if (path.dirname(manifest) !== os.tmpdir() || !/^einfo-journal-[0-9a-f-]{36}\.txt$/i.test(path.basename(manifest)))
    throw new Error("Ungültiger Journal-Manifestpfad");
  fs.writeFileSync(manifest, data, { mode: 0o600, flag: "wx" });
  process.on("exit", () => { try { fs.unlinkSync(manifest); } catch {} });
}
console.log(`[e2e] Datenordner: ${data}`);

const env = {
  ...process.env,
  ...databaseEnv,
  PORT,
  DATA_DIR: data,
  NODE_ENV:"test",
  EINFO_LEGACY_FIXTURE:coreSql?"0":"1",
  KANBAN_COOKIE_SECURE: "0",
  // Keine externen Abhängigkeiten im Test
  FF_ONCE: "1",
  CHATBOT_AUTOSTART: "0",
  PUPPETEER_SKIP_DOWNLOAD: "1",
};
const child = spawn(process.execPath, [path.join(srv, "server.js")], {
  cwd: srv, env, stdio: "inherit",
});
let stopped=false;
const stop=()=>{if(stopped)return;stopped=true;try{child.kill("SIGTERM");}catch{}};
if(process.platform==="win32")process.on("SIGBREAK",stop);
process.on("SIGTERM",stop);process.on("SIGINT",stop);
child.on("exit",async code=>{
  let failed=false;
  if(coreSql)for(const f of ["board.json","protocol.json","vehicles-extra.json","vehicles-overrides.json"]){
    try{if(fs.readFileSync(path.join(data,f),"utf8")!=="retired operational file")throw Error("changed");}
    catch{failed=true;console.error("[e2e] SQL browser fixture changed a retired operational file:",f);}
  }
  try{await cleanupDb();}catch{failed=true;console.error("[e2e] isolated DB cleanup failed");}
  try{fs.rmSync(root,{recursive:true,force:true});}catch{}
  process.exit(failed?1:code??0);
});
