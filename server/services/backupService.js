import {isRetiredConfigPath} from "../utils/retiredConfigFiles.mjs";
import { technicalLog, technicalErrorFields } from "../utils/technicalLogger.mjs";
// server/services/backupService.js
// Automatische Sicherung der Betriebsdaten (server/data) mit Rotation, Rücksicherung
// und optionalem externen Upload per SFTP/SSH (scp/ssh des Betriebssystems, Schlüssel-Login).
//
// Sicherheitsprinzipien (zentrale Funktion, darf nie zu einem Ausfall führen):
//  - Die Sicherung LIEST nur (Kopie in ein Zwischenverzeichnis, dann tar.gz) – es wird nie in
//    Betriebsdateien geschrieben und kein Dienst angehalten.
//  - Jede Kopie wird gegen das Original geprüft (Größe + mtime) und JSON wird geparst;
//    ist etwas im Fluss, wird die Datei erneut kopiert. Gelingt das nicht, entsteht KEINE Sicherung.
//  - Sicherungsarchive entstehen als *.part und werden erst nach Erfolg umbenannt.
//  - Rücksicherung: keine automatische Vor-Sicherung, Prüfung des
//    Archivs, dann dateiweise atomares Ersetzen unter dem Protokoll-Lock.
//  - Alle Fehler werden protokolliert und nach außen gemeldet, nie als unbehandelte Exception geworfen
//    (Scheduler). Kill-Switch: Umgebungsvariable BACKUP_AUTO=off schaltet nur die Automatik ab.

import fs from "fs/promises";
import { createReadStream, constants } from "fs";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createWriteStream } from "node:fs";
import os from "os";
import path from "path";
import { spawn } from "child_process";
import { createHash,randomUUID } from "node:crypto";
import { writeFileAtomic, withProtocolLock, withJsonFileLock } from "../utils/atomicFile.mjs";
import {assertProtectedSshKey,backupSshOptions,createBackupCredentials,gpgFingerprint} from "./backupCredentials.mjs";
import {runProtectedTransfer,runProtectedRemoteDelete,remoteBackupNames} from "./databaseExternal.mjs";
import {stageFileBackup,requireIdle} from "./fileBackupProcess.mjs";
import {alignBackupSchedule} from "./backupCalendar.mjs";
import { STAB_STATUS_REL } from "../utils/stabStatus.mjs";
import {readBackupStabStatus as readStabStatus} from "./backupPressure.mjs";

import {createConfigModuleStore} from "./configModuleStore.mjs";
const fileBackupConfig=createConfigModuleStore("fileBackup");

export const BACKUP_PREFIX = "esas-backup-";
export const BACKUP_SUFFIX = ".tar.gz";
const NAME_RE = /^esas-backup-(\d{8})-(\d{6})-(auto|manual|external|pre-restore)\.tar\.gz$/;
const MANIFEST = ".esas-backup.json";
const BOARD_PAIR = new Set(["board.json", "Lage_log.csv"]);
const DEFAULT_UPLOAD_MAX_BYTES = 2 * 1024 ** 3;
function uploadLimit() {
  const n = Number(process.env.BACKUP_UPLOAD_MAX_BYTES);
  return Number.isSafeInteger(n) && n > 0 ? n : DEFAULT_UPLOAD_MAX_BYTES;
}
function uploadError(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

export const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  autoInternal: true,
  autoExternal: true,
  intervalMinutes: 1440,
  activeStabIntervalMinutes: 15,
  keep: 5,
  startAt:"",onStart:true,onEnd:false,
  external: Object.freeze({
    enabled: false,
    intervalMinutes: 1440,
    activeStabIntervalMinutes:60,
    host: "",
    port: 22,
    user: "",
    keyFile: "",
    gpgEnabled: true,
    gpgRecipient: "",
    remoteDir: "",
    keepRemote: 10,
    keepLocal: 10,
    startAt:"",onStart:false,onEnd:false,
  }),
});

// Nicht gesichert: Sicherungen selbst, Altlasten/Caches, erzeugte Ausdrucke, Sperr-/Temp-Dateien
// und die Sicherungskonfiguration (würde bei einer Rücksicherung die Einstellungen zurücksetzen).
// mailbox-files: Mail-Anhänge (liegen ohnehin am Mailserver; würden jede Sicherung stark vergrößern)
const EXCLUDE_DIRS = new Set(["backups", "archive", "assetcache", "prints", "mailbox", "mailbox-files"]);
const EXCLUDE_REL = new Set(["conf/backup-pressure.json","conf/backup-audit","conf/backup.json","conf/backup-runtime-state.json","conf/database-backup-schedule.json","conf/database-backup-runtime-state.json","conf/postgres-restore-recovery.json","conf/postgis.json", "conf/backup_known_hosts", "conf/disaster-recovery-checks.json", "board-transaction.json", STAB_STATUS_REL]);
// Temporäre Anwendungsdateien (nur in Datenverzeichnis-Wurzel, conf/, user/ – NICHT in Upload-Verzeichnissen,
// dort sind Dateinamen wie "scan.bak" oder "plan.tmp" Nutzerdaten). .bak = lokaler "letzter guter Stand".
const EXCLUDE_APP_TMP_RE = /(\.lock|\.steal|\.part|\.bak)$|\.tmp(-[A-Za-z0-9]+)?$/;
export function isAppStatePath(rel) {
  return !rel.includes("/") || rel.startsWith("conf/") || rel.startsWith("user/");
}
// Only the SQL workspace authority may retire these application paths.
// User-managed documents with the same names in other directories survive.
export function isRetiredOperationalPath(relative){
  const parts=relative.toLowerCase().split("/");
  if(parts[0]==="initial")parts.shift();
  if(["task_files","einsatz"].includes(parts[0]))return true;
  if(parts[0]==="conf"&&parts.length===2)return ["group-alerted.json","line-print-state.json","stab_status.json","stab_start_pending.json"].includes(parts[1]);
  return parts.length===1&&(["board.json","lage_log.csv","board-transaction.json","protocol.json","protocol.csv","scenario_config.json",
    "vehicles-overrides.json","vehicles-extra.json","vehicles-availability.json","vehicles_gps.json","group-availability.json","einsatz_upload_log.csv",
    "geschaeftsbuch.csv","einsatztagebuch.csv","contacts_audit.csv"].includes(parts[0])||/^aufg_(board_.+\.json|log_.+\.csv)$/.test(parts[0]));
}
const uuidPart="[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}";
const attachmentPath=new RegExp("^operational-payloads/"+uuidPart+"/[1-9][0-9]*-"+uuidPart+"$");
const archivePath=new RegExp("^archive/operational-core/core-"+uuidPart+"\\.zip$");
const configObjectPath=new RegExp("^files/\\.objects/"+uuidPart+"$");
export const isImmutablePath=rel=>rel.startsWith("files/.objects/")||rel.startsWith("operational-payloads/")||rel.startsWith("archive/operational-core/");
const validImmutablePath=rel=>attachmentPath.test(rel)||archivePath.test(rel)||configObjectPath.test(rel);
function isExcludedFile(rel, name) {
  return /^mail(?:\/|$)/i.test(rel) || isRetiredConfigPath(rel) || rel.startsWith("files/.staging/") || rel.startsWith("conf/backup-audit/") || EXCLUDE_REL.has(rel) || (isAppStatePath(rel) && EXCLUDE_APP_TMP_RE.test(name));
}

// A SQL package may contain only the same file payloads that the Core-mode
// backup writer selects; do not let a manifest reintroduce retired authority.
export function isRestorablePackagePath(rel){
  const top=rel.split("/")[0].toLowerCase(),name=rel.split("/").at(-1);
  return !isRetiredOperationalPath(rel)&&!isExcludedFile(rel,name)&&
    !top.startsWith(".restore-")&&!top.startsWith(".stage-")&&
    (!EXCLUDE_DIRS.has(top)||archivePath.test(rel))&&
    (!isImmutablePath(rel)||validImmutablePath(rel));
}

const HOST_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const USER_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
const REMOTE_DIR_RE = /^[A-Za-z0-9._/~-]+$/; // keine Leerzeichen/Quotes/Shell-Zeichen

function pad(n) { return String(n).padStart(2, "0"); }
function stamp(d = new Date()) {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}
function parseStamp(date, time) {
  const iso = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}T${time.slice(0, 2)}:${time.slice(2, 4)}:${time.slice(4, 6)}`;
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? null : t;
}

export function sanitizeConfig(input, base = DEFAULT_CONFIG) {
  const src = input && typeof input === "object" ? input : {};
  const ext = src.external && typeof src.external === "object" ? src.external : {};
  const bext = base.external || DEFAULT_CONFIG.external;
  const int = (v, min, max, dflt) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
  };
  const str = (v, dflt) => (typeof v === "string" ? v.trim() : dflt);
  const time=(v,dflt)=>typeof v==="string"&&(v===""||/^([01]\d|2[0-3]):[0-5]\d$/.test(v))?v:dflt;
  const flag=(v,dflt)=>typeof v==="boolean"?v:dflt;
  const intervalMinutes = int(src.intervalMinutes ?? base.intervalMinutes, 5, 10080, DEFAULT_CONFIG.intervalMinutes);
  return {
    enabled: typeof src.enabled === "boolean" ? src.enabled : !!base.enabled,
    autoInternal:flag(src.autoInternal,base.autoInternal??true),
    autoExternal:flag(src.autoExternal,base.autoExternal??true),
    intervalMinutes,
    activeStabIntervalMinutes: Math.min(intervalMinutes - 1, int(src.activeStabIntervalMinutes ?? base.activeStabIntervalMinutes, 1, 10080, DEFAULT_CONFIG.activeStabIntervalMinutes)),
    keep: int(src.keep ?? base.keep, 1, 30, base.keep),
    startAt:time(src.startAt,base.startAt??""),onStart:flag(src.onStart,base.onStart??true),onEnd:flag(src.onEnd,base.onEnd??false),
    external: {
      enabled: typeof ext.enabled === "boolean" ? ext.enabled : !!bext.enabled,
      intervalMinutes: int(ext.intervalMinutes ?? bext.intervalMinutes, 5, 10080, DEFAULT_CONFIG.external.intervalMinutes),
      activeStabIntervalMinutes:int(ext.activeStabIntervalMinutes ?? bext.activeStabIntervalMinutes,1,10080,60),
      host: str(ext.host, bext.host),
      port: int(ext.port ?? bext.port, 1, 65535, bext.port),
      user: str(ext.user, bext.user),
      keyFile: str(ext.keyFile, bext.keyFile),
      gpgEnabled:flag(ext.gpgEnabled,bext.gpgEnabled??true),
      gpgRecipient:str(ext.gpgRecipient,bext.gpgRecipient??""),
      remoteDir: str(ext.remoteDir, bext.remoteDir),
      keepRemote: int(ext.keepRemote ?? bext.keepRemote, 1, 100, bext.keepRemote ?? 10),
      keepLocal: int(ext.keepLocal ?? bext.keepLocal, 1, 100, bext.keepLocal ?? 10),
      startAt:time(ext.startAt,bext.startAt??""),onStart:flag(ext.onStart,bext.onStart??false),onEnd:flag(ext.onEnd,bext.onEnd??false),
    },
  };
}

/** Liefert Fehlertext oder null. */
export function validateConfig(cfg) {
  const e = cfg.external;
  if(e.gpgRecipient&&!gpgFingerprint.test(e.gpgRecipient))return "GPG-Fingerabdruck ungültig";
  if (e.enabled) {
    if (!HOST_RE.test(e.host)) return "Externer Host ungültig";
    if (!USER_RE.test(e.user)) return "Externer Benutzer ungültig";
    if (!e.keyFile || !path.isAbsolute(e.keyFile)) return "Schlüsseldatei muss ein absoluter Pfad sein";
    if (!REMOTE_DIR_RE.test(e.remoteDir) || e.remoteDir.split("/").includes("..")) {
      return "Remote-Verzeichnis ungültig (erlaubt: Buchstaben, Ziffern, . _ - / ~)";
    }
  }
  return null;
}

export function isBackupName(name) {
  return typeof name === "string" && NAME_RE.test(name);
}

function run(cmd, args, { timeoutMs = 600_000, niceLevel = null, maxOut = 200_000, strictOut = false, signal = null } = {}) {
  return new Promise((resolve, reject) => {
    let out = "", err = "", overflow = false;
    let child;
    try { child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] }); }
    catch (e) { return reject(e); }
    if (niceLevel != null && child.pid) { try { os.setPriority(child.pid, niceLevel); } catch { /* egal */ } }
    const abort=()=>{try{child.kill("SIGKILL");}catch{}};
    signal?.addEventListener("abort",abort,{once:true});
    if(signal?.aborted)abort();
    const timer = setTimeout(abort,timeoutMs);
    child.stdout.on("data", (d) => { if (out.length < maxOut) out += d; else overflow = true; });
    child.stderr.on("data", (d) => { if (err.length < 200_000) err += d; });
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code, sig) => {
      clearTimeout(timer);signal?.removeEventListener("abort",abort);
      if(signal?.aborted)return reject(Object.assign(new Error("Übertragung verschoben: Stabsbetrieb hat Vorrang"),{status:409}));
      // strictOut: Ausgabe wird vollständig ausgewertet (z. B. Archivliste) -> Abschneiden ist ein Fehler
      if (code === 0 && strictOut && overflow) return reject(new Error(`${cmd}: Ausgabe zu groß (> ${maxOut} Zeichen)`));
      if (code === 0) return resolve({ out, err });
      const e = new Error(`${cmd} fehlgeschlagen (${sig || code}): ${(err || out).trim().slice(0, 500)}`);
      e.code = code; reject(e);
    });
  });
}

// Vor dem Schreiben alle bestehenden Pfadkomponenten prüfen. Eine hochgeladene
// Sicherung darf nicht über vorhandene Symlinks außerhalb des Datenverzeichnisses schreiben.
export async function assertRestoreDestination(root, rel) {
  const parts = rel.split("/");
  let current = root;
  for (let i = 0; i < parts.length; i++) {
    current = path.join(current, parts[i]);
    let st;
    try { st = await fs.lstat(current); }
    catch (e) { if (e?.code === "ENOENT") return; throw e; }
    if (st.isSymbolicLink() || (i < parts.length - 1 ? !st.isDirectory() : !st.isFile()))
      throw new Error(`Unzulässiges Rücksicherungsziel: ${rel}`);
  }
}

async function walkFiles(root, { exclude = true, coreMode=false } = {}) {
  const result = [];
  async function walk(dir, rel) {
    // Nur "Verzeichnis ist zwischenzeitlich verschwunden" ist harmlos; jeder andere Lesefehler
    // (Rechte, I/O) muss die Sicherung scheitern lassen, sonst entsteht ein unvollständiges Archiv.
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); }
    catch (e) { if (e?.code === "ENOENT" && rel) return; throw e; }
    for (const ent of entries) {
      const relPath = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        if(exclude&&coreMode&&(isRetiredOperationalPath(relPath)||relPath==="operational-payloads/.staging"||rel==="archive"&&ent.name!=="operational-core"))continue;
        if (exclude && !rel && (EXCLUDE_DIRS.has(ent.name.toLowerCase())&&!(coreMode&&ent.name==="archive") || ent.name.startsWith(".restore-"))) continue;
        await walk(path.join(dir, ent.name), relPath);
      } else if (ent.isFile()) {
        if(exclude&&coreMode&&(isRetiredOperationalPath(relPath)||relPath.startsWith("archive/")&&!archivePath.test(relPath)||relPath.startsWith("operational-payloads/")&&!attachmentPath.test(relPath)))continue;
        if (exclude && isExcludedFile(relPath, ent.name)) continue;
        result.push(relPath);
      }
    }
  }
  await walk(root, "");
  return result;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Nur Anwendungsdaten (Datenverzeichnis-Wurzel, conf/, user/) müssen gültiges JSON sein.
// Hochgeladene Anhänge dürfen beliebig heißen (z. B. "export.json" mit anderem Inhalt).
export function isAppJson(rel) {
  return rel.endsWith(".json") && isAppStatePath(rel);
}

// quiesce: { enter: async () => void, leave: async () => void } hält schreibende Anfragen an, solange zurückgesichert wird
export function createBackupService({ dataDir, onRestored, quiesce = null, maintenance = () => false, transferArtifact=runProtectedTransfer, removeRemote=runProtectedRemoteDelete, audit, logger = console, checkPressure, configStore=fileBackupConfig,coreMode=process.env.EINFO_BACKUP_CORE_SCOPE==="1" }) {
  // Fachliche Vorgabe 06.12.2026: Die Sicherung operativer Daten wird nicht
  // verschoben. Im SQL-Betrieb (coreMode) enthält die Dateisicherung die
  // Dateiablage und die von Core referenzierten Payloads/Anhänge – ohne sie ist
  // eine Core-Rücksicherung unvollständig. Erstellen, Rotieren und externe
  // Übertragung laufen daher auch bei aktivem Stab (niedrige Priorität bleibt).
  // Rücksicherung, Löschen und Download bleiben an einen ruhigen Stab gebunden.
  const requireBackupWindow=()=>coreMode?Promise.resolve():requireIdle(DATA);
  if (!dataDir) throw new Error("dataDir required");
  const DATA = path.resolve(dataDir);
  const BACKUP_DIR = path.join(DATA, "backups");
  const STATE_FILE=path.join(DATA,"conf","backup-runtime-state.json");
  let stateLoaded;
  const MANUAL_JOB_FILE=path.join(BACKUP_DIR,"file-job.json");
  let activeManual=null;
  const KNOWN_HOSTS = path.join(DATA, "conf", "backup_known_hosts");
  const credentials=createBackupCredentials({dataDir:DATA});
  const PROTOCOL_FILE = path.join(DATA, "protocol.json");

  let busy = null;          // laufende Sicherung/Rücksicherung (nur eine zur Zeit)
  let localTimer = null, externalTimer = null;
  let localTickRunning = false, externalTickRunning = false;
  let externalBusy = false;
  let started = false;
  let firstDue = Date.now() + 60_000;
  let lastAutoAt = 0; // unabhängiger Takt, auch wenn Rotation das letzte Auto-Archiv entfernt
  const status = { lastRun: null, lastExternal: null, lastExternalSuccess: null };
  const uploading = new Set(); // Archive, die gerade extern hochgeladen werden (von der Rotation ausgenommen)
  let failures = 0;         // aufeinanderfolgende Fehlschläge (für Wiederholungs-Backoff)

  async function ensureState(){
    if(!stateLoaded)stateLoaded=(async()=>{
      try{const saved=JSON.parse(await fs.readFile(STATE_FILE,"utf8"));Object.assign(status,saved.status||{});if(status.externalJob?.status==="running")status.externalJob={...status.externalJob,status:"interrupted"};lastAutoAt=Number(saved.lastAutoAt)||0;failures=Number(saved.failures)||0;}
      catch(e){if(e.code!=="ENOENT")throw Error("Sicherungsstatus nicht lesbar");}
    })();
    return stateLoaded;
  }
  async function persistState(){
    await fs.mkdir(path.dirname(STATE_FILE),{recursive:true});
    await writeFileAtomic(STATE_FILE,JSON.stringify({status,lastAutoAt,failures}),"utf8",{mode:0o600});
  }

  function rememberExternal(name,receipt){
    const records=Object.entries(status.fileExternal??{}).filter(([key])=>key!==name);
    status.fileExternal=Object.fromEntries([...records.slice(-499),[name,receipt]]);
  }

  const recovered=process.env.EINFO_RECOVERED_INSTALLATION==="1";
  async function recoveredExternalStatus(external, setup){
    if(!recovered)return {pending:false,gpgReady:null};
    await ensureState();
    const current=setup??await externalSetup(external);
    const recipient=external.gpgRecipient||process.env.EINFO_BACKUP_GPG_RECIPIENT;
    const gpgReady=external.gpgEnabled===false||await credentials.hasGpgRecipient(recipient,Boolean(external.gpgRecipient));
    return {pending:!gpgReady||!current.signature||current.signature!==status.externalConnection?.signature,gpgReady};
  }
  async function loadAutomationPolicy(){
    const config=await configStore.get();
    const {pending}=config?.autoExternal===false?{}:await recoveredExternalStatus(sanitizeConfig(config).external);
    return {autoInternal:config?.autoInternal!==false,autoExternal:config?.autoExternal!==false&&!pending};
  }

  async function loadConfig() {
    const raw=await configStore.get();
    if(!raw||typeof raw!=="object"||Array.isArray(raw)||typeof raw.enabled!=="boolean"||
       !raw.external||typeof raw.external.enabled!=="boolean")throw Error("Sicherungskonfiguration beschädigt");
    const cfg=sanitizeConfig(raw);
    const error=validateConfig(cfg);
    if(error)throw Error("Sicherungskonfiguration ungültig: "+error);
    return cfg;
  }

  async function saveConfig(patch,actor) {
    return configStore.update(raw=>{
      const current=sanitizeConfig(raw);
      const merged=sanitizeConfig({ ...current, ...patch, external: { ...current.external, ...(patch?.external || {}) } }, current);
      if(current.external.keyFile&&merged.external.keyFile!==current.external.keyFile&&patch?.confirmKeyChange!==true)
        throw Object.assign(Error("SSH-Schlüsselwechsel ausdrücklich bestätigen"),{status:409});
      const err=validateConfig(merged);
      if(err)throw Object.assign(Error(err),{status:400});
      return merged;
    },actor);
  }

  async function listBackups() {
    const names = await fs.readdir(BACKUP_DIR).catch(() => []);
    const out = [];
    for (const name of names) {
      const m = NAME_RE.exec(name);
      if (!m) continue;
      const st = await fs.stat(path.join(BACKUP_DIR, name)).catch(() => null);
      if (!st?.isFile()) continue;
      // Reihenfolge nach Dateizeit (UTC-eindeutig): der Zeitstempel im Namen ist Ortszeit und wiederholt sich
      // beim Umstellen von Sommer- auf Winterzeit
      out.push({ name, kind: m[3], size: st.size, createdAt: st.mtime.toISOString(), _t: st.mtimeMs });
    }
    out.sort((a, b) => b._t - a._t || (a.name < b.name ? 1 : -1));
    return out.map(({ _t, ...rest }) => rest);
  }

  async function rotate(cfg, protect = null) {
    const keepNames = new Set([protect].filter(Boolean));
    const all = await listBackups();
    const drop = [
      ...all.filter(b=>b.kind==="auto").slice(cfg.keep),
      ...all.filter(b=>b.kind==="external").slice(cfg.external.keepLocal),
    ].filter(b=>!keepNames.has(b.name));
    const removed=[];
    for(const b of drop){
      if(uploading.has(b.name))continue;
      try{await requireBackupWindow();}catch{break;}
      try{
        await fs.unlink(path.join(BACKUP_DIR,b.name));
        removed.push(b.name);
        await fs.rm(externalCacheDirectory(b.name),{recursive:true,force:true}).catch(()=>{});
      }catch{}
    }
    return removed;
  }

  async function checkDiskSpace(bytesNeeded) {
    try {
      const s = await fs.statfs(BACKUP_DIR);
      if([0x01021994,0x858458f6].includes(Number(s.type)>>>0))throw new Error("RAM-Dateisystem als Sicherungsziel unzulässig");
      const free = Number(s.bavail) * Number(s.bsize);
      if (free < bytesNeeded) throw new Error(`Zu wenig freier Speicher für die Sicherung (frei: ${Math.round(free / 1e6)} MB)`);
    } catch (e) {
      throw e; // fail closed if persistent storage cannot be verified
    }
  }

  // Konsistente Kopie in ein Zwischenverzeichnis (siehe Kopfkommentar).
  async function describeFiles(root, files) {
    const entries = [];
    for (const rel of [...files].sort()) {
      const file = path.join(root, rel);
      const size = (await fs.stat(file)).size;
      const hash = createHash("sha256");
      for await (const chunk of createReadStream(file)) hash.update(chunk);
      entries.push({ path: rel, size, sha256: hash.digest("hex") });
    }
    return entries;
  }

  async function stageCopy(stage, withBoardSnapshotLock) {
    await requireBackupWindow();
    const files = await walkFiles(DATA,{coreMode});
    // Platz prüfen, BEVOR kopiert wird: Zwischenkopie (1x) + Archiv (bei Bildern/PDF/ZIP ebenfalls ~1x) + Reserve
    let estimate = 0;
    for (const rel of files) { const st = await fs.stat(path.join(DATA, rel)).catch(() => null); if (st) estimate += st.size; }
    await checkDiskSpace(estimate * 2 + 512*1024**2);
    const copy = async (rel) => {
      const src = path.join(DATA, rel), dst = path.join(stage, rel);
      await fs.mkdir(path.dirname(dst), { recursive: true });
      // Metadaten der Quelle VOR dem Kopieren: ändert die Datei sich währenddessen, trägt die Kopie
      // den alten mtime und weicht in unstable() vom (neuen) Original ab -> erneute Kopie.
      const before = await fs.stat(src);
      await fs.copyFile(src, dst, constants.COPYFILE_FICLONE);
      await fs.utimes(dst, before.atime, before.mtime).catch(() => {});
    };
    const unstable = async (rel) => {
      const src = path.join(DATA, rel), dst = path.join(stage, rel);
      let s, d;
      try { s = await fs.stat(src); } catch(e) {
        if(e.code !== "ENOENT") throw e;
        try { await fs.stat(dst); return true; } catch(err) { if(err.code==="ENOENT")return false; throw err; }
      }
      try { d = await fs.stat(dst); } catch(e) { if(e.code==="ENOENT")return true; throw e; }
      // utimes rundet Bruchteile von Millisekunden -> 2 ms Toleranz; jede echte Änderung ändert mtime/Größe
      if (s.size !== d.size || Math.abs(s.mtimeMs - d.mtimeMs) > 2) return true;
      if (isAppJson(rel)) {
        try { JSON.parse((await fs.readFile(dst, "utf8")).replace(/^﻿/, "")); } catch { return true; }
      }
      return false;
    };
    for (const rel of files) { if (BOARD_PAIR.has(rel)) continue; await requireBackupWindow(); try { await copy(rel); } catch { /* wird unten geprüft */ } }
    // Recheck ALL files after every repair; previously stable files may have changed meanwhile.
    for (let attempt = 1; attempt <= 6; attempt++) {
      await requireBackupWindow();
      const bad = [];
      const current = new Set(await walkFiles(DATA,{coreMode}));
      const staged = await walkFiles(stage,{exclude:false});
      for (const rel of new Set([...current,...staged])) if (!BOARD_PAIR.has(rel) && await unstable(rel)) bad.push(rel);
      if (!bad.length) break;
      if (attempt === 6) throw new Error(`Dateien ändern sich laufend, Sicherung nicht konsistent: ${bad.slice(0, 5).join(", ")}`);
      await sleep(500);
      for (const rel of bad) {
        try { await copy(rel); }
        catch(e) {
          if(e.code !== "ENOENT") throw e;
          await fs.rm(path.join(stage, rel), { force: true });
        }
      }
    }
    // The materialized board and audit log are published sequentially by commitBoardPair.
    // Capture and validate both under the same writer lock, without replaying a pending journal.
    // Hashing, packing and unrelated file I/O stay outside the lock.
    await requireBackupWindow();
    if(!coreMode)await withBoardSnapshotLock(async () => {
      await requireBackupWindow();
      if (await fs.lstat(path.join(DATA,"board-transaction.json")).catch(e=>e.code==="ENOENT"?null:Promise.reject(e)))
        throw Error("Board-Transaktion ausstehend");
      for (const rel of BOARD_PAIR) {
        const source = await fs.lstat(path.join(DATA,rel)).catch(e=>e.code==="ENOENT"?null:Promise.reject(e));
        if (source && !source.isFile()) throw Error(`Unzulässige Board-Datei: ${rel}`);
        if (source) await copy(rel);
        else await fs.rm(path.join(stage,rel),{force:true});
        await requireBackupWindow();
      }
      for (const rel of BOARD_PAIR) if (await unstable(rel))
        throw Error(`Board-Dateien nicht konsistent: ${rel}`);
      await requireBackupWindow();
    });
    const entries = await describeFiles(stage, await walkFiles(stage, { exclude: false }));
    if (!entries.length) throw new Error("Keine Dateien für Sicherung vorhanden");
    await requireBackupWindow();
    return { fileCount: entries.length, totalBytes: entries.reduce((sum, e) => sum + e.size, 0), entries };
  }
  async function stageFileArchive({stage,part,kind,withBoardSnapshotLock=fn=>withJsonFileLock(path.join(DATA,"board.json"),fn)}){
    await requireBackupWindow();
    const {fileCount,totalBytes,entries}=await stageCopy(stage,withBoardSnapshotLock);
    await fs.writeFile(path.join(stage,MANIFEST),JSON.stringify({
      format:2,scope:"files-only-independent",createdAt:new Date().toISOString(),kind,fileCount,totalBytes,entries,host:os.hostname()
    },null,2),{mode:0o600});
    await requireBackupWindow();
    await run("tar",["-czf",part,"-C",stage,"."],{niceLevel:15});
    await run("tar",["-tzf",part],{});
    await fs.chmod(part,0o600);
    await requireBackupWindow();
    return {fileCount};
  }

  async function externalIdentity(actor,create=false){
    const cfg=await loadConfig();
    const previousKey=cfg.external.keyFile;
    let selectedKey=previousKey;
    if(recovered&&create&&previousKey){
      const missing=await fs.lstat(previousKey).then(()=>false,error=>{
        if(error.code==="ENOENT")return true;
        throw error;
      });
      if(missing)selectedKey="";
    }
    const identity=await credentials.sshIdentity(selectedKey,{create});
    if(create&&identity.keyFile!==previousKey){
      await configStore.update(raw=>{
        const current=sanitizeConfig(raw);
        if(current.external.keyFile!==previousKey&&current.external.keyFile!==identity.keyFile)
          throw Object.assign(Error("SSH-Schlüsselpfad wurde gleichzeitig geändert"),{status:409});
        return {...current,external:{...current.external,keyFile:identity.keyFile}};
      },actor);
    }
    return identity;
  }

  async function configureExternalGpg(publicKey,actor){
    const gpgRecipient=await credentials.importGpg(publicKey);
    await saveConfig({external:{gpgRecipient}},actor);
    return {gpgRecipient};
  }

  async function externalSetup(e){
    const targetReady=HOST_RE.test(e.host)&&USER_RE.test(e.user)&&
      Number.isInteger(e.port)&&e.port>=1&&e.port<=65535&&
      /^\/[A-Za-z0-9._/-]+$/.test(e.remoteDir)&&!e.remoteDir.split("/").includes("..");
    const key=await assertProtectedSshKey(e.keyFile).then(()=>fs.lstat(e.keyFile)).catch(()=>null);
    const pinned=await credentials.pinnedHost(e).catch(()=>null);
    const signature=targetReady&&key&&pinned?createHash("sha256").update(JSON.stringify([
      e.host,e.port,e.user,e.remoteDir,e.keyFile,key.ino,key.ctimeMs,pinned,
    ])).digest("hex"):null;
    return {targetReady,keyReady:!!key,hostTrusted:!!pinned,signature};
  }

  async function testExternal(cfgIn) {
    const cfg = cfgIn || (await loadConfig());
    const err = validateConfig({ ...cfg, external: { ...cfg.external, enabled: true } });
    if (err) throw Object.assign(new Error(err), { status: 400 });
    const e = cfg.external;
    const setup=await externalSetup(e);
    if(!setup.targetReady)throw uploadError("Host, Port, Benutzer und absolutes Zielverzeichnis prüfen");
    if(!setup.keyReady)await assertProtectedSshKey(e.keyFile);
    if(!setup.hostTrusted)throw uploadError("SSH-Hostschlüssel zuerst prüfen und bestätigen",409);

    if((await recoveredExternalStatus(e,setup)).gpgReady===false)
      throw uploadError("Öffentlicher GPG-Empfängerschlüssel fehlt. Schlüssel importieren oder GPG-Verschlüsselung deaktivieren.",409);

    const flags=backupSshOptions(e.keyFile,KNOWN_HOSTS);
    const host=`${e.user}@${e.host}`;
    const remote=command=>run("ssh",[...flags,"-p",String(e.port),"--",host,command],{timeoutMs:30_000});
    const probeName=".einfo-connection-test-"+randomUUID();
    const destination=e.remoteDir.replace(/\/$/,"")+"/"+probeName;
    await ensureState();
    const directory=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-backup-probe-"));
    const probe=path.join(directory,"probe");
    let attemptedUpload=false;
    try{
      const payload="EINFO SSH-Probe "+randomUUID();
      await fs.writeFile(probe,payload,{mode:0o600});
      await remote(`mkdir -p -- ${e.remoteDir} && test -w ${e.remoteDir}`);
      attemptedUpload=true;
      await run("scp",[...flags,"-B","-q","-P",String(e.port),"--",probe,host+":"+destination],{timeoutMs:30_000});
      const {out}=await remote("sha256sum -- "+destination);
      if(out.split(/\s+/)[0]!==createHash("sha256").update(payload).digest("hex"))throw Error("Prüfsumme der Testdatei ungültig");
    }catch(error){
      if(status.externalConnection?.signature===setup.signature){
        status.externalConnection=null;
        await persistState();
      }
      const detail=error.message||"";
      const message=/host key|REMOTE HOST IDENTIFICATION/i.test(detail)?"SSH-Hostschlüssel fehlt oder stimmt nicht überein":
        /permission denied|publickey/i.test(detail)?"Zugriff abgelehnt. SSH-Benutzer, öffentlichen Schlüssel und Schreibrechte beim Anbieter prüfen.":
        "Anmeldung, sicherer Upload oder SHA-256-Prüfung fehlgeschlagen. Zielverzeichnis und SSH-Zugang prüfen.";
      throw uploadError(message,502);
    }finally{
      if(attemptedUpload)await remote("rm -f -- "+destination).catch(()=>{});
      await fs.rm(directory,{recursive:true,force:true});
    }
    const testedAt=new Date().toISOString();
    status.externalConnection={signature:setup.signature,testedAt};
    await persistState();
    return {ok:true,testedAt};
  }

  function fileBackupRemoteId(name){
    const digest=createHash("sha256").update(name).digest("hex").slice(0,32);
    return [digest.slice(0,8),digest.slice(8,12),digest.slice(12,16),digest.slice(16,20),digest.slice(20)].join("-");
  }

  function externalCacheDirectory(name){
    return path.join(BACKUP_DIR,".external-cache",fileBackupRemoteId(name));
  }

  async function uploadExternal(name, cfgIn, transferKind) {
    const cfg = cfgIn || (await loadConfig());
    const e = cfg.external;
    await requireBackupWindow();
    const err = validateConfig({ ...cfg, external: { ...e, enabled: true } });
    if (err) throw Object.assign(new Error(err), { status: 400 });
    if (!isBackupName(name)) throw Object.assign(new Error("Ungültiger Sicherungsname"), { status: 400 });
    const file = path.join(BACKUP_DIR, name);
    await fs.access(file);
    const id=fileBackupRemoteId(name);
    const directory=externalCacheDirectory(name);
    const st=await fs.stat(file);
    return transferArtifact({dataDir:DATA,directory,sourceFile:file,
      job:{id,target:"files",manifest:{name,scope:"files-only-independent",bytes:st.size,completedAt:st.mtime.toISOString()}},
      config:e,kind:transferKind ?? (name.includes("-manual.")?"manual":"scheduled-external"),keep:e.keepRemote});
  }

  // Externe Sperre ist unabhängig von der Archiv-/Restore-Sperre.
  async function withExternalJob(select,cfgIn,actor,transferKind) {
    return traceBackup("external",()=>withExternalJobImpl(select,cfgIn,transferKind),actor);
  }
  async function withExternalJobImpl(select, cfgIn, transferKind) {
    if (externalBusy) throw Object.assign(new Error("Externe Sicherung läuft bereits"), { status: 409 });
    if(busy||activeManual||maintenance())throw Object.assign(new Error("Andere Sicherung/Wartung läuft"),{status:409});
    externalBusy = true;
    let name = null;
    try {
      await ensureState();
      await requireBackupWindow();
      const cfg = cfgIn || await loadConfig();
      const error=validateConfig({...cfg,external:{...cfg.external,enabled:true}});
      if(error)throw Object.assign(Error("Externes Ziel unvollständig: "+error),{status:400});
      // Auswahl und Pinning gemeinsam unter der lokalen Sperre; Netzwerk niemals darin.
      name = await exclusive(async () => {
        const selected = await select(cfg);
        if (!isBackupName(selected)) throw new Error("Ungültiger Sicherungsname");
        await fs.access(path.join(BACKUP_DIR, selected));
        uploading.add(selected);
        return selected;
      });
      await uploadExternal(name, cfg, transferKind);
      status.lastExternal = { at: new Date().toISOString(), name, ok: true, error: null };
      status.lastExternalSuccess = status.lastExternal;
      rememberExternal(name,{status:"completed",at:status.lastExternal.at});
      status.externalDeferredAt = status.externalDeferredRetryAt = status.externalFailedAt = null;
      await persistState();
      return { ok: true, name };
    } catch (e) {
      // Lokaler Lock-Konflikt ist kein Netzwerkfehler: später erneut versuchen.
      if (e?.status !== 409) {
        status.lastExternal = { at: new Date().toISOString(), name, ok: false, error: e.message };
        status.externalFailedAt = status.lastExternal.at;
        status.externalDeferredAt = status.externalDeferredRetryAt = null;
        logger.error?.("[backup] Externe Sicherung fehlgeschlagen:", e.message);
      }
      if(name)rememberExternal(name,{status:e?.status===409?"deferred":"failed",at:new Date().toISOString(),reason:e?.status===409?"Übertragung verschoben":e.message});
      if(e?.status===409){
        const at=new Date().toISOString(),scheduled=transferKind==="scheduled-external";
        status.lastExternal={at,name,ok:false,error:"Übertragung verschoben",deferred:true,scheduled};
        if(scheduled){
          status.externalDeferredAt ||= at;
          status.externalDeferredRetryAt=new Date(Date.parse(at)+60000).toISOString();
        }
      }
      await persistState().catch(()=>{});
      throw e;
    } finally {
      if (name) uploading.delete(name);
      externalBusy = false;
    }
  }

  async function sendExternal(name, cfg, actor, transferKind) {
    return withExternalJob(async () => name, cfg, actor,transferKind);
  }

  async function runExternalNow(cfgIn,actor,transferKind) {
    return withExternalJob(async (cfg) => {
      const latest = (await listBackups()).find((b) => b.kind !== "pre-restore");
      const fresh = latest && Date.now() - Date.parse(latest.createdAt) < cfg.external.intervalMinutes * 60_000;
      if (fresh && latest.name !== status.lastExternalSuccess?.name) return latest.name;
      // Falls extern häufiger als lokal gesichert wird: eigenes Archiv erzeugen,
      // ohne den Zeitplan der regulären lokalen Sicherungen zurückzusetzen.
      return (await createBackupInner({ kind: transferKind==="manual"?"manual":"external",actor })).name;
    }, cfgIn,actor,transferKind);
  }

  async function queueManualExternal(name,actor){
    await ensureState();await requireBackupWindow();
    if(busy||externalBusy||activeManual||maintenance()||status.externalJob?.status==="running")throw Object.assign(Error("Andere Sicherung läuft"),{status:409});
    const job={id:randomUUID(),status:"running",startedAt:new Date().toISOString()};status.externalJob=job;
    await persistState();
    void (name?sendExternal(name,undefined,actor,"manual"):runExternalNow(undefined,actor,"manual")).then(result=>{status.externalJob={...job,status:"completed",result};},error=>{status.externalJob={...job,status:error.status===409?"deferred":"failed"};}).finally(()=>persistState().catch(()=>{}));
    return job;
  }

  function reserveDatabaseOperation() {
    if (busy || externalBusy || activeManual) throw Object.assign(new Error("Es läuft bereits eine Sicherung/Rücksicherung"), {status:409,code:"EINFO_BACKUP_BUSY"});
    const reservation = Symbol("database-operation");
    busy = reservation;
    return () => { if (busy === reservation) busy = null; };
  }

  function exclusive(fn) {
    if (busy) return Promise.reject(Object.assign(new Error("Es läuft bereits eine Sicherung/Rücksicherung"), { status: 409 }));
    busy = (async () => { try { return await fn(); } finally { busy = null; } })();
    return busy;
  }

  async function traceBackup(phase, action, actor="scheduler") {
    const started=Date.now();
    technicalLog("backup","start",{phase});
    const event={id:randomUUID(),target:"files",action:phase==="external"?"transfer":phase==="file-upload"||phase==="file-restore"?"restore":"backup",actor};
    await audit?.event({...event,result:"start"});
    try {
      const result=await action();
      technicalLog("backup","completed",{phase,durationMs:Date.now()-started,bytes:result?.size});
      await audit?.event({...event,result:"completed"}).catch(()=>{logger.error?.("[backup] Abschließendes Audit konnte nicht gespeichert werden");});
      return result;
    } catch (e) {
      technicalLog("backup","failed",{phase,durationMs:Date.now()-started,...technicalErrorFields(e)});
      await audit?.event({...event,result:e.status===409?"deferred":"failed"}).catch(()=>{});
      throw e;
    }
  }
  async function createBackupInner(options) {
    return traceBackup(options.kind,()=>createBackupInnerImpl(options),options.actor);
  }
  async function createBackupInnerImpl({ kind, protect = null }) {
    await ensureState();
    const cfg = await loadConfig();
    try{await requireBackupWindow();}catch(error){if(kind!=="external"){failures++;status.lastRun={at:new Date().toISOString(),ok:false,error:error.message,kind};await persistState();}throw error;}
    if(maintenance())throw Object.assign(new Error("Wartung aktiv"),{status:409});
    await fs.mkdir(BACKUP_DIR, { recursive: true,mode:0o700 });
    const stage = path.join(BACKUP_DIR, `.stage-${stamp()}-${process.pid}`);
    // Zwei Sicherungen innerhalb einer Sekunde dürfen sich nie überschreiben: bei Kollision Zeitstempel +1 s
    let when = new Date();
    let name = `${BACKUP_PREFIX}${stamp(when)}-${kind}${BACKUP_SUFFIX}`;
    while (await fs.stat(path.join(BACKUP_DIR, name)).catch(() => null)) {
      when = new Date(when.getTime() + 1000);
      name = `${BACKUP_PREFIX}${stamp(when)}-${kind}${BACKUP_SUFFIX}`;
    }
    const finalFile = path.join(BACKUP_DIR, name);
    const part = `${finalFile}.part`;
    const started = Date.now();
    try {
      await fs.rm(stage, { recursive: true, force: true });
      await fs.mkdir(stage, { recursive: true });
      const {fileCount}=await stageFileBackup({dataDir:DATA,stage,part,kind,checkPressure,operational:coreMode});
      await requireBackupWindow();
      await fs.rename(part, finalFile);
      const st = await fs.stat(finalFile);
      if (kind === "auto") lastAutoAt = Math.max(lastAutoAt, st.mtimeMs);
      const dropped = await rotate(cfg, protect); // das für eine Rücksicherung gewählte Archiv bleibt bestehen
      const result = { name, kind, size: st.size, fileCount, durationMs: Date.now() - started, dropped };
      if (kind !== "external") {
        failures = 0;
        status.lastRun = { at: new Date().toISOString(), ok: true, error: null, ...result };
      }
      await persistState();
      logger.log?.(`[backup] ${name} (${fileCount} Dateien, ${Math.round(st.size / 1024)} KB)`);
      return result;
    } catch (e) {
      if (kind !== "external") {
        failures++;
        status.lastRun = { at: new Date().toISOString(), ok: false, error: e.message, kind };
      }
      await persistState().catch(()=>{});
      logger.error?.("[backup] Sicherung fehlgeschlagen:", e.message);
      throw e;
    } finally {
      await fs.rm(part, { force: true }).catch(() => {});
      await fs.rm(stage, { recursive: true, force: true }).catch(() => {});
    }
  }

  /** Erstellt eine Sicherung; externer Upload (falls aktiv) läuft danach, ohne die Sicherung zu gefährden. */
  async function createBackup({ kind = "manual", external = false, actor = "scheduler" } = {}) {
    if(externalBusy)throw Object.assign(new Error("Externe Sicherung läuft bereits"),{status:409});
    const result = await exclusive(() => createBackupInner({ kind, actor }));
    if (external && kind !== "pre-restore") {
      const cfg = await loadConfig();
      if (!validateConfig({...cfg,external:{...cfg.external,enabled:true}})) {
        try { await sendExternal(result.name, cfg); result.external = { ok: true }; }
        catch (e) { result.external = { ok: false, error: e.message }; }
      }
    }
    return result;
  }

  async function queueManualBackup(actor){
    if(busy||externalBusy||maintenance()||activeManual)throw Object.assign(new Error("Andere Sicherung/Wartung läuft"),{status:409});
    await requireBackupWindow();
    if(busy||externalBusy||activeManual)throw Object.assign(new Error("Andere Sicherung läuft"),{status:409});
    const job={id:randomUUID(),status:"running",startedAt:new Date().toISOString()};
    activeManual=job.id;
    try{
      await fs.mkdir(BACKUP_DIR,{recursive:true,mode:0o700});
      await writeFileAtomic(MANUAL_JOB_FILE,JSON.stringify(job),"utf8",{mode:0o600});
      void createBackup({kind:"manual",actor}).then(
        result=>writeFileAtomic(MANUAL_JOB_FILE,JSON.stringify({...job,status:"completed",result}),"utf8",{mode:0o600}),
        error=>writeFileAtomic(MANUAL_JOB_FILE,JSON.stringify({...job,status:error.status===409?"deferred":"failed"}),"utf8",{mode:0o600})
      ).catch(()=>{}).finally(()=>{activeManual=null;});
      return job;
    }catch(error){activeManual=null;throw error;}
  }

  async function assertSafeArchive(file) {
    const { out } = await run("tar", ["-tvzf", file], { timeoutMs: 120_000, maxOut: 256 * 1024 * 1024, strictOut: true });
    const lines = out.split("\n").filter(Boolean);
    let hasManifest = false;
    let totalBytes = 0;
    for (const line of lines) {
      const sz = /^\S+\s+\S+\s+(\d+)\s/.exec(line);
      if (line[0] === "-") {
        if (!sz || !Number.isSafeInteger(Number(sz[1])) || !Number.isSafeInteger(totalBytes + Number(sz[1])))
          throw new Error("Archivgröße nicht sicher ermittelbar");
        totalBytes += Number(sz[1]);
      }
      const type = line[0];
      if (type !== "-" && type !== "d") throw new Error("Archiv enthält unzulässige Eintragsarten (Links/Geräte)");
      const m = /\s(?:\d{4}-\d{2}-\d{2})\s+\d{2}:\d{2}(?::\d{2})?\s+(.*)$/.exec(line);
      const entry = (m ? m[1] : "").replace(/^\.\//, "");
      if (!m || entry.startsWith("/") || /^[A-Za-z]:/.test(entry) || entry.split(/[\\/]/).includes("..") || (process.platform === "win32" && entry.includes("\\"))) throw new Error("Archiv enthält unzulässige Pfade");
      if (entry === MANIFEST) hasManifest = true;
    }
    if (!hasManifest) throw new Error("Kein gültiges ESAS-Sicherungsarchiv (Manifest fehlt)");
    return { totalBytes };
  }

  /** Spielt eine ausdrücklich bestätigte Sicherung zurück. */
  async function restoreBackup(name,actor) {
    if (!isBackupName(name)) throw Object.assign(new Error("Ungültiger Sicherungsname"), { status: 400 });
    if(externalBusy||maintenance())throw Object.assign(new Error("Andere Sicherung/Wartung läuft"),{status:409});
    await requireIdle(DATA);
    const archive = path.join(BACKUP_DIR, name);
    if (!(await fs.stat(archive).catch(() => null))?.isFile()) throw Object.assign(new Error("Sicherung nicht gefunden"), { status: 404 });

    return exclusive(() => restoreArchive(archive, name,{actor}));
  }

  // PC-Dateien bleiben außerhalb der rotierenden Backup-Liste; niemals Client-Dateinamen
  // als Serverpfad übernehmen. Upload und Rücksicherung teilen dieselbe exklusive Sperre.
  async function restoreUpload(stream, { contentLength = null,actor } = {}) {
    if(externalBusy||maintenance())throw Object.assign(new Error("Andere Sicherung/Wartung läuft"),{status:409});
    await requireIdle(DATA);
    const limit = uploadLimit();
    if (contentLength != null && (!Number.isSafeInteger(contentLength) || contentLength <= 0))
      throw uploadError("Ungültige Dateigröße");
    if (contentLength != null && contentLength > limit)
      throw uploadError("Backup-Datei überschreitet die Upload-Grenze", 413);
    return exclusive(async () => {
      await fs.mkdir(BACKUP_DIR, { recursive: true });
      if (contentLength != null) await checkDiskSpace(contentLength + 20e6);
      const dir = await fs.mkdtemp(path.join(BACKUP_DIR, ".restore-upload-"));
      const archive = path.join(dir, "upload.tar.gz");
      let received = 0;
      try {
        const bounded = new Transform({
          transform(chunk, _encoding, callback) {
            received += chunk.length;
            if (received > limit) return callback(uploadError("Backup-Datei überschreitet die Upload-Grenze", 413));
            callback(null, chunk);
          },
        });
        await pipeline(stream, bounded, createWriteStream(archive, { flags: "wx", mode: 0o600 }));
        if (!received || (contentLength != null && received !== contentLength))
          throw uploadError("Backup-Datei leer oder unvollständig");
        return await restoreArchive(archive, "PC-Upload", { uploaded: true,actor });
      } finally {
        await fs.rm(dir, { recursive: true, force: true });
      }
    });
  }

  async function restoreArchive(archive,name,options={}) {
    return traceBackup(options.uploaded?"file-upload":"file-restore",()=>restoreArchiveImpl(archive,name,options),options.actor);
  }
  async function restoreArchiveImpl(archive, name, { uploaded = false } = {}) {
      const staging = path.join(BACKUP_DIR, `.restore-${stamp()}-${process.pid}`);
      let quiesced = false;
      try {
        let archiveBytes;
        try { ({ totalBytes: archiveBytes } = await assertSafeArchive(archive)); }
        catch (e) { if (uploaded) throw uploadError(`Ungültige Backup-Datei: ${e.message}`); throw e; }
        // Schreibende Anfragen anhalten (503 "Rücksicherung läuft"), laufende kurz abwarten – damit weder die
        // das Zurückspielen nicht mit parallelen Speichervorgängen kollidiert.
        await requireIdle(DATA);
        if (quiesce) { await quiesce.enter(); quiesced = true; }
        await requireIdle(DATA);
        // No automatic pre-restore backup. The rollback working copies below
        // are private transactional implementation details, not a backup.
        // Gleichzeitig vorhanden: entpackte Kopie (1x) und
        // bereitgestellte .restore-tmp-Dateien (1x) -> vor dem Entpacken prüfen
        await checkDiskSpace(archiveBytes * 2 + 20e6);
        // 2) entpacken + prüfen (noch ohne Betriebsdaten anzufassen)
        await fs.rm(staging, { recursive: true, force: true });
        await fs.mkdir(staging, { recursive: true });
        await run("tar", ["-xzf", archive, "-C", staging, "--no-same-owner", "--no-same-permissions"], { timeoutMs: 300_000 });
        let manifest;
        try { manifest = JSON.parse(await fs.readFile(path.join(staging, MANIFEST), "utf8")); }
        catch { throw uploadError("Ungültiges ESAS-Manifest"); }
        if (![1, 2].includes(manifest?.format) || !Number.isSafeInteger(manifest.fileCount) || manifest.fileCount < 1 ||
            !Number.isSafeInteger(manifest.totalBytes) || manifest.totalBytes < 0 ||
            !Number.isFinite(Date.parse(manifest.createdAt)))
          throw uploadError("Nicht unterstütztes ESAS-Backup-Format oder ungültiges Manifest");
        const archived = (await walkFiles(staging, { exclude: false })).filter(f => f !== MANIFEST);
        const actual = await describeFiles(staging, archived);
        // V1 zählte auch während der Sicherung gelöschte Dateien mit.
        // Nur eine zu hohe deklarierte Anzahl ist bei V1 zulässig; die Größe bleibt strikt.
        const countMismatch = manifest.format === 2 ? actual.length !== manifest.fileCount : actual.length > manifest.fileCount;
        if (countMismatch || actual.reduce((sum, e) => sum + e.size, 0) !== manifest.totalBytes)
          throw uploadError("Manifest stimmt nicht mit Dateianzahl oder Gesamtgröße überein");
        if (manifest.format === 2) {
          if (!Array.isArray(manifest.entries) || manifest.entries.length !== actual.length)
            throw uploadError("Ungültige Manifest-Prüfsummenliste");
          const expected = new Map(manifest.entries.map(e => [e?.path, e]));
          if (expected.size !== actual.length || actual.some(e => {
            const m = expected.get(e.path);
            return !m || m.size !== e.size || m.sha256 !== e.sha256;
          })) throw uploadError("Manifest-Prüfsummen stimmen nicht überein");
        }
        // Retired Config files and old .bak files are manifest-validated but never restored.
        const candidates = archived.filter(f => !isRetiredConfigPath(f) && !(coreMode&&isRetiredOperationalPath(f)) && !(isAppStatePath(f) && f.endsWith(".bak")));
        const files=[];
        for(const rel of candidates){
          if(isImmutablePath(rel)){
            if(!validImmutablePath(rel)||manifest.format!==2)
              throw uploadError("Ungültige unveränderliche Dateireferenz im Archiv");
            await assertRestoreDestination(DATA,rel);
            const dest=path.join(DATA,rel);
            const exists=await fs.lstat(dest).then(()=>true,e=>{if(e.code==="ENOENT")return false;throw e;});
            if(exists){
              const [local]=await describeFiles(DATA,[rel]);
              const archivedFile=actual.find(e=>e.path===rel);
              if(local.sha256!==archivedFile.sha256||local.size!==archivedFile.size)
                throw uploadError("Dateiobjekt darf nicht überschrieben werden: "+rel);
              continue;
            }
          }
          files.push(rel);
        }
        if (!candidates.length) throw new Error("Archiv enthält keine Dateien");
        for (const rel of files) {
          if (rel.startsWith("files/.staging/") || rel.startsWith("conf/backup-audit/") || EXCLUDE_REL.has(rel) || rel.split("/")[0] && EXCLUDE_DIRS.has(rel.split("/")[0].toLowerCase()) && !(coreMode&&archivePath.test(rel)) ||
              rel.split("/")[0].startsWith(".restore-") || rel.split("/")[0].startsWith(".stage-")) {
            throw new Error(`Archiv enthält unzulässigen Eintrag: ${rel}`);
          }
          await assertRestoreDestination(DATA, rel);
          if (isAppJson(rel)) {
            try { JSON.parse((await fs.readFile(path.join(staging, rel), "utf8")).replace(/^﻿/, "")); }
            catch { throw new Error(`Beschädigte JSON-Datei im Archiv: ${rel}`); }
          }
        }
        // 3) Zurückspielen als Transaktion: erst ALLE Dateien neben dem Ziel bereitstellen (scheitert das, ist
        //    noch nichts verändert), dann ersetzen; schlägt dabei etwas fehl, wird der alte Stand wiederhergestellt.
        //    protocol.json-Schreiber sind über den Lock ausgesperrt.
        let restored = 0;
        let touched = false;
        await (coreMode?fn=>fn():fn=>withProtocolLock(PROTOCOL_FILE,fn))(async () => {
          // Hilfsdateien liegen in eigenen Arbeitsordnern (gleiches Dateisystem wie die Daten, damit rename atomar ist) –
          // nie als Nachbarn der Zieldateien, damit sie nicht mit Nutzerdateien gleichen Namens kollidieren.
          const workDir = path.join(DATA, `.restore-work-${stamp()}-${process.pid}`);
          const oldDir = path.join(DATA, `.restore-old-${stamp()}-${process.pid}`);
          const plan = files.map((rel) => ({ rel, dst: path.join(DATA, rel), tmp: path.join(workDir, rel), old: path.join(oldDir, rel) }));
          for (const { rel, dst } of plan) if (!path.resolve(dst).startsWith(DATA + path.sep)) throw new Error(`Unzulässiger Pfad: ${rel}`);
          const cleanup = async () => {
            await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
            await fs.rm(oldDir, { recursive: true, force: true }).catch(() => {});
          };
          try {
            for (const { rel, dst, tmp, remove } of plan) {
              if(remove)continue;
              await fs.mkdir(path.dirname(dst), { recursive: true, ...(isImmutablePath(rel)?{mode:0o700}:{}) });
              await fs.mkdir(path.dirname(tmp), { recursive: true });
              await fs.copyFile(path.join(staging, rel), tmp);
              if(isImmutablePath(rel))await fs.chmod(tmp,0o400);
            }
          } catch (e) { await cleanup(); throw e; }
          const done = []; // { dst, old, hadOld }
          try {
            for (const { dst, tmp, old, remove } of plan) {
              let hadOld = false;
              await fs.mkdir(path.dirname(old), { recursive: true });
              try { await fs.link(dst, old); hadOld = true; }   // Hardlink = alter Stand bleibt erhalten
              catch (e) { if (e?.code !== "ENOENT") { await fs.copyFile(dst, old); hadOld = true; } }
              touched = true;
              if(remove) await fs.rm(dst,{force:true}); else await fs.rename(tmp, dst);
              done.push({ dst, old, hadOld });
              if(!remove)restored++;
            }
          } catch (e) {
            const rollbackErrors = [];
            for (const d of done.reverse()) {
              try {
                if (d.hadOld) await fs.rename(d.old, d.dst); else await fs.rm(d.dst, { force: true });
              } catch (re) {
                rollbackErrors.push(d.dst);
                logger.error?.("[backup] Zurückrollen fehlgeschlagen für", d.dst, re.message);
              }
            }
            if (rollbackErrors.length) {
              // Nicht die letzte Kopie der fehlgeschlagenen Rückroll-Dateien löschen.
              throw new Error(`Rücksicherung und Zurückrollen fehlgeschlagen; Arbeitskopien in ${oldDir} und ${workDir} erhalten. Kein automatisches Vor-Backup.`);
            }
            await cleanup();
            throw new Error(`Rücksicherung abgebrochen, alter Stand wiederhergestellt: ${e.message}`);
          }
          await cleanup();
          // "letzter guter Stand" des alten Zustands darf nach der Rücksicherung nicht mehr greifen
          // (erst NACH dem Ersetzen aller Dateien)
          for (const { dst, rel } of plan) if (rel.endsWith(".json") && isAppStatePath(rel)) await fs.rm(`${dst}.bak`, { force: true }).catch(() => {});
        }).catch(async (e) => {
          if (touched && typeof onRestored === "function") { try { await onRestored({ files, rollback: true }); } catch { /* egal */ } }
          throw e;
        });
        if (typeof onRestored === "function") {
          try { await onRestored({ files, rollback: false }); } catch (e) { logger.warn?.("[backup] onRestored:", e.message); }
        }
        logger.log?.(`[backup] Rücksicherung aus ${name}: ${restored} Dateien`);
        return { ok: true, restored, reauthRequired: files.some(rel => rel.startsWith("user/")) };
      } finally {
        if (quiesced) { try { await quiesce.leave(); } catch { /* egal */ } }
        await fs.rm(staging, { recursive: true, force: true }).catch(() => {});
      }
  }

  async function deleteBackup(name) {
    if (!isBackupName(name)) throw Object.assign(new Error("Ungültiger Sicherungsname"), { status: 400 });
    await exclusive(async () => {
      if (uploading.has(name)) throw Object.assign(new Error("Sicherung wird gerade extern übertragen"), { status: 409 });
      // Löschen ist billig und betrifft nur das eigene Archiv: im Core-Betrieb
      // (operative Dateisicherung) auch während laufender Stabsarbeit zulässig.
      await requireBackupWindow();
      await fs.unlink(path.join(BACKUP_DIR, name));
      await fs.rm(externalCacheDirectory(name),{recursive:true,force:true}).catch(()=>{});
    });
  }

  // Extern abgelegte Kopie einer Dateisicherung löschen (Anforderung 06.12.2026).
  // Gleiche Ableitung der Auftrags-ID wie uploadExternal; lokale Datei bleibt.
  async function deleteExternal(name, actor) {
    if (!isBackupName(name)) throw Object.assign(new Error("Ungültiger Sicherungsname"), { status: 400 });
    if (uploading.has(name) || externalBusy) throw Object.assign(new Error("Externe Übertragung läuft"), { status: 409 });
    const cfg = await loadConfig();
    const id=fileBackupRemoteId(name);
    const event={id:randomUUID(),target:"files",action:"delete",actor};
    try{
      const result=await removeRemote({dataDir:DATA,config:cfg.external,names:remoteBackupNames("files",id)});
      rememberExternal(name,{status:"deleted",at:new Date().toISOString()});
      await persistState().catch(()=>{});
      await audit?.event({...event,result:"completed"}).catch(()=>{});
      return result;
    }catch(e){await audit?.event({...event,result:"failed"}).catch(()=>{});throw e;}
  }

  async function openDownload(name) {
    await requireIdle(DATA);
    if (!isBackupName(name)) throw Object.assign(new Error("Ungültiger Sicherungsname"), { status: 400 });
    const file = path.join(BACKUP_DIR, name);
    const st=await fs.stat(file),stream=createReadStream(file);
    const monitor=setInterval(async()=>{if((await readStabStatus(DATA)).active!==false)stream.destroy();},500);
    stream.once("close",()=>clearInterval(monitor));
    return {stream,size:st.size};
  }

  // ---- Unabhängige Zeitpläne (kein Netzwerk-Warten im lokalen Scheduler) ----
  function effectiveInterval(cfg, stab) {
    return stab.active === false ? cfg.intervalMinutes : cfg.activeStabIntervalMinutes;
  }

  function lifecycleDue(due,cfg,stab,last){
    const activation=cfg.onStart?Date.parse(stab.startedAt):NaN,ending=cfg.onEnd?Date.parse(stab.endedAt):NaN;
    if(Number.isFinite(activation)&&activation>last)due=Math.min(due,activation);
    if(Number.isFinite(ending)&&ending>last)due=Math.min(due,ending);
    return due;
  }
  async function nextRunAt(cfgIn, stabIn) {
    await ensureState();
    const cfg = cfgIn || await loadConfig();
    if (!cfg.autoInternal || !cfg.enabled || process.env.BACKUP_AUTO === "off") return null;
    const stab = stabIn || await readStabStatus(DATA);
    const last = (await listBackups()).find((b) => b.kind === "auto");
    const intervalMs = effectiveInterval(cfg, stab) * 60_000;
    const lastAt = Math.max(lastAutoAt, last ? Date.parse(last.createdAt) : 0);
    lastAutoAt = lastAt;
    let due = lastAt ? lastAt + intervalMs : firstDue;
    due=alignBackupSchedule(due,cfg.intervalMinutes,cfg.startAt,stab.active!==false,lastAt);
    due=lifecycleDue(due,cfg,stab,lastAt);
    if (failures > 0 && status.lastRun && !status.lastRun.ok) {
      const wait = Math.min(intervalMs, 60_000 * 2 ** Math.min(failures - 1, 10));
      due = Math.max(due, Date.parse(status.lastRun.at) + wait);
    }
    return due;
  }

  function nextExternalAt(cfg,stab) {
    if (!cfg.autoExternal || !cfg.external.enabled || process.env.BACKUP_AUTO === "off") return null;
    const intervalMs = (stab?.active===false?cfg.external.intervalMinutes:cfg.external.activeStabIntervalMinutes) * 60_000;
    const attempt=status.lastExternal;
    const last=Date.parse(status.lastExternalSuccess?.at ?? (attempt?.ok!==false?attempt?.at:""))||0;
    const attemptAt=Date.parse(attempt?.at)||0;
    const deferred=attempt?.deferred===true||attempt?.error==="Übertragung verschoben";
    const align=anchor=>alignBackupSchedule(anchor?anchor+intervalMs:firstDue,
      cfg.external.intervalMinutes,cfg.external.startAt,stab.active!==false,anchor);
    let due=lifecycleDue(align(last),cfg.external,stab,last);
    // The historical last attempt is a UI status, not schedule progress.
    // Recover old status files too; only an actual scheduled deferral is due.
    const pending=Date.parse(status.externalDeferredAt)|| (deferred&&attempt?.scheduled!==false?attemptAt:0);
    const retry=Date.parse(status.externalDeferredRetryAt)|| (pending?pending+60000:0);
    const failure=Date.parse(status.externalFailedAt)|| (!deferred&&attempt?.ok===false?attemptAt:0);
    if(failure)due=Math.max(due,align(failure));
    if(pending)due=Math.max(Math.min(due,pending),retry);
    return due;
  }

  async function localTick() {
    if (!started || localTickRunning || maintenance()) return;
    localTickRunning = true;
    try {
      const due = await nextRunAt();
      if (started && due !== null && due <= Date.now() && !busy && !activeManual) {
        await createBackup({ kind: "auto", external: false });
      }
    } catch (e) {
      if (e?.status !== 409) logger.error?.("[backup] Automatische lokale Sicherung:", e.message);
    } finally { localTickRunning = false; }
  }

  async function externalTick() {
    if (!started || externalTickRunning || externalBusy || maintenance()) return;
    externalTickRunning = true;
    try {
      await ensureState();
      const cfg = await loadConfig();
      if((await recoveredExternalStatus(cfg.external)).pending)return;
      const due = nextExternalAt(cfg,await readStabStatus(DATA));
      if (started && due !== null && due <= Date.now() && !busy && !externalBusy && !activeManual) {
        await runExternalNow(cfg,undefined,"scheduled-external");
      }
    } catch (e) {
      if (e?.status !== 409) logger.error?.("[backup] Automatische externe Sicherung:", e.message);
    } finally { externalTickRunning = false; }
  }

  function start() {
    if (started) return;
    started = true;
    firstDue = Date.now() + 60_000;
    // Kurzer Poll erkennt Konfigurations- und Stabswechsel auch bei geschlossenem Browser.
    localTimer = setInterval(() => { localTick().catch(() => {}); }, 5000);
    externalTimer = setInterval(() => { externalTick().catch(() => {}); }, 5000);
    localTimer.unref?.();
    externalTimer.unref?.();
    localTick().catch(() => {});
    externalTick().catch(() => {});
  }

  function stop() {
    started = false;
    clearInterval(localTimer); clearInterval(externalTimer);
    localTimer = externalTimer = null;
  }

  async function getState() {
    await ensureState();
    let cfg, configError = null;
    try { cfg = await loadConfig(); } catch (e) { cfg = sanitizeConfig({enabled:false,external:{enabled:false}}); configError = e.message; }
    const stabStatus = await readStabStatus(DATA);
    const next = configError ? null : await nextRunAt(cfg, stabStatus).catch(() => null);
    const external=await externalSetup(cfg.external);
    const recovery=await recoveredExternalStatus(cfg.external,external);
    const extNext = configError||recovery.pending ? null : nextExternalAt(cfg,stabStatus);
    const manualJob=await fs.readFile(MANUAL_JOB_FILE,"utf8").then(JSON.parse).catch(()=>null);
    if(manualJob?.status==="running"&&!activeManual)manualJob.status="interrupted";
    const {signature,...setup}=external;
    return {
      externalSetup:{...setup,recoveryPending:recovery.pending,gpgReady:recovery.gpgReady,testedAt:signature&&status.externalConnection?.signature===signature?status.externalConnection.testedAt:null},
      manualJob,config: cfg, configError,
      externalGpgRecipient:cfg.external.gpgRecipient||(gpgFingerprint.test(process.env.EINFO_BACKUP_GPG_RECIPIENT??"")?process.env.EINFO_BACKUP_GPG_RECIPIENT:null),
      externalConfigured:!configError&&!validateConfig({...cfg,external:{...cfg.external,enabled:true}}),
      backups:(await listBackups()).map(backup=>({...backup,remoteId:fileBackupRemoteId(backup.name),external:uploading.has(backup.name)?{status:"running"}:
        status.fileExternal?.[backup.name]??(status.lastExternalSuccess?.name===backup.name?{status:"completed",at:status.lastExternalSuccess.at}:null)})),
      nextRunAt: next === null ? null : new Date(next).toISOString(),
      nextExternalAt: extNext === null ? null : new Date(extNext).toISOString(),
      autoDisabledByEnv: process.env.BACKUP_AUTO === "off",
      stabStatus, effectiveIntervalMinutes: effectiveInterval(cfg, stabStatus),
      busy: !!busy, externalBusy,
      lastLocalSuccessAt:lastAutoAt?new Date(lastAutoAt).toISOString():null,
      lastRun: status.lastRun, lastExternal: status.lastExternal, externalJob:status.externalJob,
      lastExternalSuccess: status.lastExternalSuccess,
      externalPaused: cfg.external.enabled && status.lastExternal?.ok === false,
    };
  }

  return {
    loadConfig, loadAutomationPolicy, saveConfig, listBackups, createBackup,queueManualBackup, restoreBackup, restoreUpload, deleteBackup, deleteExternal,
    openDownload, testExternal, externalIdentity, configureExternalGpg, inspectExternalHost:credentials.inspectHost, confirmExternalHost:credentials.confirmHost, sendExternal, runExternalNow, queueManualExternal, getState, start, stop, reserveDatabaseOperation,stageFileArchive,
  };
}
