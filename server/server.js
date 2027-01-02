import {classifyPegelScope,pegelScopeArea} from "./services/regionalPegelScope.mjs";
import {readUpstreamPegelKeys} from "./services/pegel/pegelAreas.js";
import {getWeatherConfig} from "./services/weather/weatherConfig.js";
import {createRegionalEtbService} from "./services/regionalEtbService.mjs";
import {regionalEtbRules} from "./services/regionalEtbRules.mjs";
import {readWeatherEtbObservations} from "./services/weather/weatherService.js";
import {readPegelEtbObservations,readPegelEtbRuleOptions} from "./services/pegel/pegelService.js";
import {weatherEtbRuleOptions} from "./services/weather/weatherEtbObservations.js";
import {aiAnalysisConfigStore} from "./services/aiAnalysisConfigStore.mjs";
import { securityHeaders } from "./middleware/securityHeaders.mjs";
import {workerConfigStore} from "./services/workerConfigStore.mjs";

import {isWorkerConfigRequest} from "./utils/workerConfig.mjs";
import { publishDeployRuntimeIdentity } from "./utils/deployRuntimeGuard.mjs";
import {createDatabaseAudit} from "./services/databaseAudit.mjs";
import {monitorBackupPressure,handleCoreBackupStatus,configureCoreBackupStatus} from "./services/backupPressure.mjs";
import "./utils/loadEnv.mjs";
import { HTTP_HEADERS_TIMEOUT_MS, HTTP_KEEP_ALIVE_TIMEOUT_MS } from "./utils/httpServerTimeouts.mjs";
import { installTechnicalConsole, technicalHttpErrors, technicalLog } from "./utils/technicalLogger.mjs";

import express from "express";
import http from "http";

import { Server as SocketIOServer } from "socket.io";
import compression from "compression";
import cors from "cors";
import crypto from "node:crypto";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import PDFDocument from "pdfkit";
import puppeteer from "puppeteer";
import { userHasProtocolEditPermission, userHasAufgabenboardEditPermission, stabRoleCheck } from "./routes/operationalPermissions.mjs";
import {createAiActionRoutes} from "./routes/aiActionRoutes.mjs";
import {createOperationalCoreRoutes} from "./routes/operationalCoreRoutes.mjs";
import {createOperationalFetcher} from "./services/operationalFetcher.mjs";
import {demoModeActive,operationalEtbAllowed,operationalClosed,recordDemoTechnicalAudit} from "./services/operationalDemo.mjs";
import {configRoles} from "./services/configRoles.mjs";
import {roleApps} from "./utils/roleApps.mjs";
import {readAiMemoryContext} from "./services/aiMemoryContext.mjs";
import {readAiOperationalData} from "./services/aiOperationalContext.mjs";
import {expectedScope,scopeOf,actorOf} from "./routes/operationalHttp.mjs";
import {createOperationalDomain} from "./services/operationalDomain.mjs";
import {projectOperationalBoard} from "./services/operationalBoardProjection.mjs";
import {coreChangeEvents,isLockOnly} from "./utils/operationalChangeEvents.mjs";
import {readOperationalWmsSnapshot} from "./services/operationalWmsSnapshot.mjs";
import {projectStabStatus} from "./services/operationalScenarioProjection.mjs";
import {getDefaultDueOffsetMinutes} from "./utils/defaultDueOffset.mjs";
import {downloadJournal} from "./utils/journalDownloads.mjs";
import { subjectFromInformation } from "./utils/geschaeftsbuch.mjs";

import { createEtbService } from "./utils/einsatztagebuch.mjs";
import { databaseRegistry, withCoreDbClient, withConfigDbClient, coreTransaction, configTransaction, geoTransaction, onConfigTableChanged } from "./db/runtime.mjs";
import {createRetryInitializer} from "./utils/retryInitializer.mjs";
import {createConfigModuleStore,getConfigModules} from "./services/configModuleStore.mjs";
import {operationalPolicy,resolveNearbyRadius,validateOperationalPolicy} from "./services/configOperationalPolicy.mjs";
import {authorizedWmsRequest,wmsToken} from "./utils/wmsCatalogClient.mjs";
import { configCatalogs } from "./services/configCatalogs.mjs";
import journalDownloadsRouter, { requireJournalPermission, etbRulesRouter } from "./routes/journalDownloads.js";
import attachPrintRoutes from "./printRoutes.js";
import attachIncidentPrintRoutes from "./routes/incidentPrintRoutes.js";
import { targetRoleOrSend, requireAufgabenEdit, userRoleFromReq } from "./routes/operationalPermissions.mjs";

import { createIncidentUploadsRoutes } from "./routes/incidentUploadsRoutes.js";
import userRolesRouter from "./routes/userRoles.js";
import createMailRouter from "./routes/mail.js";
import {createAdminWebSearchRoutes} from "./routes/adminWebSearch.js";
import createAdminMailConfigRoutes from "./routes/adminMail.js";
import createAdminAssetProxyRoutes from "./routes/adminAssetProxy.js";
import createMailInboxRouter from "./routes/mailInbox.js";
import createContactsRouter from "./routes/contacts.js";
import createHydroRoutes from "./routes/hydroRoutes.js";
import createWeatherRoutes from "./routes/weatherRoutes.js"; // Wetter (GeoSphere) – eigenes Modul server/services/weather/
import createPegelRoutes from "./routes/pegelRoutes.js"; // Pegel (BMLUK/eHYD) – eigenes Modul server/services/pegel/
import createLagekarteStartRoutes from "./routes/lagekarteStartRoutes.js"; // Lagekarte: Startansicht
import { loadWmsBoardFeatures } from "./utils/wmsBoardFeatures.mjs";
import { validateLagekarteExport, storeLagekarteExport } from "./utils/lagekarteExport.mjs";
import { isMailConfigured, sendMail } from "./utils/mailClient.mjs";
import { getMailInboxConfig, evaluateConfiguredInbox } from "./utils/mailEvaluator.mjs";


import createServerPrintRoutes from "./routes/serverPrintRoutes.js";
import { getProtocolCreatedAt, parseAutoPrintTimestamp } from "./utils/autoPrintHelpers.js";
import { listSystemPrinters, sanitizePrinterName } from "./utils/printerUtils.mjs";
import { sendRawText, formatProtocolLines, sanitizeLineCols, sanitizeLinePollSec, LINE_COLS_DEFAULT, LINE_POLL_SEC_DEFAULT } from "./utils/linePrinter.mjs";
import { getLogDirCandidates } from "./utils/logDirectories.mjs";
import { DATA_ROOT } from "./utils/pdfPaths.mjs";
import { generateWeatherFileIfWarning, collectWarningDatesFromMails, isWeatherWarningToday, handleWeatherIncidentAndSvgForNewCard, getWeatherHookDiagnose } from "./utils/weatherWarning.mjs";
import { generateFeldkirchenSvg, deleteFeldkirchenSvg } from "./utils/generateFeldkirchenSvg.mjs";
import {
  createMailScheduleRunner,
  sanitizeMailScheduleEntry,
  validateMailScheduleEntry,
} from "./utils/mailSchedule.mjs";
import {
  createApiScheduleRunner,
  sanitizeApiScheduleEntry,
  validateApiScheduleEntry,
} from "./utils/apiSchedule.mjs";


import { hasBoardEditPermission, hasPersonnelEditPermission, hasPersonnelViewPermission, hasTileContactEditPermission } from "./utils/boardPermissions.mjs";

import { protectAsyncHandlers } from "./utils/asyncRoute.mjs";

import {operationalChildren} from "./utils/operationalChildren.mjs";
import { assertRestoreProcessesStopped } from "./utils/restoreProcessGuard.mjs";
import { openRequestDataCache, invalidateRequestData } from "./utils/requestDataCache.mjs";
import { maintenanceStatus,trackRestoreResponse,createRestoreGate, isRestoreReadOnlyStream, isRestoreDiagnostic } from "./utils/restoreGate.mjs";
import { discardText } from "./utils/protocolDiscard.mjs";
import { createProtocolSessionLockCleanup } from "./services/protocolSessionLockCleanup.mjs";
import {createExclusiveMaintenanceRepository,assertNoPersistedMaintenance} from "./services/exclusiveMaintenanceRepository.mjs";
import { writeRestoreJournal } from "./services/postgresRestoreJournal.js";
import { socketOriginAllowed, emitAuthorizedEvents, isInternalMapRequest, mapScheduleFetch } from "./utils/realtimeSecurity.mjs";

// 🔐 Neues User-Management
import { publicErrorMessage, errorCode } from "./utils/publicError.mjs";
import { User_authMiddleware, User_createRouter, User_requireAuth, User_requireAdmin, User_hasRole, User_onSessionDestroyed, User_onSessionsDestroyed, User_readSession, User_onlineRoleIds, User_simulationRoleIds, User_isAnyRoleOnline, createMaintenanceDiagnostics, User_configureSessionSweepGate } from "./User_auth.mjs";
import { identityStore, User_getById, User_isUnlocked, User_setGlobalFetcher, User_getGlobalFetcher, User_hasGlobalFetcher } from "./User_store.mjs";

// Fetcher Runner
import { ffStart, ffStop, ffStatus, ffRunOnce } from "./ffRunner.js";
import {haversineKm} from "./utils/geoDistance.mjs";
import { configureChatbotOperationalCore, syncAiAnalysisLoop, chatbotStatus, chatbotStatusWithHealth, isAiEnabled, chatbotServerStart, workerStart, workerStop, stopAll } from "./chatbotRunner.js";
import { createTileProxyRouter } from "./tileProxy.mjs";
import { createAssetProxyRouter } from "./assetProxy.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Vom Runner gestartete Chatbot-Prozesse erben dieses Geheimnis; externe Dienste explizit konfigurieren.
process.env.EINFO_INTERNAL_SERVICE_TOKEN ||= crypto.randomBytes(32).toString("hex");
installTechnicalConsole("server");
const app  = protectAsyncHandlers(express());
app.disable("x-powered-by"); // kein Hinweis auf Framework/Version
app.use(securityHeaders());
app.use(technicalHttpErrors("server"));
const restoreGate = createRestoreGate({onDrainTimeout:blockers=>{
  for(const op of blockers) technicalLog("restore","drain-timeout",{phase:"maintenance",tag:op.label,count:op.count,durationMs:op.durationMs});
}});
operationalChildren.configure(restoreGate);
const operationalProcesses=()=>({fetcher:ffStatus(),...chatbotStatus(),children:operationalChildren.status()});
User_configureSessionSweepGate(fn=>restoreGate.run(fn,"session-cleanup"));
const maintenanceDiagnostics = createMaintenanceDiagnostics();
let maintenanceCoreStatus=null;
// Persist a recovery marker before any database connection/name change. A
// process crash cannot silently resume writes against an uncertain target.
const databaseRecoveryFile = path.join(DATA_ROOT, "conf", "postgres-restore-recovery.json");
let databaseRecoveryRequired = false;
try { await fs.access(databaseRecoveryFile); databaseRecoveryRequired = true; }
catch (e) { if (e.code !== "ENOENT") databaseRecoveryRequired = true; }
const exclusiveMaintenanceRepository=createExclusiveMaintenanceRepository({
  transaction:coreTransaction,
  ...(process.env.EINFO_KI_BENCHMARK==="1"?{configTransaction,geoTransaction}:{})
});
if (databaseRecoveryRequired) await restoreGate.enter();
else await assertNoPersistedMaintenance(exclusiveMaintenanceRepository);
async function databaseJournal(record) {
  if(record)maintenanceCoreStatus=null;
  await writeRestoreJournal(databaseRecoveryFile, record);
}

const corsOrigins = new Set(String(process.env.EINFO_CORS_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean));
const corsOrigin = (origin, callback) => callback(null, !origin || corsOrigins.has(origin));
// Request-Timeout umfasst auch den Empfang großer Backup-Dateien.
// Begrenzt lassen (keine unendlichen Uploads); bei langsamen Netzen konfigurierbar.
const uploadTimeoutMs = Number(process.env.EINFO_HTTP_REQUEST_TIMEOUT_MS ?? 3600000);
const httpServer = http.createServer({
  requestTimeout: Number.isSafeInteger(uploadTimeoutMs) && uploadTimeoutMs >= 300000
    ? uploadTimeoutMs : 3600000,
  headersTimeout: HTTP_HEADERS_TIMEOUT_MS,
}, app);
// Node schließt ungenutzte Keep-Alive-Verbindungen standardmäßig nach 5 s.
// Ein Client, der eine solche Verbindung genau dann wiederverwendet, erhält
// ECONNRESET (z. B. Playwright im Langlauf). Länger als übliche Client-Pausen.
httpServer.keepAliveTimeout = HTTP_KEEP_ALIVE_TIMEOUT_MS;
const io = new SocketIOServer(httpServer, {
  path: "/socket.io",
  cors: { origin: corsOrigin, credentials: true },
  allowRequest: (req, callback) => callback(null, !restoreGate.active && socketOriginAllowed(req.headers, corsOrigins)),
});
app.set("io", io);
io.use((socket, next) => {
  if (restoreGate.active) return next(new Error("MAINTENANCE"));
  // The current Socket.IO channels only publish data. Fence any future
  // inbound application event without forcibly disconnecting existing clients
  // (server-side disconnect would disable Socket.IO automatic reconnect).
  socket.use((_packet, proceed) => restoreGate.active ? proceed(new Error("MAINTENANCE")) : proceed());
  Promise.resolve(User_authMiddleware()(socket.request, null, () => {
    if (!socket.request.user) return next(new Error("UNAUTHORIZED"));
    if (restoreGate.active) return next(new Error("MAINTENANCE"));
    next();
  })).catch(next);
});
// Rechte unmittelbar vor Versand aus dem aktuellen Benutzerbestand lesen; kein Verlängern der Sitzung.
const emitPrivateSocketEvents = (events, allowed) => {
  void emitAuthorizedEvents(io.sockets.sockets.values(), events, {
    getSession: User_readSession, allowed,
  }).catch(err => console.warn("[socket] Versand fehlgeschlagen:", err?.message));
};
const emitPrivateSocket = (event, data, allowed) => emitPrivateSocketEvents([[event,data]],allowed);
User_onSessionDestroyed((session) => {
  for (const socket of io.sockets.sockets.values()) {
    if(session.digest?socket.request.session?.digest===session.digest:socket.request.session?.userId===session.userId)socket.disconnect(true);
  }
});
const PORT = process.env.PORT || 4040;
const SECURE_COOKIES = process.env.KANBAN_COOKIE_SECURE === "1";

const ROOT      = path.join(__dirname);
const DATA_DIR  = DATA_ROOT;
// One authoritative SQL Core, including isolated tests.
const operationalDomain=createOperationalDomain({transaction:coreTransaction,dataDir:DATA_DIR});
// Normal logout awaits Core cleanup; transient failures retry independently
// through the restore gate. Restore flushes after pools reopen.
const protocolSessionLocks=createProtocolSessionLockCleanup({
  gate:restoreGate,release:ids=>operationalDomain.releaseProtocolLocks(ids),
  onRetryError:error=>console.warn("[protocol] session lock cleanup retry:",error?.message),
});
User_onSessionsDestroyed(protocolSessionLocks.revoke);
const readOperationalBoard=()=>operationalDomain.snapshot((_state,read)=>read?.board()??{columns:{}});
{
  configureChatbotOperationalCore(true);
  const backupStatus=state=>({...projectStabStatus(state),changedAt:new Date(state.changed_at).toISOString()});
  configureCoreBackupStatus({
    read:async()=>maintenanceCoreStatus??backupStatus(await operationalDomain.lifecycle.read()),
    publication:publish=>operationalDomain.snapshot(state=>publish(backupStatus(state))),
    port:PORT,
  });
}

publishDeployRuntimeIdentity(__dirname, DATA_DIR);
const DIST_DIR  = path.join(ROOT, "dist");
const PUBLIC_DIR = path.join(ROOT, "public");


const ERROR_LOG_FILE_NAME = "Log.txt";
const errorLogDirCandidates = dedupeDirs([
  ...getLogDirCandidates(),
  path.join(DATA_DIR, "logs"),
  DATA_DIR,
]);
let activeErrorLogDir = null;
let lastErrorLogKey = null;


const autoPrintConfigStore = createConfigModuleStore("autoPrint");

const AUTO_PRINT_OUTPUT_DIR = path.resolve(
  process.env.KANBAN_PROTOKOLL_PRINT_DIR || path.join(DATA_DIR, "prints", "protokoll"),
);


function parseIntervalEnv(name, fallback, { min = 1, allowZero = false } = {}) {
  const raw = process.env[name];
  if (raw === undefined || raw === null || raw === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  const normalized = Math.floor(parsed);
  const baseMin = allowZero ? 0 : 1;
  const effectiveMin = Math.max(baseMin, min ?? baseMin);
  if (normalized < effectiveMin) return fallback;
  return normalized;
}


const UI_STATUS_POLL_INTERVAL_MS = parseIntervalEnv("UI_STATUS_POLL_INTERVAL_MS", 3_000);
const UI_ACTIVITY_POLL_INTERVAL_MS = parseIntervalEnv("UI_ACTIVITY_POLL_INTERVAL_MS", 1_000);
const AUTO_IMPORT_DEFAULT_INTERVAL_SEC = parseIntervalEnv("AUTO_IMPORT_DEFAULT_INTERVAL_SEC", 30);
const AUTO_PRINT_DEFAULT_INTERVAL_MINUTES = parseIntervalEnv("AUTO_PRINT_DEFAULT_INTERVAL_MINUTES", 10);
const AUTO_PRINT_MIN_INTERVAL_MINUTES = parseIntervalEnv("AUTO_PRINT_MIN_INTERVAL_MINUTES", 1);
const AI_ANALYSIS_MIN_INTERVAL_MINUTES = parseIntervalEnv("AI_ANALYSIS_MIN_INTERVAL_MINUTES", 1, { min: 1 });
const FF_ACTIVITY_SWEEP_INTERVAL_MS = parseIntervalEnv("FF_ACTIVITY_SWEEP_INTERVAL_MS", 60_000);
const MAIL_SCHEDULE_DEFAULT_INTERVAL_MINUTES = parseIntervalEnv("MAIL_SCHEDULE_DEFAULT_INTERVAL_MINUTES", 60, { min: 1 });
const MAIL_SCHEDULE_MIN_INTERVAL_MINUTES = parseIntervalEnv("MAIL_SCHEDULE_MIN_INTERVAL_MINUTES", 1, { min: 1 });
const MAIL_SCHEDULE_SWEEP_INTERVAL_MS = parseIntervalEnv("MAIL_SCHEDULE_SWEEP_INTERVAL_MS", 60_000, { min: 5_000 });
const API_SCHEDULE_DEFAULT_INTERVAL_MINUTES = parseIntervalEnv("API_SCHEDULE_DEFAULT_INTERVAL_MINUTES", 60, { min: 1 });
const API_SCHEDULE_MIN_INTERVAL_MINUTES = parseIntervalEnv("API_SCHEDULE_MIN_INTERVAL_MINUTES", 1, { min: 1 });
const API_SCHEDULE_SWEEP_INTERVAL_MS = parseIntervalEnv("API_SCHEDULE_SWEEP_INTERVAL_MS", 60_000, { min: 5_000 });


// ==== Auto-Import ====
const autoImportConfigStore = createConfigModuleStore("autoImport");
const AUTO_DEFAULT_FILENAME = "list_filtered.json";
const AUTO_DEFAULT          = { enabled:false, intervalSec:AUTO_IMPORT_DEFAULT_INTERVAL_SEC, filename:AUTO_DEFAULT_FILENAME, demoMode:false };

const AUTO_PRINT_DEFAULT    = {
  enabled:false, intervalMinutes:AUTO_PRINT_DEFAULT_INTERVAL_MINUTES, lastRunAt:null, entryScope:"interval", scope:"interval",
  printer:"",                                   // Variante 1: PDF-Sammeldruck – "" = Systemstandard
  lineEnabled:false, linePrinter:"",            // Variante 2: Zeilendruck (Nadeldrucker, RAW)
  lineCols:LINE_COLS_DEFAULT, linePollSec:LINE_POLL_SEC_DEFAULT,
};

function resolveAutoIntervalSeconds(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : AUTO_DEFAULT.intervalSec;
}

function resolveAutoIntervalMs(value) {
  return resolveAutoIntervalSeconds(value) * 1_000;
}

// Merker für Import-Status
let importLastLoadedAt = null;   // ms
let importLastFile     = null;   // string
let autoNextAt         = null;   // ms – nächster geplanter Auto-Import
let autoPrintTimer     = null;
let autoPrintRunning   = false;
let linePrintTimer     = null;
let linePrintRunning   = false;
let linePrintLastRunAt = null;   // nur im Speicher – getrennt vom PDF-lastRunAt

// ----------------- Helpers -----------------
async function ensureDir(p){ await fs.mkdir(p,{ recursive:true }); }

function dedupeDirs(dirs) {
  const seen = new Set();
  const out = [];
  for (const dir of dirs) {
    if (!dir) continue;
    const normalized = path.resolve(dir);
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}

// === Mail-Inbox Polling =====================================================
let mailInboxPollTimer=null,mailInboxPollRunning=false,lastInboxPollAt=0;

async function pollMailInboxOnce() {
  try {
    const cfg=await getMailInboxConfig();
    if(!cfg.enabled||Date.now()-lastInboxPollAt<cfg.pollSeconds*1000)return;
    lastInboxPollAt=Date.now();
    const scope=scopeOf(await operationalDomain.lifecycle.read());
    await evaluateConfiguredInbox(cfg,{dataDir:DATA_DIR,scope,consume:consumeMailInbox});
  } catch (err) {
    console.error("[mail-poll] Fehler beim Lesen des Postfachs",err?.message||err?.code||"Abruf fehlgeschlagen");
  }
}
async function consumeMailInbox({mails,acknowledge,rules,skippedMails}){
    const committed=[];
    const relevant = mails.filter(m=>m.evaluation?.relevant===true);

    if (!relevant.length) {
      console.log("[mail-poll] Keine relevanten Mails gefunden");
      return {mails,rules,skippedMails};
    }

    const ids = relevant.map((m) => m.id).join(", ");
    console.log(`[mail-poll] Relevante Mails gefunden: ${ids}`);

    for (const mail of relevant) {
      try {
        const applied=await appendProtocolEntryFromMail(mail, acknowledge);
        if(applied)committed.push(mail);
      } catch (err) {
        console.error("[mail-poll] Fehler beim Erzeugen des Protokolleintrags", {
          id: mail.id,
          error: err?.message || String(err),
        });
      }
    }

    // 3) Wetterwarnungs-Dateien anhand der gleichen Mails erzeugen
    try {
      const warningDates = collectWarningDatesFromMails(committed);
      await generateWeatherFileIfWarning(warningDates);
      console.log("[mail-poll] Wetterwarnungs-Dateien aktualisiert");
    } catch (err) {
      console.error(
        "[mail-poll] Fehler beim Aktualisieren der Wetterwarnungs-Dateien",
        err?.message || err
      );
    }
    return {mails,rules,skippedMails};
}


// === Mail → Protokoll-Eintrag ===============================================


function senderAddress(mail) {
  const from = mail?.from;
  if (!from) return "";
  if (typeof from?.address === "string") return from.address.trim();
  if (Array.isArray(from) && typeof from[0]?.address === "string") return from[0].address.trim();
  if (Array.isArray(from?.value) && typeof from.value[0]?.address === "string") return from.value[0].address.trim();
  if (typeof from === "string") return from.trim();
  if (typeof from?.text === "string") return from.text.trim();
  return "";
}


// Persist mail and follow-up work in one SQL command.
async function appendProtocolEntryFromMail(mail, acknowledge) {
  {
    if(!mail._inboxKey||!mail._inboxId)throw Error("Dauerhafte Mail-ID fehlt");
    const scope=mail._inboxScope,current=scopeOf(await operationalDomain.lifecycle.read());
    if(!scope||scope.id!==current.id||scope.generation!==current.generation){
      // Keep the archived raw mail, but never insert evidence into a new
      // workspace merely because delivery/retry outlasted the old one.
      await acknowledge(mail._inboxId,scope?"stale":"unbound");
      console.warn("[mail-poll] Mail ohne aktuellen Arbeitsbereich archiviert",mail._inboxId);
      return false;
    }
    const mailDate=new Date(mail.date??mail._inboxQueuedAt);
    if(!Number.isFinite(mailDate.getTime())||!mail._inboxQueuedAt)throw Error("Dauerhafter Mailzeitpunkt fehlt");
    const subject=String(mail.subject??"").trim(),information=(String(mail.text||mail.body||subject).trim()||"(ohne Text)").slice(0,2000);
    const fromAddress=senderAddress(mail),sender=(fromAddress?"Von "+fromAddress:"Mail-Eingang").slice(0,500);
    const weather=collectWarningDatesFromMails([mail]).length>0;
    const dueMinutes=weather?await getDefaultDueOffsetMinutes():0;
    const actor={id:"system:mail-auto",label:"MAIL-AUTO"};
    const result=await operationalDomain.atomic({scope,roleIds:weather?["S2"]:[]},async tx=>{
      const result=await tx.protocol.create({actor,requestKey:"mail-"+crypto.createHash("sha256").update(mail._inboxKey).digest("hex"),input:{
        eventAt:mailDate.toISOString(),direction:"ein",channel:"E-Mail",messageType:"Lagemeldung",sender,content:information,status:"open",
        actions:weather?Array.from({length:5},(_,i)=>({action:"",responsibility:i===0?"S2":null,status:"open"})):[],
        recipients:[{id:"LTSTB",label:"LtStb"},{id:"S2",label:"S2"}],
        details:{betreff:subject||subjectFromInformation(information),anmerkungen:"",verantwortliche:weather?["S2"]:[],
          otherRecipientConfirmation:{confirmed:false,by:null,byRole:null,at:null},
          meta:{createdVia:weather?"weather-mail":"mail",mailInboxSourceKey:mail._inboxKey}}
      }});
      if(weather&&!result.replayed)await tx.tasks.ensureFromProtocol({roleId:"S2",taskId:crypto.randomUUID(),actor,input:{
        title:sender,roleLabel:"S2",responsibleId:"S2",responsibleLabel:"S2",description:information,status:"Neu",
        originProtocolId:result.entry.id,protocolIds:[],dueAt:new Date(Date.now()+dueMinutes*60000).toISOString(),
        details:{type:"Lagemeldung",meta:{source:"protokoll",protoNr:result.entry.gz}}
      }});
      return result;
    });
    await acknowledge(mail._inboxId,"committed");
    if(!result.replayed)await onCoreCommitted({result:{nr:result.entry.gz},kind:"mail"});
    return true;
  }

}


function startMailInboxPolling(){
  if(mailInboxPollTimer)return;
  const runner=async()=>{
    if(mailInboxPollRunning)return;
    mailInboxPollRunning=true;
    try{await restoreGate.run(pollMailInboxOnce,"mail-poll");}
    catch(err){console.warn("[mail-poll]",err?.message);}
    finally{mailInboxPollRunning=false;}
  };
  void runner();mailInboxPollTimer=setInterval(runner,5000);mailInboxPollTimer.unref?.();
}

startMailInboxPolling();


// === Aktivität & Auto-Stop (Fetcher) =========================================
let lastActivityMs = Date.now();
function markActivity(reason=""){
  lastActivityMs = Date.now();
  if (reason) console.log(`[activity] ${reason} @ ${new Date().toISOString()}`);
}
let autoStopTimer = null;
autoStopTimer = setInterval(() => restoreGate.run(async () => {
  try{
    const {fetcherIdleMinutes}=await operationalPolicy.get();
    if (fetcherIdleMinutes===null) return;
    const idleMin = (Date.now() - lastActivityMs) / 60000;
    if (idleMin >= fetcherIdleMinutes) {
      const st = ffStatus();
      if (st.running) {
        console.log(`[auto-stop] ${idleMin.toFixed(1)} min idle → Fetcher stoppen`);
        await ffStop();
        // Auto-Import ebenfalls stoppen & deaktivieren
        clearAutoTimer(); autoNextAt=null;
        try {
          const cfg = await readAutoCfg();
          if (cfg.enabled) {
            await writeAutoCfg({ enabled: false },"system:auto-stop");
            console.log("[auto-stop] Auto-Import deaktiviert (wegen Fetcher-Auto-Stop)");
          }
        } catch (e) {
          await appendError("auto-stop/disable-autoimport", e);
        }
      }
    }
  }catch(e){
    await appendError("auto-stop", e);
  }
 },"auto-stop").catch(err => console.warn("[auto-stop]", err?.message)), FF_ACTIVITY_SWEEP_INTERVAL_MS);

async function writeFileAtomic(file, data, enc="utf8"){
  await ensureDir(path.dirname(file));
  const tmp = `${file}.tmp-${Math.random().toString(36).slice(2)}`;
  await fs.writeFile(tmp, data, enc);
  await fs.rename(tmp, file);
}
async function writeJson(file, obj){ await writeFileAtomic(file, JSON.stringify(obj, null, 2), "utf8"); }

async function readJson(file, fallback){
  try{ const txt = await fs.readFile(file, "utf8"); return JSON.parse(txt); }
  catch(e){
    try{ await new Promise(r=>setTimeout(r,50)); const txt2 = await fs.readFile(file, "utf8"); return JSON.parse(txt2); }
    catch{ return fallback; }
  }
}

async function ensureTypeKnown(value, actorId) {
  // Catalog learning remains best effort: a Config outage must not block an
  // operational incident creation. It is explicitly logged, never written to JSON.
  try {
    await configCatalogs.rememberIncidentType(value, String(actorId ?? ""));
  } catch (err) {
    await appendError("incident-type/config", err);
  }
}


// GPS > manuell > leer


// --- Zeitformatierung ---
const pad=n=>String(n).padStart(2,"0");
function tsFile(){ const d=new Date(); return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`; }
function tsHuman(){ return new Intl.DateTimeFormat("de-AT",{year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false}).format(new Date()); }
function fmt24(iso){ return new Intl.DateTimeFormat("de-AT",{year:"2-digit",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false}).format(new Date(iso||Date.now())); }


function invalidateVehiclesCache() {
  invalidateRequestData("operational.vehicles","config.catalog.unitTemplates");
}


// ---- Fehler-Logging ----
async function appendError(where, err, extra){
  const ts = tsHuman();
  const msg = (err && err.stack) ? String(err.stack) : String(err?.message || err || "-");
  const extraStr = extra ? " " + JSON.stringify(extra) : "";
  const line = `[${ts}] [${where}] ${msg}${extraStr}`;

  const firstChoice = activeErrorLogDir ? [activeErrorLogDir] : [];
  const candidates = [...firstChoice, ...errorLogDirCandidates.filter((dir) => dir !== activeErrorLogDir)];

  for (const dir of candidates) {
    try {
      await ensureDir(dir);
      await fs.appendFile(path.join(dir, ERROR_LOG_FILE_NAME), `${line}\n`, "utf8");
      activeErrorLogDir = dir;
      lastErrorLogKey = null;
      return;
    } catch (error) {
      const message = error && typeof error === "object" && "message" in error
        ? error.message
        : String(error);
      const errorKey = `${dir}:${message}`;
      if (lastErrorLogKey !== errorKey) {
        console.error(`[Log.txt] write failed: ${message} (${dir})`);
        lastErrorLogKey = errorKey;
      }
      if (activeErrorLogDir === dir) {
        activeErrorLogDir = null;
      }
    }
  }

  console.error(`[Log.txt] ${line}`);
}

// Für CSV-Log


// ----------------- Middlewares -----------------


app.use(compression({
   filter: (req, res) => {
     const accept = String(req.headers?.accept || "").toLowerCase();
     const p = String(req.path || "");

     // /api/situation/question/stream: Compression-Wrapper ERZWINGEN,
     // damit res.flush() verfügbar ist → echtes Token-by-Token Streaming.
     // WICHTIG: compression.filter() lehnt text/event-stream ab (nicht in
     // compressible-DB), daher hier explizit true zurückgeben BEVOR der
     // allgemeine SSE-Ausschluss greift.
     if (p === "/api/situation/question/stream") return true;

     // SSE niemals komprimieren (sonst buffering -> UI Updates kommen zu spät)
     if (
       accept.includes("text/event-stream") ||
       p === "/api/situation/analysis/status/stream" ||
       p === "/api/events"
     ) {
       return false;
     }

     // Admin-ZIP-Routen niemals komprimieren
     if (p.startsWith("/api/user/admin/archive")) return false;
     const type = String(res.getHeader?.("Content-Type") || "").toLowerCase();
     if (type.includes("application/zip") || type.includes("application/octet-stream")) return false;
     return compression.filter(req, res);
   }
 }));
app.use(cors({ origin: corsOrigin, credentials: true }));
app.use(express.json({ limit:"10mb" }));

// ============================================================
// Chatbot-API-Proxy: CRITICAL für Admin Panel Funktionalität
// ============================================================
// WARUM NOTWENDIG:
// 1. Browser Same-Origin Policy (CORS): Frontend kann nicht direkt Port 3100 ansprechen
//    -> Alle Requests müssen vom gleichen Origin kommen (Port 4040)
// 2. Netzwerk-Isolation: Port 3100 oft nicht erreichbar (Docker, Firewall, Reverse Proxy)
//    -> Nur Port 4040 muss exponiert werden
// 3. Deployment-Flexibilität: Chatbot-Server URL konfigurierbar via CHATBOT_BASE_URL
//
// BETROFFENE FEATURES (ohne Proxy nicht funktionsfähig):
// - LLM Model Manager: Modellkonfiguration, GPU-Monitoring, Model Testing
// - Situation Analysis Panel: KI-gestützte Lageanalyse
// - LLM Action History: Protokoll aller LLM-Aktionen
//
// Leitet alle /api/llm/* Anfragen an Chatbot Server weiter (Standard: http://127.0.0.1:3100)
// ============================================================
// Generische Proxy-Funktion für Chatbot-Server Anfragen
async function proxyChatbotRequest(req, res) {
  const CHATBOT_BASE_URL = process.env.CHATBOT_BASE_URL || "http://127.0.0.1:3100";
  const targetUrl = `${CHATBOT_BASE_URL}${req.originalUrl}`;
  const proxyLogPath = path.resolve(process.cwd(), "Proxy.log");

  async function logProxyDebug(lines) {
    if (process.env.DEBUG_PROXY !== "1") return;
    const timestamp = new Date().toISOString();
    const entries = Array.isArray(lines) ? lines : [lines];
    const payload = `${entries.map((line) => `[${timestamp}] ${line}`).join("\n")}\n`;

    try {
      await fs.appendFile(proxyLogPath, payload, "utf8");
    } catch (error) {
      console.error(`[Chatbot Proxy] Failed to write ${proxyLogPath}:`, error.message);
    }
  }

  try {
    // Nur sichere Headers weiterleiten (keine hop-by-hop Headers)
    const safeHeaders = {};
    const hopByHopHeaders = [
      "host", "connection", "keep-alive", "proxy-authenticate",
      "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade",
      "content-length" // Will be recalculated by fetch
    ];

    for (const [key, value] of Object.entries(req.headers)) {
      const lowerKey = key.toLowerCase();
      if (!hopByHopHeaders.includes(lowerKey) && lowerKey !== "content-type" && lowerKey !== "x-einfo-service-token") {
        safeHeaders[key] = value;
      }
    }

    const rawContentType = req.headers["content-type"];
    const contentType = Array.isArray(rawContentType)
      ? rawContentType[0]
      : String(rawContentType || "application/json").split(",")[0].trim();

    const fetchOptions = {
      method: req.method,
      headers: {
        ...safeHeaders,
        "Content-Type": contentType || "application/json"
      }
    };

    // Role-owned analysis results must not be retrieved via a forged query.
    if(req.path==="/api/situation/analysis"){
      const role=String(req.query.role??"").toUpperCase();
      const actor=actorOf(req),cfg=(await configRoles.get()).find(r=>String(r.id).toUpperCase()===role);
      if(!actor.roles.includes(role)||!["view","edit"].includes(roleApps(cfg||{}).aufgabenboard))
        return res.status(403).json({error:"FORBIDDEN"});
      if(process.env.EINFO_INTERNAL_SERVICE_TOKEN)fetchOptions.headers["X-EINFO-Service-Token"]=process.env.EINFO_INTERNAL_SERVICE_TOKEN;
    }
    // Forward body for POST/PUT/PATCH requests
    if (["POST", "PUT", "PATCH"].includes(req.method)) {
      // Always serialize body, even if empty (ensures Content-Length is set correctly)
      const bodyData = {...(req.body && Object.keys(req.body).length > 0 ? req.body : {})};
      // Never trust a client-supplied memory context or service token.
      delete bodyData.curatedMemory;
      delete bodyData.archiveContext;
      delete bodyData.operational;
      if(["/api/situation/question","/api/situation/question/stream"].includes(req.path)){
        try {
          const role=String(bodyData.role??"").toUpperCase(),actor=actorOf(req);
          const configuredRoles=await configRoles.get(),roleConfig=configuredRoles.find(r=>String(r.id).toUpperCase()===role);
          if(!actor.roles.includes(role)||!["view","edit"].includes(roleApps(roleConfig||{}).aufgabenboard))
            return res.status(403).json({error:"FORBIDDEN"});
          if(process.env.EINFO_INTERNAL_SERVICE_TOKEN){
            fetchOptions.headers["X-EINFO-Service-Token"]=process.env.EINFO_INTERNAL_SERVICE_TOKEN;
            // „Allgemein“ antwortet ohne Einsatzdaten. Bei einem Fehler nie auf einen älteren Stand ausweichen.
            if(bodyData.mode!=="allgemein"){
              try{bodyData.operational=await readAiOperationalData({domain:operationalDomain,role,question:bodyData.question,history:bodyData.history,loadRoles:async()=>configuredRoles});}
              catch(error){console.warn("[AI operational]",error.message);bodyData.operational={status:"unavailable"};}
            }
            const state=await operationalDomain.lifecycle.read();
            bodyData.curatedMemory=await readAiMemoryContext({state,actor,role,query:bodyData.question,includeGeo:true,loadRoles:async()=>configuredRoles});
            if(bodyData.conversationId&&bodyData.turnId){
              const scope=expectedScope(req);
              if(scope.id!==state.scenario_id||scope.generation!==state.generation)return res.status(409).json({error:"Arbeitsbereich gewechselt"});
              bodyData.archiveContext={scope,actorId:actor.id,actorLabel:actor.label,role,conversationId:bodyData.conversationId,turnId:bodyData.turnId};
            }
          }
        } catch(error) {if(error.status)return res.status(error.status).json({error:error.message});console.warn("[AI knowledge]",error.message);}
      }
      if(req.path==="/api/situation/suggestion/feedback"){
        if(!User_isUnlocked())return res.status(423).json({error:"MASTER_LOCKED"});
        const actor=actorOf(req),role=String(bodyData.userRole??"").toUpperCase();
        const roleConfig=(await configRoles.get()).find(r=>String(r.id).toUpperCase()===role);
        if(!actor.roles.includes(role)||!["view","edit"].includes(roleApps(roleConfig||{}).aufgabenboard))
          return res.status(403).json({error:"FORBIDDEN"});
        if(!process.env.EINFO_INTERNAL_SERVICE_TOKEN)return res.status(503).json({error:"KI-Dienst nicht verfügbar"});
        bodyData.userId=actor.id;bodyData.userRole=role;bodyData.targetRole=role;
        try {bodyData.scope=expectedScope(req);} catch(e){return res.status(e.status??400).json({error:e.message});}
        fetchOptions.headers["X-EINFO-Service-Token"]=process.env.EINFO_INTERNAL_SERVICE_TOKEN;
      }
      fetchOptions.body = JSON.stringify(bodyData);

      // Debug logging for troubleshooting body issues
      if (process.env.DEBUG_PROXY === "1") {
        await logProxyDebug([
          `[Chatbot Proxy] ${req.method} ${req.originalUrl}`,
          `[Chatbot Proxy] req.body type: ${typeof req.body}`,
          `[Chatbot Proxy] req.body keys: ${req.body ? Object.keys(req.body).join(", ") : "undefined"}`,
          `[Chatbot Proxy] Forwarding body: ${fetchOptions.body.substring(0, 200)}`
        ]);
      }
    }

    const response = await fetch(targetUrl, fetchOptions);

    // Check if response is SSE stream (Server-Sent Events)
    const responseContentType = response.headers.get("content-type") || "";

    // Debug logging for stream requests
    if (process.env.DEBUG_PROXY === "1" && responseContentType.includes("text/event-stream")) {
      await logProxyDebug([
        `[Chatbot Proxy][Stream] targetUrl: ${targetUrl}`,
        `[Chatbot Proxy][Stream] req.originalUrl: ${req.originalUrl}`,
        `[Chatbot Proxy][Stream] response.status: ${response.status}`,
        `[Chatbot Proxy][Stream] content-type: ${responseContentType}`,
        `[Chatbot Proxy][Stream] cookie set: ${!!req.headers.cookie}`,
        `[Chatbot Proxy][Stream] authorization set: ${!!req.headers.authorization}`
      ]);
    }

    if (responseContentType.includes("text/event-stream")) {
      const isSituationQuestion = req.path === "/api/situation/question/stream";

      // SSE streaming: pipe the response directly without parsing
      res.status(response.status);
      if (isSituationQuestion) {
        // Erweiterte Header für echtes Token-Streaming
        res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache, no-transform");
      } else {
        res.setHeader("Content-Type", "text/event-stream");
        res.setHeader("Cache-Control", "no-cache");
      }
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders();

      if (isSituationQuestion) {
        // Logging: einmalig beim Start
        const hasFlush = typeof res.flush === "function";
        console.log(`[SSE start] /api/situation/question/stream | upstream-ct: ${responseContentType} | flush: ${hasFlush}`);

        // Disable Nagle for real-time token display
        res.socket?.setNoDelay?.(true);

        // Initialer Keepalive-Kommentar, damit der Browser sofort rendert
        res.write(": ok\n\n");
        if (typeof res.flush === "function") res.flush();
      }

      // Pipe the stream from chatbot server to client (abort-safe)
      const reader = response.body.getReader();
      let aborted = false;
      req.on("close", () => { aborted = true; });

      try {
        while (!aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          res.write(Buffer.from(value));
          if (typeof res.flush === "function") {
            res.flush();
          } else if (isSituationQuestion) {
            // Best-effort Flush-Fallback wenn compression flush fehlt
            res.socket?.uncork?.();
          }
        }
      } catch (streamError) {
        console.error(`[Chatbot Proxy] SSE stream error:`, streamError?.message || streamError);
      } finally {
        try { reader.releaseLock?.(); } catch {}
        if (isSituationQuestion) {
          console.log(`[SSE end] /api/situation/question/stream | status: ${response.status}`);
        }
        res.end();
      }
      return;
    }

    // Normal JSON response handling
    const data = await response.json();

    // Debug logging for response
    if (process.env.DEBUG_PROXY === "1" && !data.ok) {
      await logProxyDebug(`[Chatbot Proxy] Response error: ${JSON.stringify(data)}`);
    }

    res.status(response.status).json(data);
  } catch (error) {
    // ECONNREFUSED / fetch failed = Chatbot-Server nicht gestartet (erwarteter Zustand)
    const errorMessage = String(error?.message || "");
    const isOffline =
      errorMessage.includes("ECONNREFUSED") ||
      errorMessage.includes("fetch failed") ||
      errorMessage.includes("connect ECONNREFUSED");

    // Polling/Status-Endpunkte: HTTP 200 mit chatbotOffline-Flag zurückgeben,
    // damit der Browser keinen roten Konsolen-Fehler loggt.
    // Mutation-Endpunkte (POST start/stop/step): weiterhin 503 — Fehler soll sichtbar sein.
    const SILENT_OFFLINE_PATHS = [
      "/api/sim/status",
      "/api/situation/status",
      "/api/situation/analysis",
    ];
    const isSilentPath =
      req.method === "GET" &&
      SILENT_OFFLINE_PATHS.some((p) => req.originalUrl.startsWith(p));

    if (isOffline && isSilentPath) {
      // Kein console.error — Chatbot offline ist kein Fehler, nur ein Zustand
      return res.status(200).json({ ok: false, chatbotOffline: true });
    }

    if (isOffline) {
      console.warn(`[Chatbot Proxy] Chatbot offline: ${req.method} ${req.originalUrl}`);
    } else {
      console.error(`[Chatbot Proxy] Error forwarding request to ${targetUrl}:`, error.message);
    }
    res.status(503).json({
      ok: false,
      error: "Chatbot-Server nicht erreichbar. Bitte sicherstellen, dass der Chatbot-Server läuft."
    });
  }
}

// Leichter Verfügbarkeits-Check für den Client (wird NICHT an den Chatbot weitergeleitet).
// Client ruft Chatbot-Endpunkte nur auf, wenn ready === true.
// Ergebnis 3 s gecacht, damit viele Clients nicht je einen Health-Check auslösen.
let chatbotAvailCache = { at: 0, ready: false };
app.get("/api/chatbot/available", async (_req, res) => {
  if (!isAiEnabled()) {
    res.set("Cache-Control", "no-store");
    return res.json({ ok: true, ready: false, aiEnabled: false });
  }
  const now = Date.now();
  if (now - chatbotAvailCache.at > 3000) {
    try {
      const st = await chatbotStatusWithHealth();
      chatbotAvailCache = { at: now, ready: !!st?.chatbot?.ready };
    } catch {
      chatbotAvailCache = { at: now, ready: false };
    }
  }
  res.set("Cache-Control", "no-store");
  res.json({ ok: true, ready: chatbotAvailCache.ready, aiEnabled: true });
});

const backupPressure = monitorBackupPressure(DATA_DIR);
app.use(backupPressure.middleware);
app.get("/api/internal/backup-status",handleCoreBackupStatus);


// A running exercise can be stopped without opening other endpoints or
// touching Config sessions. This branch is never used for restore.
let exerciseRuntime=null;
// KI benchmark: stop fetcher, chatbot and worker before a run and start exactly
// the stopped ones again afterwards. A one-time import is waited for, never
// interrupted. While a maintenance lock remains (recovery), nothing is started.
const benchmarkServices=Object.freeze({
  async stop(){
    const busy=p=>!!(p?.running||p?.starting||p?.stopping);
    const before=operationalProcesses();
    if(before.fetcher?.onceRunning)throw Object.assign(new Error("Einmaliger Import läuft – Ende abwarten und erneut starten"),{status:409,failureCode:"OTHER_OPERATION"});
    const snapshot={fetcher:busy(before.fetcher),chatbot:busy(before.chatbot),worker:busy(before.worker)};
    if(snapshot.fetcher)await ffStop();
    if(snapshot.chatbot||snapshot.worker)await stopAll();
    for(let waited=0;;waited+=250){
      const p=operationalProcesses();
      if(!busy(p.fetcher)&&!p.fetcher?.onceRunning&&!busy(p.chatbot)&&!busy(p.worker)&&!busy(p.children))break;
      if(waited>=30000){
        await benchmarkServices.restore(snapshot).catch(()=>{});
        throw Object.assign(new Error("Fetcher, Chatbot oder Worker konnten nicht gestoppt werden"),{status:409,failureCode:"OPEN_REQUESTS"});
      }
      await new Promise(resolve=>setTimeout(resolve,250));
    }
    if(snapshot.fetcher||snapshot.chatbot||snapshot.worker)
      console.log("[ki-benchmark] Für den Lauf gestoppt:",Object.keys(snapshot).filter(k=>snapshot[k]).join(", "));
    return snapshot;
  },
  async restore(snapshot){
    if(!snapshot?.fetcher&&!snapshot?.chatbot&&!snapshot?.worker)return;
    if(restoreGate.active){
      console.warn("[ki-benchmark] Wartungssperre besteht weiter; Dienste werden nicht gestartet.");
      return;
    }
    const failed=[];
    if(snapshot.chatbot)try{await chatbotServerStart();}catch{failed.push("Chatbot");}
    if(snapshot.worker)try{await workerStart();}catch{failed.push("Worker");}
    if(snapshot.chatbot||snapshot.worker)await syncAiAnalysisLoop().catch(()=>{});
    if(snapshot.fetcher)try{await startConfiguredFetcher();}catch{failed.push("Fetcher");}
    if(failed.length)throw new Error(failed.join(", ")+" nicht gestartet");
    console.log("[ki-benchmark] Dienste nach dem Lauf wieder gestartet.");
  }
});
const readOnlyExerciseSession=User_authMiddleware({readOnlySession:true});
app.use((req,res,next)=>{
  if(!exerciseRuntime?.maintenanceControl(req.method,req.path))return next();
  return readOnlyExerciseSession(req,res,()=>User_requireAdmin(req,res,()=>exerciseRuntime.dispatchControl(req,res)));
});

// Für den Anmeldeschirm: ohne Anmeldung und ohne Datenbankzugriff, auch während der Sperre erreichbar.
const currentMaintenance=()=>maintenanceStatus({active:restoreGate.active,benchmark:exerciseRuntime?.exclusive()===true});
app.get("/api/maintenance",(_req,res)=>{res.set("Cache-Control","no-store");res.json(currentMaintenance());});

// Wartungssperre für die Rücksicherung: schreibende API-Aufrufe zählen und während der Rücksicherung mit 503 abweisen.
// Auch Auth-Aufrufe können Sitzungen verändern und müssen vor dem Freeze ablaufen.
// Nur explizite Diagnosen, Restore-Steuerung und vorhandene Statusstreams bleiben ausgenommen.
app.use((req, res, next) => {
  const p = req.path;
  // Read-only admin diagnostics must also be available after an uncertain restore.
  if (req.method === "GET" && p === "/api/user/admin/logs/download") return next();
  if (restoreGate.active && p.startsWith("/api/admin/backup") &&
      !(req.method === "GET" && ["/api/admin/backup", "/api/admin/backup/", "/api/admin/backup/database/restore-target","/api/admin/backup/database/packages"].includes(p)))
    return res.status(503).json({ok:false,error:"Wartungsmodus: Rücksicherung läuft oder Wiederaufnahme erforderlich."});
  if (!p.startsWith("/api/") || p.startsWith("/api/admin/backup")) return next();
  if (isRestoreReadOnlyStream(req.method,p)) return next(); // only verified read-only status streams
  // Auch GET kann Cache-Migrationen, Metadaten oder Druckdateien schreiben.
  const readOnly = req.method === "OPTIONS";
  if (readOnly) return next();
  const finish = restoreGate.begin();
  if (!finish) {
    return res.status(503).json({ ok: false, error: currentMaintenance().message });
  }
  trackRestoreResponse(res,finish);
  next();
});

app.use((_req,res,next)=>openRequestDataCache(close=>{res.once("finish",close);res.once("close",close);next();}));
app.use(User_authMiddleware({secureCookies:SECURE_COOKIES,maintenance:()=>restoreGate.active,diagnosticPath:req=>isRestoreDiagnostic(req.method,req.path),diagnostics:maintenanceDiagnostics}));

// Optional benchmark administration. Core never imports the addon on a
// normal installation. A missing addon must not prevent ESAS from starting.
if(process.env.EINFO_KI_BENCHMARK==="1"){
  try{
    const [{createBenchmarkAdminRoutes,benchmarkDiscovery},{createBenchmarkRepository}]=await Promise.all([
      import("../modules/ki-benchmark/adminRoutes.mjs"),import("../modules/ki-benchmark/repository.mjs")
    ]);
    const repository=createBenchmarkRepository({coreTransaction,configTransaction});
    // A missing execution component must not disable catalog and export.
    try{
      const [{createExerciseRuntime},{createQueueRestart}]=await Promise.all([
        import("../modules/ki-benchmark/exerciseRuntime.mjs"),import("../modules/ki-benchmark/queueRestart.mjs")]);
      const templates=createConfigModuleStore("promptTemplates");
      exerciseRuntime=createExerciseRuntime({repository,gate:restoreGate,markers:exclusiveMaintenanceRepository,
        hasAdmin:user=>User_hasRole(user,"Admin"),readSession:User_readSession,readUser:User_getById,isUnlocked:User_isUnlocked,
        restart:createQueueRestart({file:path.join(DATA_DIR,"conf","ki-benchmark-fortsetzung.json")}),
        readWorkspace:()=>operationalDomain.lifecycle.read(),processes:operationalProcesses,
        scanStats:()=>scanAi.stats(),backupIdle:()=>backupService.idleForMaintenance(),
        // EINFO_EXTERNAL_WRITERS=0 (server setting) or the confirmation in the
        // start dialog; "1" (external writers declared) always blocks. Foreign
        // database sessions are checked in every case.
        externalWritersStopped:async({confirmed}={})=>{
          const declared=process.env.EINFO_EXTERNAL_WRITERS;
          if(!(declared==="0"||confirmed===true&&declared!=="1"))return false;
          // Sessions of the chatbot and worker stopped for this run may need a
          // moment to disappear from PostgreSQL. A lasting session still blocks.
          for(let attempt=0;attempt<20;attempt++){
            if(await databaseRegistry.noForeignSessions())return true;
            await new Promise(resolve=>setTimeout(resolve,250));
          }
          return false;
        },
        services:benchmarkServices,
        logFailure:entry=>technicalLog("server","benchmark-run-failed",entry),
        loadConfiguration:()=>llmTaskStore.get(),loadTemplates:()=>templates.get(),
        loadSummaryOverrides:async()=>(await aiAnalysisConfigStore.get()).llmSummarization,
        readBehavior:async()=>({rows:[{settings:await chatbotBehavior.get()}]}),
        localBaseUrl:(process.env.LLM_BASE_URL||"http://127.0.0.1:11434").replace(/\/+$/,"")
      });
    }catch(error){console.warn("[ki-benchmark] Übungsdienst nicht verfügbar:",error?.code||error?.name);}
    app.get("/api/user/admin/worker/config",User_requireAdmin,benchmarkDiscovery(repository));
    app.use("/api/admin/ki-benchmark",User_requireAdmin,createBenchmarkAdminRoutes({
      router:express.Router(),repository,runtime:exerciseRuntime,
      hasAdmin:user=>User_hasRole(user,"Admin"),isUnlocked:User_isUnlocked,
      // Meldezettel import: production sheet preparation (scanService is created below).
      uploadParser:express.raw({type:()=>true,limit:"200mb"}),prepareSheet:buffer=>scanService.prepareSheet(buffer)
    }));
  }catch(error){
    console.warn("[ki-benchmark] Optionales Administrationsmodul nicht verfügbar:",error?.code||error?.name);
  }
}

// Proxy erst NACH Sitzung und Restore-Gate. Lesender Status bleibt für alle
// angemeldeten Rollen verfügbar; Modell-/Simulationsänderungen nur Admin.
const requireChatbotWriteAdmin = (req, res, next) =>
  ["GET", "HEAD", "OPTIONS"].includes(req.method) ? next() : User_requireAdmin(req, res, next);
import {createConfigCatalogRoutes} from "./routes/configCatalogRoutes.mjs";
import {createConfigCatalogAdmin} from "./services/configCatalogAdmin.mjs";
const adminCatalogService=createConfigCatalogAdmin();
// Config owns template definitions; Core owns the scoped operational copies.
  // A Config commit followed by a Core commit failure is repaired before
  // accepting another dependent request, without deleting historical units.
let coreTemplateEpoch=1,coreTemplateSynced=0,coreTemplateSync=null;
const markCoreTemplatesDirty=()=>{coreTemplateEpoch++;};
onConfigTableChanged(table=>{if(table==="unit_templates")markCoreTemplatesDirty();});
async function reconcileCoreTemplates(){
  if(coreTemplateSynced===coreTemplateEpoch)return;
  if(coreTemplateSync)return coreTemplateSync;
  coreTemplateSync=(async()=>{
    while(coreTemplateSynced!==coreTemplateEpoch){
      const epoch=coreTemplateEpoch,state=await operationalDomain.lifecycle.read();
      if(!state.scenario_id)return;
      await operationalDomain.atomic({scope:scopeOf(state),board:true},async tx=>{
        await tx.units.registerTemplates({templates:await configCatalogs.unitTemplates(),prune:true,actor:{id:"system:templates",label:"System"}});
      });
      coreTemplateSynced=epoch;
    }
  })();
  try{await coreTemplateSync;}finally{coreTemplateSync=null;}
}
async function updateCoreUnitTemplates(input,actor,req){
  const scope=expectedScope(req),state=await operationalDomain.lifecycle.read();
  if(scope.id!==state.scenario_id||scope.generation!==state.generation)
    throw Object.assign(Error("Arbeitsbereich oder Startgeneration veraltet"),{status:409});
  const update=check=>adminCatalogService.update("unitTemplates",input,actor,{beforeUpdate:check});
  let configCommitted=false;
  try{
    // Auch nach Stabsende: Einheiten gehören zum Einsatzboard, das weiterläuft (Vorgabe 06.12.2026).
    const result=await operationalDomain.atomic({scope,board:true},async tx=>{
      const saved=await update(async(_key,_current,next)=>{
        await tx.units.registerTemplates({templates:next,prune:true,actor:{id:String(actor),label:req.user?.displayName||req.user?.username||String(actor)}});
      });
      configCommitted=true;
      return saved;
    });
    try{await onCoreCommitted({result,kind:"unit-templates"});}catch(e){console.warn("[core unit template notification]",e.message);}
    return {...result,operationalScope:scope};
  }finally{
    if(configCommitted)markCoreTemplatesDirty();
  }
}
app.use("/api/admin/catalogs",User_requireAuth,createConfigCatalogRoutes({
  requireAdmin:User_requireAdmin,service:{
    get:async key=>{
      const result=await adminCatalogService.get(key);
      return key==="unitTemplates"?{...result,operationalScope:scopeOf(await operationalDomain.lifecycle.read())}:result;
    },
    update:(key,input,actor,req)=>key!=="unitTemplates"?adminCatalogService.update(key,input,actor):updateCoreUnitTemplates(input,actor,req),
  },
}));
import {createChecklistRoutes} from "./routes/checklistRoutes.mjs";
import {checklistRepository} from "./services/checklistRepository.mjs";
import {createOperationalChecklistCommands} from "./services/operationalChecklistCommands.mjs";
app.use("/api/admin/checklists",User_requireAuth,createChecklistRoutes({requireAdmin:User_requireAdmin}));
import {createScenarioTemplateRoutes} from "./routes/scenarioTemplateRoutes.mjs";
import {createScenarioTemplateStore} from "./services/scenarioTemplateStore.mjs";
const exerciseTemplates=createScenarioTemplateStore();
app.use("/api/admin/scenario-templates",User_requireAuth,createScenarioTemplateRoutes({requireAdmin:User_requireAdmin,store:exerciseTemplates}));
import {createAiSettingsTransferRoutes} from "./routes/aiSettingsTransferRoutes.mjs";
// Alle Einstellungen des Bereichs „KI & Chatbot“ als eine Datei exportieren und importieren.
app.use("/api/admin/ai-settings",User_requireAuth,createAiSettingsTransferRoutes({
  requireAdmin:User_requireAdmin,isUnlocked:User_isUnlocked,
  onImported:({modules})=>modules.includes("aiAnalysis")?syncAiAnalysisLoop().catch(()=>{}):undefined,
}));
import {createLoginStatsRoutes} from "./routes/loginStatsRoutes.mjs";
// Anmeldezahlen: Balkendiagramm am Anmeldeschirm im Demomodus, Rücksetzen durch den Admin.
app.use("/api",createLoginStatsRoutes({
  identity:identityStore,requireAdmin:User_requireAdmin,
  readDemoMode:()=>operationalDomain.snapshot(async state=>demoModeActive(state)),
}));
import {createDemoVideoRoutes} from "./routes/demoVideoRoutes.mjs";
// Schulungsvideos für die Videoauswahl beim Start im Demomodus (nur angemeldet).
app.use("/api",createDemoVideoRoutes({
  requireAuth:User_requireAuth,
  videoDir:process.env.EINFO_VIDEO_DIR||path.join(__dirname,"..","docs","video-hilfe","videos"),
  // Gruppen, Überschriften und Kartentitel des Auswahlfensters (Feld "gruppe" je Video).
  catalogPath:process.env.EINFO_VIDEO_CATALOG||path.join(__dirname,"..","docs","video-hilfe","katalog.json"),
}));
import {applyGlobalModelOverride, applyTaskUpdates, applyLlmServers, applyEmbeddingModel, selectTaskConfig, normalizeTaskConfig, getDefaultRagForTask} from "./utils/llmTaskConfig.mjs";
import {embeddingSettings} from "./utils/knowledgeIndex.mjs";
import {chatbotBehavior} from "./services/configChatbotBehavior.mjs";
app.get("/api/admin/chatbot-behavior",User_requireAuth,User_requireAdmin,async(_req,res)=>{
  try{res.json({ok:true,config:await chatbotBehavior.get()});}
  catch(err){res.status(err.status||503).json({ok:false,error:err.message});}
});
app.put("/api/admin/chatbot-behavior",User_requireAuth,User_requireAdmin,async(req,res)=>{
  try{res.json({ok:true,config:await chatbotBehavior.update(req.body,req.user?.id)});}
  catch(err){res.status(err.status||503).json({ok:false,error:err.message});}
});
const llmTaskStore=createConfigModuleStore("llmTasks");
import {workplaces} from "./services/configWorkplaces.mjs";
app.get("/api/workplaces",User_requireAuth,async(req,res)=>{
  try{res.set("Cache-Control","no-store").json({ok:true,...await workplaces.snapshot(req.user)});}
  catch(err){res.status(err.status||503).json({ok:false,error:"Arbeitsansichten nicht verfügbar"});}
});
app.put("/api/workplaces/:id/layout",User_requireAuth,async(req,res)=>{
  try{await workplaces.saveLayout(req.user,req.params.id,req.body?.layout);res.json({ok:true});}
  catch(err){res.status(err.status||503).json({ok:false,error:err.status===400?err.message:"Layout konnte nicht gespeichert werden"});}
});
app.get("/api/admin/workplaces",User_requireAuth,User_requireAdmin,async(_req,res)=>{
  try{res.json({ok:true,...await workplaces.admin()});}
  catch(err){res.status(err.status||503).json({ok:false,error:"Arbeitsansichten nicht verfügbar"});}
});
app.put("/api/admin/workplaces",User_requireAuth,User_requireAdmin,async(req,res)=>{
  if(!User_isUnlocked())return res.status(423).json({error:"MASTER_LOCKED"});
  try{const result=await workplaces.save(req.body,req.user?.id);
    res.json({ok:true,...result});
    emitPrivateSocketEvents([["workplaces:changed",{}]],()=>true);
  }
  catch(err){res.status(err.status||503).json({ok:false,error:err.status===400?err.message:"Arbeitsansichten nicht verfügbar"});}
});
app.get("/api/admin/operational-policy",User_requireAuth,User_requireAdmin,async(_req,res)=>{
  try{res.json({ok:true,config:await operationalPolicy.get()});}
  catch(err){res.status(err.status||503).json({ok:false,error:err.message});}
});
app.put("/api/admin/operational-policy",User_requireAuth,User_requireAdmin,async(req,res)=>{
  try{res.json({ok:true,config:await operationalPolicy.update(req.body,req.user?.id)});}
  catch(err){res.status(err.status||503).json({ok:false,error:err.message});}
});
app.get("/api/admin/llm-tasks",User_requireAuth,User_requireAdmin,async(_req,res)=>{
  try{
    const config=normalizeTaskConfig(await llmTaskStore.get());
    const tasks=Object.fromEntries(Object.keys(config.tasks).map(key=>[key,{rag:getDefaultRagForTask(key)}]));
    res.json({ok:true,...config,defaults:{tasks,embeddingModel:embeddingSettings(null).model}});
  }catch(err){res.status(err.status||503).json({ok:false,error:err.message});}
});
app.post("/api/llm/global-model",User_requireAuth,User_requireAdmin,async(req,res)=>{
  try {
    const config=await llmTaskStore.update(current=>applyGlobalModelOverride(current,req.body?.model??null),req.user?.id);
    res.json({ok:true,globalModelOverride:config.globalModelOverride});
  } catch(err){res.status(err.status||503).json({ok:false,error:err.message});}
});
app.post("/api/llm/task-config",User_requireAuth,User_requireAdmin,async(req,res)=>{
  try {
    const {taskType,updates}=req.body||{};
    const config=await llmTaskStore.update(current=>applyTaskUpdates(current,taskType,updates),req.user?.id);
    res.json({ok:true,taskConfig:selectTaskConfig(config,taskType)});
  } catch(err){res.status(err.status||503).json({ok:false,error:err.message});}
});
// Ollama-Server: Liste + Zuordnung je Aufgabe/Embeddings in einem atomaren Schritt (Adminpanel → KI-Modell-Verwaltung)
app.post("/api/llm/servers",User_requireAuth,User_requireAdmin,async(req,res)=>{
  try {
    const config=await llmTaskStore.update(current=>applyLlmServers(current,req.body),req.user?.id);
    res.json({ok:true,servers:config.servers,embedding:config.embedding,
      taskServers:Object.fromEntries(Object.entries(config.tasks).map(([key,task])=>[key,task.server]))});
  } catch(err){res.status(err.status||503).json({ok:false,error:err.message});}
});
// Embedding-Modell der Wissensbasis (Adminpanel → Knowledge-Basis). Wirksam mit dem nächsten Ingest.
app.post("/api/llm/embedding-model",User_requireAuth,User_requireAdmin,async(req,res)=>{
  try {
    const config=await llmTaskStore.update(current=>applyEmbeddingModel(current,req.body),req.user?.id);
    res.json({ok:true,embedding:config.embedding});
  } catch(err){res.status(err.status||503).json({ok:false,error:err.message});}
});
import {createPromptTemplateRoutes} from "./routes/promptTemplateRoutes.mjs";
app.use("/api/llm/prompt-templates",User_requireAuth,createPromptTemplateRoutes({requireAdmin:User_requireAdmin}));
// Modellliste unabhängig vom Chatbot-Prozess (auch bei reiner Handschrifterkennung).
const adminModelRequests = new Map();
app.get("/api/admin/llm-models", User_requireAuth, User_requireAdmin, async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const cfg = normalizeTaskConfig(await llmTaskStore.get());
    const id = typeof req.query.server === "string" ? req.query.server : "local";
    const remote = cfg.servers.find(srv => srv.id === id);
    if (id !== "local" && !remote) return res.status(404).json({ok:false,error:"Unbekannter Ollama-Server"});
    const baseUrl = (remote?.baseUrl || process.env.LLM_BASE_URL || "http://127.0.0.1:11434").replace(/\/+$/, "");
    let pending = adminModelRequests.get(baseUrl);
    if (!pending) {
      pending = (async () => {
        const startedAt = Date.now();
        const response = await fetch(`${baseUrl}/api/tags`, {signal:AbortSignal.timeout(10000),redirect:"error"});
        if (!response.ok) throw Error(`Ollama HTTP ${response.status}`);
        const data = await response.json();
        if (!Array.isArray(data.models)) throw Error("Ungültige Modellliste");
        return {models:data.models,durationMs:Date.now()-startedAt};
      })();
      adminModelRequests.set(baseUrl,pending);
      const clear = () => { if (adminModelRequests.get(baseUrl) === pending) adminModelRequests.delete(baseUrl); };
      pending.then(clear, () => { setTimeout(clear, 5000).unref?.(); });
    }
    res.json({ok:true,server:id,...await pending});
  } catch (err) {
    res.status(503).json({ok:false,error:err?.message || "Ollama nicht erreichbar"});
  }
});
app.use("/api/llm", User_requireAuth, requireChatbotWriteAdmin, proxyChatbotRequest);
app.use("/api/sim", User_requireAuth, requireChatbotWriteAdmin, proxyChatbotRequest);
app.get("/api/situation/status", User_requireAuth, proxyChatbotRequest);
app.post("/api/situation/analysis-loop/sync", User_requireAdmin, proxyChatbotRequest);
app.get("/api/situation/analysis/status/stream", User_requireAuth, proxyChatbotRequest);
app.get("/api/situation/analysis", User_requireAuth, proxyChatbotRequest);
app.post("/api/situation/question", User_requireAuth, proxyChatbotRequest);
app.post("/api/situation/suggestion/feedback", User_requireAuth, proxyChatbotRequest);
app.post("/api/situation/question/feedback", User_requireAuth, proxyChatbotRequest);
app.post("/api/situation/question/stream", User_requireAuth, proxyChatbotRequest);
app.post("/api/situation/question/detect-mode", User_requireAuth, proxyChatbotRequest);
app.get("/api/events", User_requireAuth, proxyChatbotRequest);

// E-Mail-Postfächer je Stabsstelle (IMAP/SMTP je Postfach, im Adminpanel). Automatische Protokolleinträge für
// Antworten laufen über die normale Protokoll-API mit einem internen Benutzer (nur 127.0.0.1 + Schlüssel im Speicher).
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { createMailboxService } from "./services/mailboxService.js";
import { createMailboxRoutes, createAdminMailboxRoutes, canAccessMailbox } from "./routes/mailboxRoutes.js";
const mailboxService = createMailboxService({
  domain:operationalDomain,
  runBackground: fn=>restoreGate.run(fn,"mailbox"),
  sendMail,
  parseMail: (source) => simpleParser(source, { skipImageLinks: true, skipTextToHtml: true }),
  imapFactory: (options) => new ImapFlow(options),
  protocolBaseUrl: `http://127.0.0.1:${PORT}`,
  emit: (event, data) => emitPrivateSocket(event, data, user => data?.role
    ? canAccessMailbox(user, data.role)
    : mailboxService.mailboxIds().some(role => canAccessMailbox(user, role))),
});
// Mailbox credentials/configuration are long-running service state. A Config
// notification invalidates them immediately, including writes in another process.
let mailboxReloadScheduled=false;
onConfigTableChanged(table=>{
  if(table!=="mailbox_policy"&&table!=="mailboxes")return;
  mailboxService.invalidateConfig();
  if(mailboxReloadScheduled)return;
  mailboxReloadScheduled=true;
  setImmediate(()=>{
    mailboxReloadScheduled=false;
    restoreGate.run(()=>mailboxService.reload(),"mailbox").catch(()=>{});
  });
});


// Interne Anmeldung MUSS vor der Protokoll-Route stehen: der automatische Protokolleintrag für Antworten
// ruft POST /api/protocol ohne Sitzung auf (Codex-Review #830). Die Sitzungsprüfung der Protokoll-Route
// überschreibt einen hier gesetzten Benutzer nicht.
app.use((req, _res, next) => {
  // Vom Postfach-Dienst signierter Aufruf? (erlaubt "directCommunication" im Protokoll – nie vom Browser)
  req.einfoMailAttested = mailboxService.isAttested(req);
  if (!req.user) {
    const internal = mailboxService.internalUser(req);
    if (internal) req.user = internal;
  }
  next();
});

app.use((req,res,next)=>{
  if(!["GET","HEAD","OPTIONS"].includes(req.method)&&/^\/api\/(protocol|cards|aufgaben|tasks|board)(?:\/|$)/i.test(req.path))
    res.once("finish",()=>{if(res.statusCode<400)triggerEtbSync();});
  next();
});
async function onCoreCommitted({result,kind,req,actor,scope}){
  markActivity("core:commit");
  const url=req?.originalUrl?.split("?")[0]??"";
  if(!isLockOnly(url))triggerEtbSync();
  if(["/api/protocol/stab/hochfahren","/api/admin/demo-mode"].includes(url))triggerRegionalEtb();
  emitPrivateSocketEvents(coreChangeEvents({url,nr:result?.nr??null}),()=>true);
  if(url==="/api/admin/demo-mode"&&result?.changed){
    await recordDemoTechnicalAudit(withConfigDbClient,{actor,enabled:result.demoMode,scope,correlationId:crypto.randomUUID()});
  }
  if((kind==="board.create"||url==="/api/cards"&&req.method==="POST")&&result?.card?.cardKind==="incident"){
    if(kind!=="board.create")await ensureTypeKnown(result.card.typ,actor?.id);
    try{
      await operationalDomain.atomic({scope,board:true},async tx=>{
        await tx.incidents.get({id:result.card.id});
        const board=projectOperationalBoard(await tx.incidents.list());
        await handleWeatherIncidentAndSvgForNewCard(result.card,{source:"ui"},{board});
      });
    }catch(e){console.warn("[core weather hook]",e.message);}
  }
  if(kind==="incidents"){
    importLastLoadedAt=Date.now();importLastFile=AUTO_DEFAULT_FILENAME;
    if(result.weatherCards?.length)try{
      await operationalDomain.atomic({scope,board:true},async tx=>{
        const board=projectOperationalBoard(await tx.incidents.list());
        for(const card of result.weatherCards)await handleWeatherIncidentAndSvgForNewCard(card,{source:"fetcher"},{board});
      });
    }catch(e){console.warn("[core weather hook]",e.message);}
  }
}
{
  app.use(async(req,res,next)=>{
    // A read-only status check must not depend on vehicle template synchronization.
    if(req.method==="GET"&&req.path==="/api/operational/status")return next();
    if(!/^\/api\/(board|vehicles|groups|gps|cards|reset|aufgaben|protocol|operational|internal|import|ff)(?:\/|$)/.test(req.path))return next();
    try{await reconcileCoreTemplates();next();}
    catch(e){res.status(e.status||503).json({ok:false,error:"Fahrzeugstammdaten noch nicht synchronisiert: "+e.message});}
  });
  attachPrintRoutes(app,"/api/protocol",{domain:operationalDomain});
  attachIncidentPrintRoutes(app,"/api/incidents",{domain:operationalDomain});
  const checklist=createOperationalChecklistCommands({domain:operationalDomain,repository:checklistRepository,getDefaultDueMinutes:getDefaultDueOffsetMinutes});
  const {router}=createOperationalCoreRoutes({
    domain:operationalDomain,permissions:{
      requireAuth:User_requireAuth,requireAdmin:User_requireAdmin,
      requireBoardEdit:(req,res,next)=>requireBoardEdit(req,res,next),
      requireFreeUnitsEdit:(req,res,next)=>requireFreeUnitsEdit(req,res,next),
      requireTileContactEdit:(req,res,next)=>requireTileContactEdit(req,res,next),
      requireJournalPermission:requireJournalPermission(DATA_DIR),
      targetRoleOrSend,requireAufgabenEdit,userRoleFromReq,isPrimaryOnline:User_isAnyRoleOnline,
      canEditProtocol:userHasProtocolEditPermission,canEditTaskBoard:userHasAufgabenboardEditPermission,
      canManageStab:async req=>(await stabRoleCheck(req)).ok,
    },getDefaultDueMinutes:getDefaultDueOffsetMinutes,loadTemplates:()=>configCatalogs.unitTemplates(),loadDisasterCategories:()=>configCatalogs.disasterCategories(),
    checklist,
    loadEtbPolicy:()=>etbAutomation.rules(),defaultStab:"BFKDO",getOnlineRoles:User_onlineRoleIds,getSimulationRoles:User_simulationRoleIds,
    loadExerciseTemplate:async id=>(await exerciseTemplates.get(id))?.template,loadGroupLocations:()=>configCatalogs.groupLocations(),controlSimulationWorker:aktiv=>aktiv?workerStart():workerStop(),getEditScan:id=>scanService.entryForEdit(id),onCommitted:onCoreCommitted
  });
  app.put("/api/admin/demo-mode",User_requireAuth,User_requireAdmin,(_req,res,next)=>{
    if(!User_isUnlocked())return res.status(423).json({error:"MASTER_LOCKED"});
    next();
  });
  app.use("/api",createAiActionRoutes({domain:operationalDomain,requireAuth:User_requireAuth,requireAdmin:User_requireAdmin,onCommitted:onCoreCommitted,getDefaultDueMinutes:getDefaultDueOffsetMinutes,checklist}));
  app.use("/api",router);
  // Do not let an unmatched command reach a legacy board/task/protocol
  // handler. Protocol print routes above have their own SQL implementation.
  app.use((req,res,next)=>{
    if(/^\/api\/protocol\/auto-print-(config|printers|test)$/.test(req.path))return next();
    if(/^\/api\/(board|vehicles|groups|gps|cards|reset|aufgaben|protocol)(?:\/|$)/.test(req.path))
      return res.status(404).json({ok:false,error:"Core-Route nicht verfügbar"});
    next();
  });
}
const etbAutomation=createEtbService({withConfigClient:withConfigDbClient,withTransaction:coreTransaction});
const regionalEtb=createRegionalEtbService({
  dataDir:DATA_DIR,readState:operationalDomain.lifecycle.read,
  readBoard:scope=>operationalDomain.snapshot((state,read)=>{
    if(!operationalEtbAllowed(state)||state.scenario_id!==scope.id||state.generation!==scope.generation)
      throw Object.assign(Error("Arbeitsbereich gewechselt"),{status:409});
    return read.board();
  },{readOnly:true}),
  readWeather:readWeatherEtbObservations,readPegel:readPegelEtbObservations,readRules:regionalEtbRules.get,
  publish:operationalDomain.etb.publishRegional,
  readConfiguredArea:async()=>(await getWeatherConfig()).area.bbox,readUpstream:readUpstreamPegelKeys,
});
app.use("/api/protokolle", journalDownloadsRouter({ dataDir: DATA_DIR, etb:etbAutomation, regionalEtb, getFiles:()=>filesService, domain:operationalDomain }));
app.use("/api/admin/etb-rules",etbRulesRouter(etbAutomation,regionalEtbRules,async()=>{
  const [defaults,weather,stations,state]=await Promise.allSettled([
    regionalEtbRules.defaults(),getWeatherConfig(),readPegelEtbRuleOptions(),operationalDomain.lifecycle.read()
  ]);
  const cfg=weather.status==="fulfilled"?weather.value:null;
  const gauges=stations.status==="fulfilled"?stations.value:null;
  const area=state.status==="fulfilled"?pegelScopeArea(state.value,cfg?.area.bbox):{bbox:null,source:null};
  const pegScope=gauges?await classifyPegelScope(gauges,area,readUpstreamPegelKeys):null;
  return {defaults:defaults.status==="fulfilled"?defaults.value:null,
    weather:cfg?weatherEtbRuleOptions(cfg):null,stations:gauges,pegelScope:pegScope};
}));
// Source journals act as a durable event stream. Coalesce notifications and
// retry after restart / DB outage without ever bypassing the restore gate.
let etbSyncRunning=false,etbSyncTimer=null;
function triggerEtbSync(){
  if(etbSyncRunning||etbSyncTimer)return;
  etbSyncTimer=setTimeout(async()=>{
    etbSyncTimer=null;etbSyncRunning=true;
    try{await restoreGate.run(()=>etbAutomation.sync(),"etb automation");}
    catch(error){console.warn("[etb automation]",error.message);}
    finally{etbSyncRunning=false;}
  },500);
  etbSyncTimer.unref();
}
setInterval(triggerEtbSync,15000).unref();
triggerEtbSync();
let regionalEtbRunning=false;
function triggerRegionalEtb(){
  if(regionalEtbRunning)return;
  regionalEtbRunning=true;
  void restoreGate.run(()=>regionalEtb.sync(),"regional ETB")
    .catch(error=>{if(error.status!==409)console.warn("[regional ETB]",error.message);})
    .finally(()=>{regionalEtbRunning=false;});
}
setInterval(triggerRegionalEtb,30000).unref();

app.use("/api/user", userRolesRouter({ onChanged:()=>emitPrivateSocketEvents([["roles:changed",{}]],()=>true) }));

app.use("/api/user", User_createRouter({
  dataDir: DATA_DIR,
  secureCookies: SECURE_COOKIES
}));

const INTERNAL_AUTO_PRINT_HEADER = "x-internal-auto-print";
const INTERNAL_AUTO_PRINT_TOKEN = crypto.randomBytes(32).toString("hex");
const FELDKIRCHEN_MAP_PATH = "/api/internal/feldkirchen-map";
const MAP_SERVICE_TOKEN = process.env.EINFO_MAP_SERVICE_TOKEN || crypto.randomBytes(32).toString("hex");

function isLoopbackAddress(address) {
  if (!address) return false;
  if (address === "127.0.0.1" || address === "::1") return true;
  if (address.startsWith("::ffff:")) {
    const stripped = address.slice("::ffff:".length);
    return stripped === "127.0.0.1";
  }
  return false;
}

function isInternalAutoPrintRequest(req) {
  const raw = req?.headers?.[INTERNAL_AUTO_PRINT_HEADER];
  if (!raw) return false;
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string" || value.length !== INTERNAL_AUTO_PRINT_TOKEN.length) return false;
  const actual = Buffer.from(value);
  const expected = Buffer.from(INTERNAL_AUTO_PRINT_TOKEN);
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return false;
  const remote = req?.socket?.remoteAddress;
  return isLoopbackAddress(remote);
}

// ===================================================================
// =                         LOG: DOWNLOAD                           =
// ===================================================================
app.get("/api/log.csv", User_requireAuth, requireJournalPermission(DATA_DIR), async (_req, res) => {
  const snapshot = (await downloadJournal(DATA_DIR,"lage",null,etbAutomation,operationalDomain)).body;
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="log.csv"');
  return res.send(snapshot);
});

// Öffentliche Status-Route (ohne Login ok)
app.get("/api/activity/status", async (_req,res)=>{
  const now = Date.now();
  const idleMin = (now - lastActivityMs) / 60000;
  const fetcher = ffStatus();
  const lastIso = importLastLoadedAt ? new Date(importLastLoadedAt).toISOString() : null;
  let autoCfg,policy;
  try {const config=await getConfigModules(["autoImport","operationalPolicy"]);autoCfg=normalizeAutoCfg(config.autoImport);policy=validateOperationalPolicy(config.operationalPolicy);}catch(e){return res.status(503).json({ok:false,error:e.message});}
  res.json({
    lastActivityIso: new Date(lastActivityMs).toISOString(),
    idleMinutes: +idleMin.toFixed(2),
    autoStopEnabled: policy.fetcherIdleMinutes!==null,
    autoStopMin: policy.fetcherIdleMinutes,
    fetcher,
    auto: { enabled: !!autoCfg.enabled },
    import: { file: importLastFile || AUTO_DEFAULT_FILENAME, lastLoadedIso: lastIso }
  });
});

// WMS receives a scoped token only, so all catalog reads participate in the
// main application's restore gate and never leave an external Config pool open.
app.get("/api/internal/wms-unit-templates",async(req,res)=>{
  if(!authorizedWmsRequest(req,wmsToken()))return res.status(401).json({ok:false,error:"UNAUTHORIZED"});
  res.set("Cache-Control","no-store");
  try{res.json(await configCatalogs.unitTemplates());}
  catch{res.status(503).json({ok:false,error:"Fahrzeugstammdaten nicht verfügbar"});}
});

// Both WMS processes now consume the same authoritative payload through this
// process. Switch this single provider together with all Core HTTP/worker paths.
const readWmsBoardSnapshot=()=>readOperationalWmsSnapshot(operationalDomain);
app.get("/api/internal/wms-board-snapshot",async(req,res)=>{
  if(!authorizedWmsRequest(req,wmsToken()))return res.status(401).json({ok:false,error:"UNAUTHORIZED"});
  res.set("Cache-Control","no-store");
  try{res.json(await readWmsBoardSnapshot());}
  catch{res.status(503).json({ok:false,error:"Einsatzdaten nicht verfügbar"});}
});

// The simulation subprocess has no database credentials. Expose only its
// validated settings on the loopback interface with the existing internal token.
app.get("/api/internal/worker-config",async(req,res)=>{
  if(!isWorkerConfigRequest(req,process.env.EINFO_INTERNAL_SERVICE_TOKEN))return res.status(401).json({ok:false,error:"UNAUTHORIZED"});
  res.set("Cache-Control","no-store");
  try{res.json({ok:true,config:await workerConfigStore.get()});}
  catch(err){res.status(503).json({ok:false,error:"worker_config_unavailable"});}
});

// 🔒 Ab hier alle /api-Routen (außer /api/user/* & /api/activity/status) nur mit Login
app.use((req,res,next)=>{
  if (!req.path?.startsWith("/api")) return next();
  if (req.path.startsWith("/api/user/")) return next();
  if (req.path === "/api/activity/status") return next();
  if (req.path === "/api/incident-upload") return next();
  if (req.path.startsWith("/api/tileproxy/")) return next();
  if (req.path.startsWith("/api/assetproxy/")) return next();
  if (req.path === "/api/wms") return next(); // ESAS-WMS wie Tile-Proxy ohne Login
  if (req.path.startsWith("/api/print/server") && isInternalAutoPrintRequest(req)) return next();
  if (req.path === FELDKIRCHEN_MAP_PATH && isInternalMapRequest(req, MAP_SERVICE_TOKEN)) return next();
  if (!req.user) return res.status(401).json({ ok:false, error:"UNAUTHORIZED" });
  next();
});

function normalizeFeldkirchenShowParam(value) {
  if (typeof value !== "string") return "weather";
  const normalized = value.trim().toLowerCase();
  if (["weather", "all"].includes(normalized)) return normalized;
  return null;
}

function normalizePositiveNumber(value, fallback) {
  const parsed = Number(value);
  if (Number.isFinite(parsed) && parsed > 0) return parsed;
  return fallback;
}

// ===================================================================
// =           FELDKIRCHEN-KARTE: MANUELLER GET-ENDPUNKT              =
// ===================================================================
app.get(FELDKIRCHEN_MAP_PATH, async (req, res) => {
  const show = normalizeFeldkirchenShowParam(req.query?.show);
  if (!show) {
    return res.status(400).json({
      ok: false,
      error: 'Parameter "show" muss "weather" oder "all" sein.',
    });
  }

  const hours = normalizePositiveNumber(req.query?.hours, 24);

  try {
    const outputFile = await generateFeldkirchenSvg({ show, hours, readOperationalBoard });
    res.type("image/svg+xml");
    return res.sendFile(outputFile);
  } catch (err) {
    await appendError("feldkirchen-map", err);
    res
      .status(err?.code === "EINFO_DATABASE_UNAVAILABLE" ? 503 : 500)
      .json({ ok: false, error: "Karte konnte nicht erzeugt werden." });
  }
});

app.delete(FELDKIRCHEN_MAP_PATH, (req,res,next) => {
  if (isInternalMapRequest(req, MAP_SERVICE_TOKEN)) return next();
  return User_requireAdmin(req,res,next);
}, async (req, res) => {
  const show = normalizeFeldkirchenShowParam(req.query?.show);
  if (!show) {
    return res.status(400).json({
      ok: false,
      error: 'Parameter "show" muss "weather" oder "all" sein.',
    });
  }

  const hours = normalizePositiveNumber(req.query?.hours, 24);

  try {
    const result = await deleteFeldkirchenSvg({ show, hours });
    return res.json({ ok: true, deleted: result.deleted });
  } catch (err) {
    await appendError("feldkirchen-map", err);
    res
      .status(500)
      .json({ ok: false, error: "Karte konnte nicht gelöscht werden." });
  }
});

// ==== Wetter-Diagnose ====
app.get("/api/internal/weather/diagnose", async (_req, res) => {
  try {
    const warningToday = await isWeatherWarningToday();
    const hookDiagnose = getWeatherHookDiagnose();
    res.json({
      ok: true,
      warningToday,
      lastHookCalls: hookDiagnose.lastHookCalls,
      dedupeSize: hookDiagnose.dedupeSize,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err?.message || String(err) });
  }
});

// ==== Zeitgesteuerte Mails ====

const MAIL_SCHEDULE_OPTIONS = {
  defaultIntervalMinutes: MAIL_SCHEDULE_DEFAULT_INTERVAL_MINUTES,
  minIntervalMinutes: MAIL_SCHEDULE_MIN_INTERVAL_MINUTES,
};

const API_SCHEDULE_OPTIONS = {
  defaultIntervalMinutes: API_SCHEDULE_DEFAULT_INTERVAL_MINUTES,
  minIntervalMinutes: API_SCHEDULE_MIN_INTERVAL_MINUTES,
};

const mailSchedule = createMailScheduleRunner({
  runBackground: fn=>restoreGate.run(fn,"mail-schedule"),
  dataDir: DATA_DIR,
  configStore: createConfigModuleStore("mailSchedule"),
  resolveCentralFile: async rel=>(await filesService.readMailAttachments([rel],{role:"Admin"},200*1024*1024))[0],
  defaultIntervalMinutes: MAIL_SCHEDULE_OPTIONS.defaultIntervalMinutes,
  minIntervalMinutes: MAIL_SCHEDULE_OPTIONS.minIntervalMinutes,
  sweepIntervalMs: MAIL_SCHEDULE_SWEEP_INTERVAL_MS,
  sendMail,
  isMailConfigured,
  appendError,
  readJson,
  writeJson,
});

const { startMailScheduleTimer, clearMailScheduleTimer, readMailSchedule, updateMailSchedule } = mailSchedule;

const apiSchedule = createApiScheduleRunner({
  runBackground: fn=>restoreGate.run(fn,"api-schedule"),
  configStore: createConfigModuleStore("apiSchedule"),
  defaultIntervalMinutes: API_SCHEDULE_OPTIONS.defaultIntervalMinutes,
  minIntervalMinutes: API_SCHEDULE_OPTIONS.minIntervalMinutes,
  sweepIntervalMs: API_SCHEDULE_SWEEP_INTERVAL_MS,
  appendError,
  fetchImpl: mapScheduleFetch(globalThis.fetch, `http://127.0.0.1:${PORT}`, MAP_SERVICE_TOKEN),
  baseUrl: `http://127.0.0.1:${PORT}`, // relative URLs ("/api/…") gehen an diesen Server
});

const { startApiScheduleTimer, clearApiScheduleTimer, readApiSchedule, updateApiSchedule } = apiSchedule;

app.use("/api/mail/inbox", User_requireAuth, User_requireAdmin, createMailInboxRouter({dataDir:DATA_DIR,...({captureScope:async()=>scopeOf(await operationalDomain.lifecycle.read()),consume:consumeMailInbox})}));
app.use("/api/mail", createMailRouter());
app.use("/api/admin/mail", createAdminMailConfigRoutes());
app.use("/api/admin/web-search", createAdminWebSearchRoutes());
app.use("/api/admin/assetproxy", createAdminAssetProxyRoutes());

app.get("/api/mail/schedule", async (req, res) => {
  if (!User_hasRole(req?.user, "Admin")) {
    return res.status(403).json({ ok:false, error:"FORBIDDEN" });
  }
  try{res.json({ok:true,schedules:await readMailSchedule()});}
  catch(err){res.status(err?.status||500).json({ok:false,error:err?.message||"Zeitplan nicht verfügbar"});}
});

app.post("/api/mail/schedule", async (req, res) => {
  if (!User_hasRole(req?.user, "Admin")) {
    return res.status(403).json({ ok:false, error:"FORBIDDEN" });
  }
  try {
    const base = sanitizeMailScheduleEntry(
      { ...req.body, id: crypto.randomUUID(), lastSentAt: null },
      MAIL_SCHEDULE_OPTIONS
    );
    const validationError = validateMailScheduleEntry(base, MAIL_SCHEDULE_OPTIONS);
    if (validationError) {
      return res.status(400).json({ ok:false, error: validationError });
    }
    const schedules = await updateMailSchedule(current=>[...current,base],req.user?.id);
    await startMailScheduleTimer({ immediate: true });
    res.json({ ok:true, entry: base, schedules });
  } catch (err) {
    await appendError("mail-schedule/create", err);
    res.status(err?.status||400).json({ ok:false, error: err?.message || "Speichern fehlgeschlagen" });
  }
});

app.put("/api/mail/schedule/:id", async (req, res) => {
  if (!User_hasRole(req?.user, "Admin")) {
    return res.status(403).json({ ok:false, error:"FORBIDDEN" });
  }
  const scheduleId = String(req.params?.id || "");
  try {
    let normalized;
    const schedules = await updateMailSchedule(current=>{
      const idx = current.findIndex((entry) => entry.id === scheduleId);
      if (idx < 0) {
        throw Object.assign(Error("NOT_FOUND"),{status:404});
      }
      const merged = { ...current[idx], ...req.body, id: current[idx].id };
      if (req.body?.resetLastSent) {
        merged.lastSentAt = null;
      }
      normalized = sanitizeMailScheduleEntry(merged, MAIL_SCHEDULE_OPTIONS);
      const validationError = validateMailScheduleEntry(normalized, MAIL_SCHEDULE_OPTIONS);
      if (validationError) {
        throw Object.assign(Error(validationError),{status:400});
      }
      const next = current.slice();
      next[idx] = normalized;
      return next;
    },req.user?.id);
    await startMailScheduleTimer({ immediate: true });
    res.json({ ok:true, entry: normalized, schedules });
  } catch (err) {
    await appendError("mail-schedule/update", err, { id: scheduleId });
    res.status(err?.status||400).json({ ok:false, error: err?.message || "Speichern fehlgeschlagen" });
  }
});

app.delete("/api/mail/schedule/:id", async (req, res) => {
  if (!User_hasRole(req?.user, "Admin")) {
    return res.status(403).json({ ok:false, error:"FORBIDDEN" });
  }
  const scheduleId = String(req.params?.id || "");
  try {
    const schedules = await updateMailSchedule(current=>{
      const next = current.filter((entry) => entry.id !== scheduleId);
      if (next.length === current.length) {
        throw Object.assign(Error("NOT_FOUND"),{status:404});
      }
      return next;
    },req.user?.id);
    await startMailScheduleTimer({ immediate: true });
    res.json({ ok:true, schedules });
  } catch (err) {
    await appendError("mail-schedule/delete", err, { id: scheduleId });
    res.status(err?.status||400).json({ ok:false, error: err?.message || "Löschen fehlgeschlagen" });
  }
});


app.get("/api/http/schedule", async (req, res) => {
  if (!User_hasRole(req?.user, "Admin")) {
    return res.status(403).json({ ok:false, error:"FORBIDDEN" });
  }
  try{res.json({ok:true,schedules:await readApiSchedule()});}
  catch(err){res.status(err?.status||500).json({ok:false,error:err?.message||"Zeitplan nicht verfügbar"});}
});

app.post("/api/http/schedule", async (req, res) => {
  if (!User_hasRole(req?.user, "Admin")) {
    return res.status(403).json({ ok:false, error:"FORBIDDEN" });
  }
  try {
    const base = sanitizeApiScheduleEntry(
      { ...req.body, id: crypto.randomUUID(), lastRunAt: null },
      API_SCHEDULE_OPTIONS
    );
    const validationError = validateApiScheduleEntry(base, API_SCHEDULE_OPTIONS);
    if (validationError) {
      return res.status(400).json({ ok:false, error: validationError });
    }
    const schedules = await updateApiSchedule(current=>[...current,base],req.user?.id);
    await startApiScheduleTimer({ immediate: true });
    res.json({ ok:true, entry: base, schedules });
  } catch (err) {
    await appendError("api-schedule/create", err);
    res.status(err?.status||400).json({ ok:false, error: err?.message || "Speichern fehlgeschlagen" });
  }
});

app.put("/api/http/schedule/:id", async (req, res) => {
  if (!User_hasRole(req?.user, "Admin")) {
    return res.status(403).json({ ok:false, error:"FORBIDDEN" });
  }
  const scheduleId = String(req.params?.id || "");
  try {
    let normalized;
    const schedules = await updateApiSchedule(current=>{
      const idx = current.findIndex((entry) => entry.id === scheduleId);
      if (idx < 0) {
        throw Object.assign(Error("NOT_FOUND"),{status:404});
      }
      const merged = { ...current[idx], ...req.body, id: current[idx].id };
      if (req.body?.resetLastRun) {
        merged.lastRunAt = null;
      }
      normalized = sanitizeApiScheduleEntry(merged, API_SCHEDULE_OPTIONS);
      // Fehlgeschlagener Eintrag, dessen Aufruf geändert wurde (URL, Methode oder Nutzlast):
      // sofort neu versuchen, nicht erst am nächsten Tag bzw. nach dem Intervall
      const prev = sanitizeApiScheduleEntry(current[idx], API_SCHEDULE_OPTIONS);
      if (prev.lastError && ["url", "method", "body"].some((k) => normalized[k] !== prev[k])) {
        normalized.lastRunAt = null;
        normalized.lastError = null;
      }
      const validationError = validateApiScheduleEntry(normalized, API_SCHEDULE_OPTIONS);
      if (validationError) {
        throw Object.assign(Error(validationError),{status:400});
      }
      const next = current.slice();
      next[idx] = normalized;
      return next;
    },req.user?.id);
    await startApiScheduleTimer({ immediate: true });
    res.json({ ok:true, entry: normalized, schedules });
  } catch (err) {
    await appendError("api-schedule/update", err, { id: scheduleId });
    res.status(err?.status||400).json({ ok:false, error: err?.message || "Speichern fehlgeschlagen" });
  }
});

app.delete("/api/http/schedule/:id", async (req, res) => {
  if (!User_hasRole(req?.user, "Admin")) {
    return res.status(403).json({ ok:false, error:"FORBIDDEN" });
  }
  const scheduleId = String(req.params?.id || "");
  try {
    const schedules = await updateApiSchedule(current=>{
      const next = current.filter((entry) => entry.id !== scheduleId);
      if (next.length === current.length) {
        throw Object.assign(Error("NOT_FOUND"),{status:404});
      }
      return next;
    },req.user?.id);
    await startApiScheduleTimer({ immediate: true });
    res.json({ ok:true, schedules });
  } catch (err) {
    await appendError("api-schedule/delete", err, { id: scheduleId });
    res.status(err?.status||400).json({ ok:false, error: err?.message || "Löschen fehlgeschlagen" });
  }
});


app.use("/api/print/server",(req,res,next)=>{
  if(!isInternalAutoPrintRequest(req))return res.status(403).json({ok:false,error:"FORBIDDEN"});
  next();
},createServerPrintRoutes({ baseDir: DATA_DIR }));

// ===================================================================
// =                         BOARD & VEHICLES                        =
// ===================================================================


const vehiclesByIdMap = list => new Map(list.map(v=>[v.id,v]));


function extractVehicleLabelParts(entry) {
  if (!entry) return { label: "", ort: "" };
  if (typeof entry === "string") return { label: entry, ort: "" };
  const label = typeof entry.label === "string" ? entry.label : "";
  const ort = typeof entry.ort === "string" ? entry.ort : "";
  return { label, ort };
}

function formatVehicleDisplay(veh, fallbackEntry, fallbackId = "") {
  const { label: fallbackLabel, ort: fallbackOrt } = extractVehicleLabelParts(fallbackEntry);
  const rawLabel = typeof veh?.label === "string" ? veh.label : fallbackLabel;
  const rawOrt = typeof veh?.ort === "string" ? veh.ort : fallbackOrt;
  const idStr = (() => {
    if (veh?.id !== undefined && veh?.id !== null) return String(veh.id);
    if (fallbackId !== undefined && fallbackId !== null && fallbackId !== "") return String(fallbackId);
    return "";
  })();
  const label = String(rawLabel || "").trim();
  const ort = String(rawOrt || "").trim();
  const finalLabel = label || idStr || "Unbekannt";
  const finalOrt = ort || "Unbekannt";
  return `${finalLabel} (${finalOrt})`;
}

function formatVehicleDisplayById(id, vmap, labelStore) {
  const idKey = id != null ? String(id) : "";
  const map = vmap instanceof Map ? vmap : null;
  const vehicle = map?.get?.(id) ?? map?.get?.(idKey) ?? map?.get?.(Number(idKey)) ?? null;
  const fallbackEntry = labelStore ? labelStore[idKey] : undefined;
  return formatVehicleDisplay(vehicle, fallbackEntry, idKey);
}
function findCardRef(board,cardId){
  for(const k of ["neu","in-bearbeitung","erledigt"]){
    const arr = board.columns[k].items||[];
    const i = arr.findIndex(c=>c.id===cardId && !c.archived);
    if(i>=0) return { col:k, arr, i, card:arr[i] };
  }
  return null;
}


// --- API: Basics ---
// S1-Personalrecht: beschränkte Ressourcenbefehle; taktische Kartenrechte unverändert.
const boardPermission = (allowS1 = false) => async (req, res, next) => {
  if (!req.user) return User_requireAuth(req, res, next);
  try {
    if (await hasBoardEditPermission(req.user)) return next();
    if (allowS1 && await hasPersonnelEditPermission(req.user)) { req.s1ResourceOnly=true; return next(); }
    return res.status(403).json({ ok: false, error: "FORBIDDEN" });
  } catch (e) {
    console.error("[roles] Rollenrichtlinie nicht lesbar:", e.message);
    return res.status(503).json({ ok: false, error: "Rollenrichtlinie nicht verfügbar" });
  }
};
const requireTileContactEdit = async (req,res,next)=>{
  if(!req.user)return User_requireAuth(req,res,next);
  try{
    if(await hasBoardEditPermission(req.user)||await hasTileContactEditPermission(req.user))return next();
    return res.status(403).json({ok:false,error:"FORBIDDEN"});
  }catch(e){return res.status(503).json({ok:false,error:"Rollenrichtlinie nicht verfügbar"});}
};
const requireBoardEdit = boardPermission();
const requireFreeUnitsEdit = boardPermission(true);


app.get("/api/types", async (_req,res)=>{
  try { res.json(await configCatalogs.incidentTypes()); }
  catch(err) {
    await appendError("incident-type/read", err);
    res.status(err?.code === "EINFO_DATABASE_UNAVAILABLE" ? 503 : 500).json({ok:false,error:"incident_types_unavailable"});
  }
});

app.get("/api/disaster-categories",User_requireAuth,async (_req,res)=>{
  try { res.json(await configCatalogs.disasterCategories()); }
  catch(err) {
    await appendError("disaster-category/read",err);
    res.status(err?.code==="EINFO_DATABASE_UNAVAILABLE"?503:500).json({ok:false,error:"disaster_categories_unavailable"});
  }
});

// Note: /api/llm/action-history is handled by the chatbot server via proxy
// See server.js:1479-1515 for proxy implementation


// ---- Karten anlegen (mit Koordinaten) ----


// Group and individual transfers use the same atomic board/audit transaction.


// ---- Erledigt-Spalte leeren -----------------------------------
// Löscht alle Karten aus der "erledigt"-Spalte.
// Archiviert den Board-Stand davor (wie beim normalen Reset).


// Board archivieren (data/archive/board_<ts>.json) und leeren, Einsatz-Log archivieren und neu beginnen.
// Genutzt von "Board zurücksetzen" UND vom Initialsetup/"Stab hochfahren" (Hook unten).


// ===================================================================
// =                           NEARBY                                =
// ===================================================================
app.get("/api/nearby", async (req, res) => {
  const cardId   = String(req.query.cardId || "");
  let radiusKm;
  try{radiusKm=resolveNearbyRadius(req.query.radiusKm,await operationalPolicy.get());}
  catch(e){return res.status(e.status||503).json({ok:false,error:e.message});}

  const snapshot=await operationalDomain.snapshot(async(_s,r)=>({board:await r.board(),vehicles:(await r.resourceView()).vehicles}));
  const board = snapshot.board;
  const ref   = findCardRef(board, cardId);
  if (!ref) return res.status(404).json({ ok:false, error:"card not found" });

  const lat = Number(ref.card.latitude ?? ref.card.lat);
  const lng = Number(ref.card.longitude ?? ref.card.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return res.status(400).json({ ok:false, error:"card has no coordinates" });
  }
  const center = { lat, lng };

  // Map: vehicleId -> aktuell zugeordnete Card
  const assignedById = new Map();
  for (const k of ["neu","in-bearbeitung","erledigt"]) {
    for (const c of (board.columns[k].items || [])) {
      for (const vid of (c.assignedVehicles || [])) assignedById.set(String(vid), c);
    }
  }

  const vehicles = snapshot.vehicles;

  // Gruppen-Positionen
  let groupsRaw;
  try { groupsRaw = await configCatalogs.groupLocations(); }
  catch (error) {
    await appendError("nearby/group-locations",error);
    return res.status(error?.code==="EINFO_DATABASE_UNAVAILABLE"?503:500).json({ok:false,error:"group_locations_unavailable"});
  }
  const groupPos = new Map(
    Object.entries(groupsRaw || {})
      .map(([name, g]) => [name, { lat: Number(g?.lat), lng: Number(g?.lon ?? g?.lng) }])
      .filter(([_, p]) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
  );

  // Fallback: erste bekannte Koordinate je Gruppe
  const groupFirst = new Map();
  for (const v of vehicles) {
    const g = v?.ort || "";
    if (!g) continue;
    const vlat = Number(v.latitude ?? v.lat);
    const vlng = Number(v.longitude ?? v.lng);
    if (Number.isFinite(vlat) && Number.isFinite(vlng) && !groupFirst.has(g)) {
      groupFirst.set(g, { lat: vlat, lng: vlng });
    }
  }

  const hits = [];
  for (const v of vehicles) {
    if (!v) continue;

    const aCard = assignedById.get(String(v.id));
    let vlat = Number(v.latitude ?? v.lat);
    let vlng = Number(v.longitude ?? v.lng);

    if ((!Number.isFinite(vlat) || !Number.isFinite(vlng)) && aCard) {
      const alat = Number(aCard.latitude ?? aCard.lat);
      const alng = Number(aCard.longitude ?? aCard.lng);
      if (Number.isFinite(alat) && Number.isFinite(alng)) {
        vlat = alat; vlng = alng;
      }
    }
    if ((!Number.isFinite(vlat) || !Number.isFinite(vlng)) && !aCard) {
      const gp = groupPos.get(v?.ort || "");
      if (gp) { vlat = gp.lat; vlng = gp.lng; }
    }
    if (!Number.isFinite(vlat) || !Number.isFinite(vlng)) {
      const gpos = groupFirst.get(v?.ort || "");
      if (gpos) { vlat = gpos.lat; vlng = gpos.lng; }
    }
    if (!Number.isFinite(vlat) || !Number.isFinite(vlng)) continue;

    const d = haversineKm(center, { lat: vlat, lng: vlng });
    if (d <= radiusKm) {
      hits.push({
        unitId: v.id,
        distanceKm: Math.round(d * 10) / 10,
        group: v.ort || "",
        assigned: !!aCard,
        assignedCardId: aCard?.id || null,
      });
    }
  }

  hits.sort((a, b) => (a.distanceKm ?? 9e9) - (b.distanceKm ?? 9e9));

  if (ref.card.alerted) {
    const alertedNorm = String(ref.card.alerted).trim().toLowerCase();
    for (const v of vehicles) {
      if (!v) continue;
      const labelNorm = String(v.label || "").toLowerCase();
      const ortNorm   = String(v.ort   || "").toLowerCase();
      const already = hits.some(h => h.unitId === v.id);
      if (!already && !assignedById.has(String(v.id)) &&
          (labelNorm.includes(alertedNorm) || ortNorm.includes(alertedNorm))) {
        hits.push({
          unitId: v.id,
          distanceKm: null,
          group: v.ort || "",
          assigned: false,
          assignedCardId: null,
          fallback: "alerted"
        });
      }
    }
  }

  const groupsArr = Object.entries(groupsRaw || {})
    .map(([name, g]) => ({ name, lat: Number(g?.lat), lng: Number(g?.lon ?? g?.lng) }))
    .filter(g => Number.isFinite(g.lat) && Number.isFinite(g.lng));

  let nearestGroup = null;
  if (groupsArr.length) {
    let best = null;
    for (const g of groupsArr) {
      const d = haversineKm({ lat: center.lat, lng: center.lng }, { lat: g.lat, lng: g.lng });
      if (!best || d < best.d) best = { name: g.name, distanceKm: Math.round(d * 10) / 10 };
    }
    nearestGroup = best;
  }

  res.json({ ok:true, center, radiusKm, nearestGroup, units: hits });
});


// ===================================================================
// =                       JSON-IMPORT (AUTO)                        =
// ===================================================================
function normalizeAutoCfg(raw){
  const cfg={...raw};
  cfg.filename   = AUTO_DEFAULT_FILENAME;
  cfg.intervalSec= Number.isFinite(+cfg.intervalSec)&&+cfg.intervalSec>0 ? +cfg.intervalSec : AUTO_DEFAULT.intervalSec;
  cfg.enabled    = !!cfg.enabled;
  cfg.demoMode   = !!cfg.demoMode;
  cfg.statusPollIntervalMs   = UI_STATUS_POLL_INTERVAL_MS;
  cfg.activityPollIntervalMs = UI_ACTIVITY_POLL_INTERVAL_MS;
  return cfg;
}
async function readAutoCfg(){return normalizeAutoCfg(await autoImportConfigStore.get());}
async function writeAutoCfg(next,actor){
  const saved=await autoImportConfigStore.update(raw=>{
    const { statusPollIntervalMs, activityPollIntervalMs, ...keep } = normalizeAutoCfg(raw);
    const merged={ ...keep, ...next };
    const sanitized={
      ...merged,
      filename: AUTO_DEFAULT_FILENAME,
      enabled: !!merged.enabled,
      intervalSec: Number.isFinite(+merged.intervalSec)&&+merged.intervalSec>0 ? +merged.intervalSec : keep.intervalSec,
      demoMode: !!merged.demoMode,
    };
    return sanitized;
  },actor);
  return {
    ...saved,
    statusPollIntervalMs: UI_STATUS_POLL_INTERVAL_MS,
    activityPollIntervalMs: UI_ACTIVITY_POLL_INTERVAL_MS,
  };
}

// ===================================================================
// =                 KI-Analyse (Situationsanalyse)                   =
// ===================================================================
const readAiAnalysisCfg=aiAnalysisConfigStore.get;
const writeAiAnalysisCfg=aiAnalysisConfigStore.save;

// ===================================================================
// =                   AUTO-DRUCK (PROTOKOLL)                        =
// ===================================================================
function parseAutoPrintEnabled(value){
  if (value === true) return true;
  if (value === false || value === null || value === undefined) return false;
  if (typeof value === "string"){
    const normalized = value.trim().toLowerCase();
    if (!normalized) return false;
    if (["1","true","yes","ja","on","an"].includes(normalized)) return true;
    if (["0","false","no","nein","off","aus"].includes(normalized)) return false;
    return Boolean(normalized);
  }
  if (typeof value === "number"){
    if (!Number.isFinite(value)) return false;
    return value !== 0;
  }
  if (typeof value === "bigint"){
    return value !== 0n;
  }
  return Boolean(value);
}

const AUTO_PRINT_SCOPE_DEFAULT = AUTO_PRINT_DEFAULT.entryScope;
const AUTO_PRINT_SCOPE_ALIASES = new Map([
  ["interval", "interval"],
  ["intervall", "interval"],
  ["window", "interval"],
  ["range", "interval"],
  ["zeitraum", "interval"],
  ["all", "all"],
  ["alle", "all"],
  ["alles", "all"],
  ["gesamt", "all"],
  ["voll", "all"],
]);

function parseAutoPrintScope(value, fallback = AUTO_PRINT_SCOPE_DEFAULT){
  if (value === null || value === undefined) return fallback;
  if (typeof value === "string"){
    const normalized = value.trim().toLowerCase();
    if (!normalized) return fallback;
    if (AUTO_PRINT_SCOPE_ALIASES.has(normalized)) {
      return AUTO_PRINT_SCOPE_ALIASES.get(normalized);
    }
  }
  if (typeof value === "boolean"){
    return value ? "all" : fallback;
  }
  return fallback;
}

function normalizeAutoPrintCfg(raw){
  const minutesRaw = Number(raw?.intervalMinutes);
  const intervalMinutes = Number.isFinite(minutesRaw) && minutesRaw >= AUTO_PRINT_MIN_INTERVAL_MINUTES
    ? Math.floor(minutesRaw)
    : AUTO_PRINT_DEFAULT.intervalMinutes;
  const lastRunAt = parseAutoPrintTimestamp(raw?.lastRunAt);
  const entryScope = parseAutoPrintScope(raw?.entryScope ?? raw?.scope ?? raw?.mode);
  return {
    enabled: parseAutoPrintEnabled(raw?.enabled),
    intervalMinutes,
    lastRunAt: lastRunAt ?? null,
    entryScope,
    scope: entryScope,
    printer: safePrinterName(raw?.printer),
    lineEnabled: parseAutoPrintEnabled(raw?.lineEnabled),
    linePrinter: safePrinterName(raw?.linePrinter),
    lineCols: sanitizeLineCols(raw?.lineCols),
    linePollSec: sanitizeLinePollSec(raw?.linePollSec),
  };
}

async function readAutoPrintCfg(){return normalizeAutoPrintCfg(await autoPrintConfigStore.get());}

// Ungültige gespeicherte Namen nicht crashen lassen → Systemstandard
function safePrinterName(value){
  try { return sanitizePrinterName(value); } catch { return ""; }
}

async function writeAutoPrintCfg(next,actor){
  return autoPrintConfigStore.update(raw=>{
    const current = normalizeAutoPrintCfg(raw);
    const merged = { ...current, ...next };
    const minutesRaw = Number(merged.intervalMinutes);
    const intervalMinutes = Number.isFinite(minutesRaw) && minutesRaw >= AUTO_PRINT_MIN_INTERVAL_MINUTES
      ? Math.floor(minutesRaw)
      : current.intervalMinutes;
    const sanitized = {
      enabled: parseAutoPrintEnabled(merged.enabled),
      intervalMinutes: Math.max(AUTO_PRINT_MIN_INTERVAL_MINUTES, intervalMinutes),
      lastRunAt: (() => {
        const ts = null;
        return ts ?? null;
      })(),
      entryScope: parseAutoPrintScope(merged.entryScope ?? merged.scope ?? merged.mode ?? current.entryScope),
      printer: safePrinterName(merged.printer),
      lineEnabled: parseAutoPrintEnabled(merged.lineEnabled),
      linePrinter: safePrinterName(merged.linePrinter),
      lineCols: sanitizeLineCols(merged.lineCols, current.lineCols),
      linePollSec: sanitizeLinePollSec(merged.linePollSec, current.linePollSec),
    };
    sanitized.scope = sanitized.entryScope;
    return sanitized;
  },actor);
}

function clearAutoPrintTimer(){
  if (autoPrintTimer){
    clearInterval(autoPrintTimer);
    autoPrintTimer = null;
  }
}

function escapeHtml(value){
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatAutoPrintDate(ts){
  if (!Number.isFinite(ts)) return "—";
  try {
    return new Date(ts).toLocaleString("de-AT", { hour12: false });
  } catch {
    return new Date(ts).toISOString();
  }
}

function formatAutoPrintRange(since, until, { scope } = {}){
  const fromLabel = Number.isFinite(since) ? formatAutoPrintDate(since) : "unbekannt";
  const toLabel = Number.isFinite(until) ? formatAutoPrintDate(until) : "unbekannt";
  if (scope === "all"){
    if (Number.isFinite(since) && Number.isFinite(until)){
      return `Alle Meldungen (${fromLabel} – ${toLabel})`;
    }
    return "Alle Meldungen";
  }
  return `${fromLabel} – ${toLabel}`;
}

function normalizeProtocolDirection(item){
  const u = item?.uebermittlungsart || {};
  const directions = [];
  if (u.ein) directions.push("Eingang");
  if (u.aus) directions.push("Ausgang");
  const alt = typeof item?.richtung === "string" ? item.richtung : "";
  if (!directions.length && alt) directions.push(String(alt));
  return directions.filter(Boolean).join(" / ");
}

function normalizeProtocolChannel(item){
  const u = item?.uebermittlungsart || {};
  const values = [u.kanal ?? u.kanalNr ?? u.art ?? item?.kanal];
  const first = values.find((v) => typeof v === "string" && v.trim());
  return first ? String(first).trim() : "";
}

function normalizeNrLabel(item){
  const nr = item?.nr ?? "";
  const zuRaw = item?.zu;
  const zu = typeof zuRaw === "string" ? zuRaw.trim() : (zuRaw ?? "");
  const nrLabel = nr === null || nr === undefined ? "" : String(nr);
  if (zu) return `${nrLabel}/${zu}`;
  return nrLabel || "—";
}

function formatAutoPrintInformation(value){
  if (value == null) return "";
  const safe = String(value)
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\n/g, "    ");
  return escapeHtml(safe);
}

function buildAutoPrintTableHtml(entries, { since, until, scope }){
  const header = formatAutoPrintRange(since, until, { scope });
  const generatedLabel = formatAutoPrintDate(until);
  const rowsHtml = entries.map((item) => {
    const createdAt = getProtocolCreatedAt(item);
    const info = formatAutoPrintInformation([discardText(item?.discarded), item?.information ?? item?.beschreibung ?? ""].filter(Boolean).join("\n"));
    const kanal = escapeHtml(normalizeProtocolChannel(item));
    const richtung = escapeHtml(normalizeProtocolDirection(item));
    const anvon = escapeHtml(String(item?.anvon ?? ""));
    const datum = escapeHtml(String(item?.datum ?? ""));
    const zeit = escapeHtml(String(item?.zeit ?? ""));
    const infoTyp = escapeHtml(String(item?.infoTyp ?? "—"));
    const nrLabel = escapeHtml(normalizeNrLabel(item));
    const createdLabel = formatAutoPrintDate(createdAt);
    return `<tr>
      <td class="cell nowrap">${nrLabel}</td>
      <td class="cell nowrap">${datum}</td>
      <td class="cell nowrap">${zeit}</td>
      <td class="cell nowrap">${kanal}</td>
      <td class="cell nowrap">${richtung}</td>
      <td class="cell nowrap">${anvon}</td>
      <td class="cell info">${info || ""}</td>
      <td class="cell nowrap">${infoTyp}</td>
      <td class="cell nowrap">${escapeHtml(createdLabel)}</td>
    </tr>`;
  }).join("\n");
  const emptyRow = `<tr><td class="cell" colspan="9">Keine Einträge im ausgewählten Zeitraum.</td></tr>`;
  return `<!doctype html>
<html lang="de">
<head>
  <meta charset="utf-8"/>
  <title>Protokolle – Auto-Druck</title>
  <style>
    @page { size: A4 landscape; margin: 12mm; }
    body { font-family: system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; padding: 16px; color: #0f172a; }
    h1 { font-size: 20px; margin-bottom: 4px; }
    .meta { font-size: 12px; color: #475569; margin-bottom: 16px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th { background: #e2e8f0; text-align: left; padding: 6px 8px; border-bottom: 1px solid #cbd5f5; }
    td { padding: 6px 8px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    .cell { border-bottom: 1px solid #e2e8f0; }
    .nowrap { white-space: nowrap; }
    .info { white-space: pre-wrap; word-break: break-word; }
    tbody tr:nth-child(even) { background: #f8fafc; }
  </style>
</head>
<body>
  <h1>Protokolle – Auto-Druck</h1>
  <div class="meta">Zeitraum: ${escapeHtml(header)}<br/>Generiert: ${escapeHtml(generatedLabel)}</div>
  <table>
    <thead>
      <tr>
        <th>Nr.</th>
        <th>Datum</th>
        <th>Zeit</th>
        <th>Kanal</th>
        <th>Richtung</th>
        <th>An/Von</th>
        <th>Information</th>
        <th>Meldungstyp</th>
        <th>Erstellt</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml || emptyRow}
    </tbody>
  </table>
</body>
</html>`;
}

async function renderAutoPrintPdf(entries, { since, until, scope }){
  await ensureDir(AUTO_PRINT_OUTPUT_DIR);
  const html = buildAutoPrintTableHtml(entries, { since, until, scope });
  const timestamp = tsFile();
  const fileName = `auto-protokolle-${timestamp}${"-"+crypto.randomUUID()}.pdf`;
  const filePath = path.join(AUTO_PRINT_OUTPUT_DIR, fileName);
  const browser = await puppeteer.launch({
    headless: true, // Puppeteer >= 22: true = neuer Headless-Modus ("new" ist entfallen)
    args: ["--no-sandbox", "--font-render-hinting=none"],
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
  });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1754, height: 1240, deviceScaleFactor: 2 });
    await page.setContent(html, { waitUntil: ["domcontentloaded"] });
    try { await page.waitForNetworkIdle({ idleTime: 300, timeout: 2000 }); } catch {}
    await page.pdf({
      path: filePath,
      format: "A4",
      landscape: true,
      printBackground: true,
      margin: { top: "12mm", right: "12mm", bottom: "12mm", left: "12mm" },
    });
  } finally {
    await browser.close();
  }
  return { fileName, filePath };
}

async function sendAutoPrintToPrinter(fileName, printerName = ""){
  const url = `http://127.0.0.1:${PORT}/api/print/server`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      [INTERNAL_AUTO_PRINT_HEADER]: INTERNAL_AUTO_PRINT_TOKEN,
    },
    body: JSON.stringify({ file: fileName, scope: "protokoll", printer: printerName || "" }),
    signal:AbortSignal.timeout(30000),
  });
  if (!res.ok){
    const text = await res.text().catch(() => "");
    const err = new Error(text || `Serverdruck fehlgeschlagen (${res.status})`);
    err.status = res.status;
    throw err;
  }
  try {
    return await res.json();
  } catch {
    return { ok: true };
  }
}

const scheduledPrintActor={id:"system:auto-print",label:"Auto-Druck"};
async function corePrintSnapshot(){
  return operationalDomain.snapshot(async(state,read)=>{
    if(!read)throw Object.assign(Error("Arbeitsbereich nicht eingerichtet"),{status:503});
    return {scope:scopeOf(state),entries:await read.protocolEntries(),ended:operationalClosed(state)};
  });
}
async function runCoreAutoPrintCycle(cfg){
  const {scope,entries,ended}=await corePrintSnapshot();
  if(ended)return;
  const cursor=await operationalDomain.atomic({scope},tx=>tx.protocol.printCursor({mode:"auto"}));
  const now=Date.now(),since=cursor?.lastRunAt??(now-cfg.intervalMinutes*60000);
  const relevant=entries.filter(item=>cfg.entryScope==="all"||item.nr>(cursor?.lastNr??0));
  const lastNr=entries.reduce((max,item)=>Math.max(max,item.nr),cursor?.lastNr??0);
  let rendered,renderError;
  try{if(relevant.length)rendered=await renderAutoPrintPdf(relevant,{since,until:now,scope:cfg.entryScope});}
  catch(e){renderError=e;}
  const error=await operationalDomain.atomic({scope},async tx=>{
    const current=await tx.protocol.printCursor({mode:"auto"});
    // Configuration changes or a competing scheduled run may have advanced
    // the cursor while the PDF rendered. Never dispatch a stale batch.
    if(JSON.stringify(current)!==JSON.stringify(cursor))return null;
    let failure=renderError;
    try{if(rendered&&!failure)await sendAutoPrintToPrinter(rendered.fileName,cfg.printer);}
    catch(e){failure=e;}
    for(const item of relevant)await tx.protocol.recordPrint({id:item.id,revision:item.revision,attemptId:crypto.randomUUID(),
      actor:scheduledPrintActor,mode:"auto",printer:cfg.printer||null,success:!failure,pageCount:failure?0:1,fileName:rendered?.fileName??null});
    if(!failure)await tx.protocol.advancePrintCursor({mode:"auto",lastNr,lastRunAt:now,actor:scheduledPrintActor});
    return failure??null;
  });
  if(error)throw error;
}
async function runCoreLinePrintCycle(cfg){
  const {scope,entries,ended}=await corePrintSnapshot();
  if(ended)return;
  for(const item of entries.sort((a,b)=>a.nr-b.nr)){
    const error=await operationalDomain.atomic({scope},async tx=>{
      const cursor=await tx.protocol.printCursor({mode:"line"});
      if(item.nr<=(cursor?.lastNr??0))return null;
      let failure;
      try{await sendRawText(formatProtocolLines(item,{channel:normalizeProtocolChannel(item),
        direction:normalizeProtocolDirection(item),nrLabel:normalizeNrLabel(item),cols:cfg.lineCols}),{printerName:cfg.linePrinter});}
      catch(e){failure=e;}
      await tx.protocol.recordPrint({id:item.id,revision:item.revision,attemptId:crypto.randomUUID(),actor:scheduledPrintActor,
        mode:"line",printer:cfg.linePrinter,success:!failure,pageCount:failure?0:1});
      if(!failure)await tx.protocol.advancePrintCursor({mode:"line",lastNr:item.nr,lastRunAt:Date.now(),actor:scheduledPrintActor});
      return failure??null;
    });
    if(error)throw error;
  }
}
async function runAutoPrintCycle(){
  if (autoPrintRunning) return;
  autoPrintRunning = true;
  try {
    const cfg = await readAutoPrintCfg();
    if (!cfg.enabled) return;
    return await runCoreAutoPrintCycle(cfg);

  } finally {
    autoPrintRunning = false;
  }
}

const autoPrintInitializer=createRetryInitializer({
  async initialize({immediate=false}={},isCurrent){
    clearAutoPrintTimer();
    const cfg=await readAutoPrintCfg();
    if(!isCurrent()||!cfg.enabled)return;
    const intervalMs=Math.max(cfg.intervalMinutes,AUTO_PRINT_MIN_INTERVAL_MINUTES)*60_000;
    const runner=async()=>{
      try{await restoreGate.run(runAutoPrintCycle,"auto-print");}
      catch(err){await appendError("auto-print/run",err);}
    };
    autoPrintTimer=setInterval(runner,intervalMs);
    autoPrintTimer.unref?.();
    if(immediate)await runner();
  },
  onError:err=>appendError("auto-print/start",err),
});
async function startAutoPrintTimer(options,policy){return autoPrintInitializer.start(options,policy);}

// ----------------- Variante 2: Zeilendruck (jede Meldung einzeln) -----------------
function clearLinePrintTimer(){
  if (linePrintTimer){
    clearInterval(linePrintTimer);
    linePrintTimer = null;
  }
}

async function runLinePrintCycle(){
  if (linePrintRunning) return;
  linePrintRunning = true;
  try {
    const cfg = await readAutoPrintCfg();
    if (!cfg.lineEnabled || !cfg.linePrinter) return;
    {await runCoreLinePrintCycle(cfg);linePrintLastRunAt=Date.now();return;}

  } finally {
    linePrintRunning = false;
  }
}

const linePrintInitializer=createRetryInitializer({
  async initialize({immediate=true}={},isCurrent){
    clearLinePrintTimer();
    const cfg=await readAutoPrintCfg();
    if(!isCurrent()||!cfg.lineEnabled||!cfg.linePrinter)return;
    const runner=async()=>{
      try{await restoreGate.run(runLinePrintCycle,"line-print");}
      catch(err){await appendError("auto-print/line",err,{printer:cfg.linePrinter});}
    };
    linePrintTimer=setInterval(runner,cfg.linePollSec*1000);
    linePrintTimer.unref?.();
    if(immediate)await runner(); // During restore, no side effect before gate release.
  },
  onError:err=>appendError("auto-print/line-start",err),
});
async function startLinePrintTimer(options,policy){return linePrintInitializer.start(options,policy);}


async function importFromFileOnce(filename=AUTO_DEFAULT_FILENAME,scope=null){
  const context={scope:scope??scopeOf(await operationalDomain.lifecycle.read()),recordedAt:new Date().toISOString()};
  const full=path.join(DATA_DIR,filename);
  let arr;
  try{
    const txt=await fs.readFile(full,"utf8");
    arr=JSON.parse(txt);
    if(!Array.isArray(arr)) throw new Error("JSON ist kein Array");
  }catch(e){
    await appendError(`importFromFileOnce(${filename})`, e);
    return { ok:false, error:`Kann ${filename} nicht lesen: ${e.message}` };
  }

  {
    const result=await createOperationalFetcher({domain:operationalDomain}).incidents({...context,items:arr});
    if(!result.stale)await onCoreCommitted({result,kind:"incidents",scope:context.scope});
    importLastFile=filename;
    const {weatherCards,...publicResult}=result;
    return {...publicResult,file:filename};
  }

}

let autoTimer=null;
function clearAutoTimer(){ if(autoTimer){ clearInterval(autoTimer); autoTimer=null; } }
async function startAutoTimer(config){
  clearAutoTimer();
  const cfg=config??await readAutoCfg();
  if(!cfg.enabled||!cfg.demoMode){autoNextAt=null;return;}
  autoNextAt = Date.now() + resolveAutoIntervalMs(cfg.intervalSec);
  autoTimer=setInterval(()=>restoreGate.run(async ()=>{
    try{
      const current=await readAutoCfg();
      if(!current.enabled||!current.demoMode)return;
      const r=await importFromFileOnce(current.filename);
      autoNextAt = Date.now() + resolveAutoIntervalMs(cfg.intervalSec);
      if(!r.ok){
        console.warn("[auto-import] Fehler:", r.error);
        await appendError("auto-import", new Error(r.error));
      }
    }catch(e){
      console.warn("[auto-import] Exception:", e?.message||e);
      await appendError("auto-import/exception", e);
    }
  },"auto-import").catch(err => console.warn("[auto-import]", err?.message)), resolveAutoIntervalMs(cfg.intervalSec));
}

app.get("/api/import/auto-config", async (_req,res)=>{
  try{res.json(await readAutoCfg());}catch(e){res.status(503).json({ok:false,error:"auto_import_config_unavailable"});}
});
app.post("/api/import/auto-config", async (req,res)=>{
  try{
    const body = req.body||{};
    const update = {};
    if (body.enabled !== undefined) update.enabled = !!body.enabled;
    if (body.intervalSec !== undefined) {
      const num = Number(body.intervalSec);
      if (Number.isFinite(num) && num > 0) update.intervalSec = num;
    }
    if (body.demoMode !== undefined) update.demoMode = !!body.demoMode;

    const next=await writeAutoCfg(update,req.user?.id);
    if(next.enabled){
      await startAutoTimer(next);
      if(next.demoMode){
        try{ if (ffStatus().running) await ffStop(); }catch{}
      }else{
        try{
          const pollMs = resolveAutoIntervalMs(next.intervalSec);
          if (ffStatus().running) await ffStop();

          const it = await User_getGlobalFetcher(); // <— GLOBAL
          if (it?.creds?.username && it?.creds?.password) {
            await ffStart({ username: it.creds.username, password: it.creds.password, pollIntervalMs: pollMs, coreFetcher:true });
            markActivity("auto-config:enable-or-restart");
            importLastLoadedAt = null; importLastFile = AUTO_DEFAULT_FILENAME; autoNextAt = null;
          } else {
            console.warn("[auto-config] keine globalen Fetcher-Creds gesetzt");
          }
        }catch(e){ await appendError("auto-config/restart-fetcher", e); }
      }
    }else{
      clearAutoTimer(); autoNextAt=null;
      try{ await ffStop(); }catch{}
    }
    res.json(next);
  }catch(err){
    if(err?.code==="EINFO_DATABASE_UNAVAILABLE")return res.status(503).json({ok:false,error:"auto_import_config_unavailable"});
    res.status(400).json({ ok:false, error:err?.message||"Speichern fehlgeschlagen" });
  }
});

app.get("/api/situation/analysis-config", User_requireAuth, async (_req, res) => {
  try{res.json(await readAiAnalysisCfg());}
  catch(err){res.status(err?.status||503).json({ok:false,error:"ai_analysis_config_unavailable"});}
});

app.post("/api/situation/analysis-config", User_requireAuth, async (req, res) => {
  if (!User_hasRole(req?.user, "Admin")) {
    return res.status(403).json({ ok:false, error:"FORBIDDEN" });
  }
  try {
    const body = req.body || {};
    const update = {};
    if (body.enabled !== undefined) update.enabled = !!body.enabled;
    if (body.intervalMinutes !== undefined) {
      const minutes = Number(body.intervalMinutes);
      // 0 = nur manuelle Auslösung, sonst min. 1 Minute
      if (!Number.isFinite(minutes) || minutes < 0) {
        return res.status(400).json({
          ok: false,
          error: `Intervall muss 0 (nur manuell) oder mindestens ${AI_ANALYSIS_MIN_INTERVAL_MINUTES} Minute betragen.`,
        });
      }
      if (minutes > 0 && minutes < AI_ANALYSIS_MIN_INTERVAL_MINUTES) {
        return res.status(400).json({
          ok: false,
          error: `Intervall muss 0 (nur manuell) oder mindestens ${AI_ANALYSIS_MIN_INTERVAL_MINUTES} Minute betragen.`,
        });
      }
      update.intervalMinutes = Math.floor(minutes);
    }
    if (body.useRagContext !== undefined) {
      update.useRagContext = !!body.useRagContext;
    }
    const next = await writeAiAnalysisCfg(update,req.user?.id);
    try {
      await syncAiAnalysisLoop();
    } catch (err) {
      console.warn("[ai-analysis] Sync fehlgeschlagen:", err?.message || err);
    }
    res.json(next);
  } catch (err) {
    res.status(err?.status||400).json({ ok:false, error: err?.message || "Speichern fehlgeschlagen" });
  }
});

// Liste der am Server eingerichteten Drucker (für die Auswahl im Admin-Panel)
app.get("/api/protocol/auto-print-printers", async (req, res) => {
  if (!User_hasRole(req?.user, "Admin")) {
    return res.status(403).json({ ok:false, error:"FORBIDDEN" });
  }
  try {
    const { printers, defaultPrinter } = await listSystemPrinters();
    res.json({ ok:true, printers, defaultPrinter, platform: process.platform });
  } catch (err) {
    await appendError("auto-print/printers", err);
    res.json({ ok:false, printers:[], defaultPrinter:null, error: err?.message || "Druckerliste nicht verfügbar" });
  }
});

// Testdruck für eine Variante mit dem im Formular gewählten (noch nicht gespeicherten) Drucker
app.post("/api/protocol/auto-print-test", async (req, res) => {
  if (!User_hasRole(req?.user, "Admin")) {
    return res.status(403).json({ ok:false, error:"FORBIDDEN" });
  }
  try {
    const variant = req.body?.variant === "line" ? "line" : "pdf";
    const now = new Date();
    const testEntry = {
      nr: 0,
      datum: now.toLocaleDateString("de-AT"),
      zeit: now.toLocaleTimeString("de-AT", { hour: "2-digit", minute: "2-digit" }),
      anvon: "EINFO Testdruck",
      infoTyp: "Info",
      uebermittlungsart: { ein: true },
      information: "Testdruck – Umlaute: ÄÖÜ äöü ß. Wenn diese Zeile korrekt lesbar ist, passt der Drucker.",
    };
    if (variant === "line") {
      const printerName = sanitizePrinterName(req.body?.printer);
      const cols = sanitizeLineCols(req.body?.cols);
      const text = formatProtocolLines(testEntry, {
        channel: "Test", direction: "Eingang", nrLabel: "TEST", cols,
      });
      await sendRawText(text, { printerName });
      return res.json({ ok:true, message:`Testzeile an ${printerName} gesendet.` });
    }
    const printerName = sanitizePrinterName(req.body?.printer);
    const { fileName } = await renderAutoPrintPdf([testEntry], { since: now.getTime(), until: now.getTime(), scope: "interval" });
    await sendAutoPrintToPrinter(fileName, printerName);
    return res.json({ ok:true, message:`Test-PDF an ${printerName || "Standarddrucker"} gesendet.` });
  } catch (err) {
    await appendError("auto-print/test", err);
    res.status(400).json({ ok:false, error: err?.message || "Testdruck fehlgeschlagen" });
  }
});

app.get("/api/protocol/auto-print-config", async (req, res) => {
  if (!User_hasRole(req?.user, "Admin")) {
    return res.status(403).json({ ok:false, error:"FORBIDDEN" });
  }
  try{
    const cfg=await readAutoPrintCfg();
    {
      const cursor=await operationalDomain.snapshot((_s,r)=>r?.printCursor({mode:"auto"})??null);
      cfg.lastRunAt=cursor?.lastRunAt??null;
    }
    res.json({...cfg,lineLastRunAt:linePrintLastRunAt});
  }catch(e){res.status(503).json({ok:false,error:"auto_print_config_unavailable"});}
});

app.post("/api/protocol/auto-print-config", async (req, res) => {
  if (!User_hasRole(req?.user, "Admin")) {
    return res.status(403).json({ ok:false, error:"FORBIDDEN" });
  }
  try {
    const body = req.body || {};
    const update = {};
    if (body.enabled !== undefined) update.enabled = parseAutoPrintEnabled(body.enabled);
    if (body.intervalMinutes !== undefined) {
      const minutes = Number(body.intervalMinutes);
      if (!Number.isFinite(minutes) || minutes < AUTO_PRINT_MIN_INTERVAL_MINUTES) {
        return res.status(400).json({
          ok: false,
          error: `Intervall muss mindestens ${AUTO_PRINT_MIN_INTERVAL_MINUTES} Minute betragen.`,
        });
      }
      update.intervalMinutes = Math.floor(minutes);
    }
    if (body.entryScope !== undefined) {
      update.entryScope = parseAutoPrintScope(body.entryScope);
    }
    // Variante 1: Drucker für den PDF-Sammeldruck
    if (body.printer !== undefined) update.printer = sanitizePrinterName(body.printer);
    // Variante 2: Zeilendruck
    if (body.lineEnabled !== undefined) update.lineEnabled = parseAutoPrintEnabled(body.lineEnabled);
    if (body.linePrinter !== undefined) update.linePrinter = sanitizePrinterName(body.linePrinter);
    if (body.lineCols !== undefined) update.lineCols = sanitizeLineCols(body.lineCols);
    if (body.linePollSec !== undefined) update.linePollSec = sanitizeLinePollSec(body.linePollSec);

    const before = await readAutoPrintCfg();
    if (update.enabled === true && !before.enabled) {
      update.lastRunAt = Date.now();
    } else if (update.enabled === false) {
      update.lastRunAt = null;
    }
    const lineWillBeEnabled = update.lineEnabled ?? before.lineEnabled;
    const linePrinterAfter = update.linePrinter ?? before.linePrinter;
    if (lineWillBeEnabled && !linePrinterAfter) {
      return res.status(400).json({ ok:false, error:"Für den Zeilendruck muss ein Drucker ausgewählt werden." });
    }
    if (update.lineEnabled === false) {
      linePrintLastRunAt = null;
    }
    if(update.enabled===true&&!before.enabled||update.lineEnabled===true&&!before.lineEnabled){
      const state=await operationalDomain.lifecycle.read(),scope=scopeOf(state);
      if(!operationalClosed(state))await operationalDomain.atomic({scope},async tx=>{
        const entries=await tx.protocol.list();
        const lastNr=entries.reduce((max,item)=>Math.max(max,item.gz),0);
        for(const mode of ["auto","line"]){
          if(mode==="auto"?update.enabled===true&&!before.enabled:update.lineEnabled===true&&!before.lineEnabled)
            await tx.protocol.advancePrintCursor({mode,lastNr,lastRunAt:Date.now(),actor:scheduledPrintActor});
        }
      });
    }
    const next = await writeAutoPrintCfg(update,req.user?.id);
    next.lastRunAt=(await operationalDomain.snapshot((_s,r)=>r?.printCursor({mode:"auto"})??null))?.lastRunAt??null;
    await startAutoPrintTimer();
    await startLinePrintTimer();
    res.json({ ...next, lineLastRunAt: linePrintLastRunAt });
  } catch (err) {
    await appendError("auto-print/config", err);
    if(err?.code==="EINFO_DATABASE_UNAVAILABLE")return res.status(503).json({ok:false,error:"auto_print_config_unavailable"});
    res.status(400).json({ ok:false, error: err?.message || "Speichern fehlgeschlagen" });
  }
});

async function triggerOnce(req,res){
  try{
    const scope=expectedScope(req);
    await operationalDomain.atomic({scope},async()=>{});
    const cfg = await readAutoCfg();
    const status = ffStatus();
    const fetcherBusy = status.running || status.starting || status.stopping || status.onceRunning;
    const shouldTriggerFetcherBeforeImport = !cfg.demoMode && !fetcherBusy;

    if (shouldTriggerFetcherBeforeImport) {
      const creds = await User_getGlobalFetcher();
      if (!creds?.creds?.username || !creds?.creds?.password) {
        return res.status(400).json({ ok:false, error:"Keine globalen Fetcher-Zugangsdaten hinterlegt" });
      }

      try {
        const pollMs = resolveAutoIntervalMs(cfg.intervalSec);
        const run=await ffRunOnce({
          username: creds.creds.username,
          password: creds.creds.password,
          pollIntervalMs: pollMs,coreFetcher:true,expectedScope:scope,
        });
        markActivity("fetcher:run-once");
        return res.json({...run.result,file:AUTO_DEFAULT_FILENAME});
      } catch (err) {
        await appendError("triggerOnce/fetcher-once", err);
        return res.status(500).json({ ok:false, error: err.message || "Fetcher konnte nicht gestartet werden" });
      }
    }

    if(!cfg.demoMode){
      // The active worker already writes its feed to Core; do not replay a
      // staging file or report other users' new cards as this import's cards.
      return res.json({ok:true,created:0,createdIds:[],updated:0,skipped:0,alreadyRunning:true,file:AUTO_DEFAULT_FILENAME});
    }
    const r = await importFromFileOnce(cfg.filename,scope);
    if(!r.ok) return res.status(400).json(r);
    markActivity("import:manual");
    res.json(r);
  }catch(e){
    await appendError("triggerOnce", e);
    if(e?.code==="EINFO_DATABASE_UNAVAILABLE")return res.status(503).json({ok:false,error:"auto_import_config_unavailable"});
    res.status(e.status||400).json({ ok:false, error:e.message||"Fehler beim Import" });
  }
}
app.post("/api/import/trigger", triggerOnce);
app.get ("/api/import/trigger",  triggerOnce);

// Zusammengefasster Status für UI
app.get("/api/ff/status", (req, res) => {
  res.set("Cache-Control", "no-store");
  const s = ffStatus();
  const user = req.user ? { id:req.user.id, username:req.user.username, role:req.user.role, roles:req.user.roles || [] } : null;
  res.json({ loggedIn: !!req.user, user, ...s });
});

// Kompatible Ersatz-Route: pro-User Fetcher-Creds (statt alter Datei)
app.get("/api/ff/creds", async (_req,res)=>{
  const has = await User_hasGlobalFetcher().catch(()=>false);
  res.json({ has, scope:"global" });
});
app.post("/api/ff/creds",User_requireAdmin,async (req,res)=>{
  try{
    const { username, password } = req.body||{};
    if(!username||!password) return res.status(400).json({ ok:false, error:"username/password erforderlich" });
    const result=await User_setGlobalFetcher({username,password},req.user.id);
    res.json({ok:true,updatedAt:result.updatedAt});
  }catch(e){
    await appendError("ff/creds/save", e);
    res.status(400).json({ ok:false, error:e.message||"Speichern fehlgeschlagen" });
  }
});

// Fetcher-Status (Details)
app.get("/api/ff/status/details", (_req,res)=>{ res.json(ffStatus()); });

// Fetcher starten – nutzt die in req.user hinterlegten Zugangsdaten
// Shared by the admin route and the KI benchmark, which restarts a fetcher it
// stopped for a run. Preconditions are unchanged (auto import, no demo mode).
async function startConfiguredFetcher(){
  const cfg = await readAutoCfg();
  if (!cfg.enabled) throw Object.assign(new Error("Auto-Import ist deaktiviert"),{httpStatus:403});
  if (cfg.demoMode) throw Object.assign(new Error("Demomodus aktiv – Fetcher darf nicht gestartet werden"),{httpStatus:403});
  const it = await User_getGlobalFetcher();
  if (!it?.creds?.username || !it?.creds?.password)
    throw Object.assign(new Error("Keine globalen Fetcher-Zugangsdaten hinterlegt"),{httpStatus:400});
  const st = await ffStart({
    username: it.creds.username,
    password: it.creds.password,
    pollIntervalMs: resolveAutoIntervalMs(cfg.intervalSec),coreFetcher:true
  });
  markActivity("ff/start");
  importLastLoadedAt = null;
  importLastFile     = AUTO_DEFAULT_FILENAME;
  autoNextAt         = null;
  return st;
}

app.post("/api/ff/start", async (_req,res)=>{
  try{
    const st = await startConfiguredFetcher();
    res.json({ ok:true, status:st });
  } catch (e) {
    if (e?.httpStatus) return res.status(e.httpStatus).json({ ok:false, error:e.message });
    await appendError("ff/start", e);
    if(e?.code==="EINFO_DATABASE_UNAVAILABLE")return res.status(503).json({ok:false,error:"auto_import_config_unavailable"});
    res.status(500).json({ ok:false, error:String(e?.message || "Fehler beim Starten") });
  }
});

// Fetcher stoppen
app.post("/api/ff/stop", (_req,res)=>{
  try{ const r=ffStop(); res.json({ ok:true, ...r }); }
  catch(e){ appendError("ff/stop", e); throw e; }
});

// ===================================================================
// =                                PDF                               =
// ===================================================================
app.get("/api/export/pdf", async (_req,res)=>{
  const includeDeployment=await hasPersonnelViewPermission(_req.user);
  const snapshot=await operationalDomain.snapshot(async(_s,r)=>({board:await r.board(),vehicles:(await r.resourceView({includeDeployment})).vehicles}));
  const board=snapshot.board;
  const vmap=vehiclesByIdMap(snapshot.vehicles);

  res.setHeader("Content-Type","application/pdf");
  res.setHeader("Content-Disposition",`inline; filename="einsatz_${tsFile()}.pdf"`);

  const doc=new PDFDocument({ autoFirstPage:false, margin:36 }); doc.pipe(res);
  const titles={ "neu":"Neu", "in-bearbeitung":"In Bearbeitung", "erledigt":"Erledigt" };
  const cardUnitCount=(c,k)=> k==="erledigt" ? (c.everVehicles||[]).length : (c.assignedVehicles||[]).length;
  const cardPersonCount=(c,k)=> k==="erledigt" ? (Number.isFinite(c.everPersonnel)?c.everPersonnel:0)
      : (Number.isFinite(c?.manualPersonnel)?c.manualPersonnel:(c.assignedVehicles||[]).reduce((s,id)=>s+(vmap.get(id)?.mannschaft??0),0));
  const ascii=s=>String(s||"").normalize("NFKD").replace(/[^\x20-\x7E]/g,"");

  function writeCard(c,k,w){
    doc.font("Helvetica-Bold").fontSize(10).text(ascii(c.content||"(ohne Titel)"),{width:w});
    doc.font("Helvetica").fontSize(9);
    const parts=[`Fzg: ${cardUnitCount(c,k)}`,`Pers.: ${cardPersonCount(c,k)}`];
    if(c.ort) parts.push(`Ort: ${ascii(c.ort)}`); if(c.typ) parts.push(`Typ: ${ascii(c.typ)}`);
    parts.push(`Erst.: ${fmt24(c.createdAt)}  |  Seit: ${fmt24(c.statusSince)}`);
    doc.text(parts.join("  |  "),{width:w});
    const ids = k==="erledigt" ? (c.everVehicles||[]) : (c.assignedVehicles||[]);
    if(ids.length){
      const labelStore = c.everVehicleLabels || {};
      const entries = ids.map(id => {const since=k==="erledigt"?null:vmap.get(id)?.deployedSince;return formatVehicleDisplayById(id,vmap,labelStore)+(since?" (Im Einsatz seit "+new Date(since).toLocaleString("de-AT",{timeZone:"Europe/Vienna"})+")":"");});
      doc.moveDown(0.1);
      doc.text(`Einheiten: ${entries.join(", ")}`,{width:w});
    }
    doc.moveDown(0.35);
  }
  function addPage(key){
    const items=board.columns[key]?.items||[];
    doc.addPage();
    doc.font("Helvetica-Bold").fontSize(14).text(`Einsatzstellen – ${titles[key]}`);
    doc.fontSize(9).fillColor("#555").text(`Stand: ${tsHuman()}`); doc.moveDown(0.3);
    doc.fillColor("#000").font("Helvetica").fontSize(10).text(`⬛ ${items.length}`); doc.moveDown(0.4);
    if(items.length===0){ doc.fontSize(10).fillColor("#444").text("— keine Einträge —"); doc.fillColor("#000"); return; }

    const mL=doc.page.margins.left, mR=doc.page.margins.right;
    const W=doc.page.width-mL-mR, gutter=16, colW=Math.floor((W-gutter)/2);
    let col=0, yTop=doc.y;
    const nextCol=()=>{ col=(col+1)%2; if(col===0){ doc.addPage(); yTop=doc.y; } doc.x=mL+(col===0?0:colW+gutter); doc.y=yTop; };
    doc.x=mL; doc.y=yTop;

    for(const c of items){
      const y0=doc.y;
      writeCard(c,key,colW);
      if(doc.y>doc.page.height-doc.page.margins.bottom-24){ doc.y=y0; nextCol(); writeCard(c,key,colW); }
    }
  }
  for(const k of ["neu","in-bearbeitung","erledigt"]) addPage(k);
  doc.end();
});

// ===================================================================
// =                             STATICS                              =
// ===================================================================
app.get("/Hilfe.pdf", async (_req,res)=>{
  const a=path.join(DATA_DIR,"Hilfe.pdf"); try{ await fs.access(a); return res.sendFile(a); }catch{}
  const b=path.join(DIST_DIR,"Hilfe.pdf"); try{ await fs.access(b); return res.sendFile(b); }catch{}
  res.status(404).send("Hilfe.pdf nicht gefunden");
});
app.get("/status", (_req,res)=>res.sendFile(path.join(DIST_DIR,"index.html")));

app.use(createIncidentUploadsRoutes({domain:operationalDomain,onCommitted:onCoreCommitted}));

// Generischer Tile-Caching-Proxy (offline-fähig, für MapModal + Lagekarte)
app.use("/api/tileproxy", createTileProxyRouter());

// Generischer Asset-Caching-Proxy (offline-fähig, Whitelist-gesichert)
app.use("/api/assetproxy", createAssetProxyRouter());

// ESAS-WMS (wms-board.mjs, Port 8090) same-origin über den Hauptserver bereitstellen.
// So braucht die Lagekarte keinen offenen Port 8090, kein CORS, kein Mixed-Content.
const WMS_UPSTREAM = process.env.WMS_BASE_URL || `http://127.0.0.1:${process.env.WMS_PORT || 8090}`;
app.get("/api/wms", async (req, res) => {
  try {
    const qIdx = req.originalUrl.indexOf("?");
    const qs = qIdx >= 0 ? req.originalUrl.slice(qIdx) : "";
    // DoS-Schutz: wms-board erzeugt ein Canvas in WIDTH x HEIGHT ohne Obergrenze.
    // /api/wms ist login-frei, daher hier begrenzen (Leaflet fordert 256er-Kacheln).
    const WMS_MAX_DIM = 2048;
    const wmsParams = new URLSearchParams(qs);
    for (const key of ["WIDTH", "HEIGHT", "width", "height"]) {
      const v = wmsParams.get(key);
      if (v != null) {
        const n = parseInt(v, 10);
        if (!Number.isFinite(n) || n < 1 || n > WMS_MAX_DIM) {
          return res.status(400).json({ ok: false, error: `Ungültige ${key} (1..${WMS_MAX_DIM})` });
        }
      }
    }
    const upstream = await fetch(`${WMS_UPSTREAM}/wms${qs}`,{signal:AbortSignal.timeout(30000)});
    res.status(upstream.status);
    const ct = upstream.headers.get("content-type");
    if (ct) res.set("Content-Type", ct);
    res.set("Cache-Control", "no-store");
    res.send(Buffer.from(await upstream.arrayBuffer()));
  } catch (err) {
    res.status(502).json({ ok: false, error: "ESAS-WMS nicht erreichbar: " + err.message });
  }
});

// Markerinformationen sind nur angemeldet abrufbar; der öffentliche WMS bleibt ein Bilddienst.
app.get("/api/lagekarte/markers", User_requireAuth, async (_req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    res.json({ markers: await loadWmsBoardFeatures({readSnapshot:readWmsBoardSnapshot}) });
  } catch (err) {
    console.error("[Lagekarte] Markerinformationen:", err.message);
    res.status(500).json({ error: "Markerinformationen nicht verfügbar" });
  }
});

// Automatischer Lagekarte-Export: EINE feste Datei wird überschrieben.
// Vom injizierten Skript aufgerufen; Server + Client am selben Rechner.
app.post("/api/lagekarte/export", express.raw({ type: "*/*", limit: "25mb" }), async (req, res) => {
  try {
    const buf = req.body;
    if (!buf || !buf.length) return res.status(400).json({ ok: false, error: "Leerer Export-Inhalt" });
    const ext = String(req.query.ext || "dat").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "dat";
    // Nur echte Kartendaten dürfen die (einzige) Sicherung überschreiben
    const check = validateLagekarteExport(buf, ext);
    if (!check.ok) {
      console.warn(`[Lagekarte] Export abgelehnt: ${check.error}`);
      return res.status(422).json({ ok: false, error: check.error });
    }
    // Atomar schreiben; die bisherige Sicherung bleibt als lagekarte_vorher.<ext> erhalten.
    const fileName = await storeLagekarteExport(path.join(DATA_DIR, "lage_export"), ext, buf);
    console.log(`[Lagekarte] Export überschrieben: ${fileName} (${buf.length} B)`);
    res.json({ ok: true, file: fileName, bytes: buf.length });
  } catch (err) {
    // File system errors contain the data path; keep them in the server log only.
    console.error("[Lagekarte] Export fehlgeschlagen:", errorCode(err));
    res.status(500).json({ ok: false, error: publicErrorMessage(err) });
  }
});

// Aktuelle Lagekarte-Export-Datei herunterladen (neueste lagekarte_aktuell.*)
app.get("/api/lagekarte/export", async (req, res) => {
  try {
    const dir = path.join(DATA_DIR, "lage_export");
    let files;
    try { files = await fs.readdir(dir); } catch { files = []; }
    // Nur fertige Sicherungen (keine .tmp-Dateien eines laufenden atomaren Schreibvorgangs)
    const matches = files.filter((f) => /^lagekarte_aktuell\.[a-z0-9]{1,8}$/.test(f));
    if (!matches.length) return res.status(404).json({ ok: false, error: "Noch kein Export vorhanden" });
    let newest = null, newestMs = -1;
    for (const f of matches) {
      const st = await fs.stat(path.join(dir, f)).catch(() => null);
      if (st && st.mtimeMs > newestMs) { newestMs = st.mtimeMs; newest = f; }
    }
    res.set("Content-Disposition", `attachment; filename="${newest}"`);
    res.set("Cache-Control", "no-store");
    res.sendFile(path.join(dir, newest));
  } catch (err) {
    console.error("[Lagekarte] Download fehlgeschlagen:", errorCode(err));
    res.status(500).json({ ok: false, error: publicErrorMessage(err) });
  }
});

// ---- Static + SPA-Fallback -------------------------------------------
app.use(express.static(PUBLIC_DIR));
app.use(express.static(DIST_DIR));

app.get("*", (req, res, next) => {
  const isApi = req.path.startsWith("/api/");
  const looksLikeFile = /\.[a-zA-Z0-9]{2,8}$/.test(req.path);
  const isDjiLive = req.path === "/dji-live" || req.path.startsWith("/dji-live/");
  if (isDjiLive) {
    return res.status(404).send("Not Found");
  }
  if (!isApi && !looksLikeFile) {
    return res.sendFile(path.join(DIST_DIR, "index.html"));
  }
  next();
});

// ===================================================================
// =                      ZENTRALE FEHLER-MIDDLEWARE                  =
// ===================================================================


// ===================================================================
// =                             STARTUP                              =
// ===================================================================
process.on("uncaughtException", (err) => {
  console.error("[FATAL] uncaughtException", err);
  process.exit(1); // Zustand nicht weiterverwenden; systemd übernimmt Neustart.
});
process.on("unhandledRejection", async (reason)=>{
  const err = reason instanceof Error ? reason : new Error(String(reason));
  await appendError("unhandledRejection", err);
  console.error(reason);
});

// Prepare the SQL workspace before accepting requests or starting periodic jobs.
if(!restoreGate.active){
  const state=await operationalDomain.lifecycle.read();
  if(!state.scenario_id)await operationalDomain.lifecycle.prepareNormal({id:"normal_"+crypto.randomUUID(),title:"Normalbetrieb",stab:"BFKDO",
    actor:{id:"system:startup",label:"System"},templates:await configCatalogs.unitTemplates()});
  await reconcileCoreTemplates();
}
httpServer.listen(PORT, process.env.EINFO_RECOVERY_LOOPBACK==="1"?"127.0.0.1":undefined, async ()=>{
  console.log(`[kanban] Server auf http://localhost:${PORT}`);
  // Beim Start IMMER Auto-Import deaktivieren (Sicherheits-Default)
  clearAutoTimer(); autoNextAt = null;
  try { await ffStop(); } catch {}
  try {await writeAutoCfg({enabled:false},"system:startup");}
  catch(e){await appendError("startup:autoimport-disabled",e);}
  markActivity("startup:autoimport-disabled");
  console.log("[auto-import] beim Start automatisch deaktiviert");
  await startAutoPrintTimer();
  await startLinePrintTimer();
  await startMailScheduleTimer({ immediate: true });
  await startApiScheduleTimer({ immediate: true });
  // Benchmark runs for which ESAS restarted itself continue here.
  await exerciseRuntime?.resume().catch(error=>console.warn("[ki-benchmark] Fortsetzung nicht möglich:",error?.code||error?.name));
});

// Routen aus Aufgaben-Board


 // Admin-Maintenance: DATA_DIR an Routes durchreichen (synchron zu server.js)
 process.env.DATA_DIR = DATA_DIR;
import createAdminMaintenanceRoutes from "./routes/userAdminMaintenanceRoutes.js";
app.use(
  "/api/user/admin",
  User_requireAdmin,
  createAdminMaintenanceRoutes({
    baseDir: DATA_DIR,
    domain:operationalDomain,
  })
);

// Automatische Sicherung + Rücksicherung (Admin) – siehe services/backupService.js
import { createBackupService } from "./services/backupService.js";
import { User_invalidateAllSessions } from "./User_auth.mjs";
import { User_lockMaster } from "./User_store.mjs";
import createAdminBackupRoutes from "./routes/adminBackupRoutes.js";
import {createBackupJournalExport,createArchiveJournalExport} from "./utils/backupJournalExport.mjs";
import { closePostgresPoolsAndCaches, resumePostgresPools } from "./services/postgresRestoreMaintenance.js";

// Restore the actual timer configuration without dispatching work inside
// maintenance. Strict initialization must not silently schedule a retry and
// announce a successful restore while services are not yet initialized.
async function restartConfigTimers({strict=false}={}){
  const policy={retry:!strict};
  linePrintLastRunAt=null;
  for(const [label,fn] of [
    ["auto-import",()=>startAutoTimer()],
    ["auto-print",()=>startAutoPrintTimer({immediate:false},policy)],
    ["line-print",()=>startLinePrintTimer({immediate:false},policy)],
    ["mail-schedule",()=>startMailScheduleTimer({immediate:false})],
    ["api-schedule",()=>startApiScheduleTimer({immediate:false})],
    ["ai-analysis",()=>syncAiAnalysisLoop()],
  ]){
    try{await fn();}
    catch(e){if(strict)throw e;console.warn(`[backup] Neustart ${label}:`,e?.message);}
  }
}

const databaseQuiesce = {
  get active() { return restoreGate.active; },
  get disconnected() { return restoreGate.disconnected; },
  async enter() {
    await restoreGate.enter(15000);
    try {
      assertRestoreProcessesStopped(operationalProcesses());
      if(process.env.EINFO_EXTERNAL_WRITERS === "1") throw Object.assign(new Error("Externe Schreiber vor Rücksicherung stoppen."),{status:409});
      {
        const status=projectStabStatus(await operationalDomain.lifecycle.read());
        if(status.active!==false)throw Object.assign(Error("Stabsbetrieb hat Vorrang"),{status:409});
        maintenanceCoreStatus=Object.freeze(status);
      }
      await maintenanceDiagnostics.capture();
    } catch(e) { maintenanceCoreStatus=null;maintenanceDiagnostics.clear(); restoreGate.leave(); throw e; }
    // Drain is complete. End every in-process pool; no new jobs or HTTP calls
    // can enter until the gate is released.
    try {
      await closePostgresPoolsAndCaches();
    } catch {
      maintenanceCoreStatus=null;
      await databaseJournal({phase:"pool-close"}).catch(()=>{});
      throw Object.assign(new Error("PostgreSQL-Pools konnten nicht sicher geschlossen werden. Wartungsmodus bleibt aktiv."),{status:503,maintenanceRequired:true});
    }
  },
  async verify(role) {
    if(role==="core"||role==="config"){
      // Core leases are ephemeral. A restored snapshot can contain leases
      // from already-revoked or absent sessions; Config restore invalidates
      // every session. Reopen verified pools with the gate still closed.
      await resumePostgresPools();
      await assertNoPersistedMaintenance(exclusiveMaintenanceRepository);
      await operationalDomain.clearRestoredProtocolLocks();
    }
    if(role==="config"){
      // Restored session tokens must never revive. Reopen verified pools with
      // the application gate still closed before invalidating sessions.
      User_lockMaster();
      invalidateRequestData();
      await User_invalidateAllSessions();
      await mailboxService.reload({force:true});
      filesService.invalidate();
      await textInputService.loadConfig();
      await restartConfigTimers({strict:true});
      maintenanceDiagnostics.clear();
      io.disconnectSockets(true);
    }
  },
  async leave(beforeRelease) {
    await resumePostgresPools();
    await assertNoPersistedMaintenance(exclusiveMaintenanceRepository);
    maintenanceCoreStatus=null;
    invalidateVehiclesCache();markCoreTemplatesDirty();
    await mailboxService.reload({force:true});maintenanceDiagnostics.clear();
    await protocolSessionLocks.flush();
    await beforeRelease?.();restoreGate.leave();
  },
};

const backupService = createBackupService({
  dataDir: DATA_DIR,
  coreMode:true,
  audit:createDatabaseAudit(DATA_DIR),
  maintenance:()=>restoreGate.active,
  quiesce: {
    enter: async () => {
      await restoreGate.enter(15000);
      try {
        assertRestoreProcessesStopped(operationalProcesses());
        if (process.env.EINFO_EXTERNAL_WRITERS === "1") throw Object.assign(new Error("Externe Schreiber müssen vor Rücksicherung gestoppt und EINFO_EXTERNAL_WRITERS für das Wartungsfenster deaktiviert werden"),{status:409});
        await maintenanceDiagnostics.capture();
      } catch(e) { maintenanceDiagnostics.clear(); restoreGate.leave(); throw e; }
    },
    leave: async () => {
      maintenanceDiagnostics.clear();
      try{await protocolSessionLocks.flush();}finally{restoreGate.leave();}
    },
  },
  onRestored: async ({ files = [] } = {}) => {

    if (typeof invalidateVehiclesCache === "function") invalidateVehiclesCache();

    // Mail-Konfiguration (SMTP/IMAP) liegt im Speicher-Cache -> neu einlesen
    // Postfächer (Zugangsdaten, Abruf) und Dateiablage (Ersteller-Infos) aus dem wiederhergestellten Stand (Codex-Review #830)
    try { await mailboxService.reload({force:true}); } catch (e) { console.warn("[backup] mailbox reload:", e?.message); }
    try { filesService.invalidate(); } catch (e) { console.warn("[backup] files invalidate:", e?.message); }
    // Texteingabe-Schalter (Wortvorschläge/Rechtschreibung) liegen im Speicher -> neu einlesen.
    // textInputService wird weiter unten angelegt; eine Rücksicherung ist erst nach dem Serverstart möglich.
    try { await textInputService.loadConfig(); } catch (e) { console.warn("[backup] textInput loadConfig:", e?.message); }
    await restartConfigTimers();
  },
});
app.use("/api/admin/backup", createAdminBackupRoutes({ service: backupService, databaseQuiesce, databaseJournal, dataDir:DATA_DIR,
  exportJournals:createBackupJournalExport({dataDir:DATA_DIR,etb:etbAutomation,domain:operationalDomain}),
  exportArchiveJournals:createArchiveJournalExport({dataDir:DATA_DIR,etb:etbAutomation,domain:operationalDomain}) }));
if (!databaseRecoveryRequired && process.env.BACKUP_AUTO !== "off") backupService.start();

// Admin-Filtering: Hybrid-Filtersystem (Regeln + Context-Fingerprint + Lernen)
import adminFilteringRouter from "./routes/admin_filtering.js";
app.use("/api/admin/filtering-rules",User_requireAuth,adminFilteringRouter);

// PostGIS (Geo-Pipeline) Admin-Konfiguration
import createAdminPostgisRoutes from "./routes/adminPostgis.js";
app.use("/api/admin/postgis", createAdminPostgisRoutes({ dataDir: DATA_DIR, serverRoot: ROOT }));

// UI-Theme-Konfiguration (Farben, Watermark)
import uiThemeRouter from "./routes/ui_theme.js";
app.use("/api/ui-theme", User_requireAuth, uiThemeRouter);

// Thesaurus / Textbausteine fuer Texteingaben
import createThesaurusRouter from "./routes/thesaurus.js";
app.use("/api/thesaurus", User_requireAuth, createThesaurusRouter({onChanged:()=>emitPrivateSocket("thesaurus:changed",{},()=>true)}));

// Zentrale Dateiablage (alle Rollen sehen alle Dokumente)
import { createFilesService } from "./services/filesService.js";
import { createFilesRoutes } from "./routes/filesRoutes.js";
const filesService = createFilesService({
  dataDir: DATA_DIR, emit: (event, data) => {
    // Bei Freigabeänderung nur ein neutrales Signal: auch entzogene Rechte müssen UI-seitig aktualisiert werden.
    if (data?.aclChanged) emitPrivateSocket(event, { refresh: true }, () => true);
    else emitPrivateSocket(event, data, user => filesService.canNotify(user, data?.path));
  }, hasRole: User_hasRole,

});
app.use("/api/files", User_requireAuth, createFilesRoutes({ service: filesService }));

// Meldezettel-Scan (eSCL-Netzwerkscanner, Passmarken + QR-Code, Scan-Eingang der Meldestelle)
import { createScanRoutes, createAdminScanRoutes, isMeldestelle } from "./routes/scanRoutes.mjs";
import { createScanService } from "./services/scan/scanService.mjs";
import { createScanInbox } from "./services/scan/scanInbox.mjs";
import { scanLayoutStore, measureBlankLayout, SCAN_DIR } from "./services/scan/scanSheets.mjs";
import { createScanConfigStore } from "./utils/scanConfig.mjs";
import { createScanAi } from "./services/scan/scanAi.mjs";
import { withProtocolPdfPage } from "./printRoutes.js";
import { scopeOf as operationalScopeOf } from "./routes/operationalHttp.mjs";
const scanConfigStore = createScanConfigStore();
const scanAi = createScanAi({
  report: fields => technicalLog("server", "scan-ai", fields),
  loadTaskConfig: async () => selectTaskConfig(normalizeTaskConfig(await llmTaskStore.get()), "scan"),
  localBaseUrl: (process.env.LLM_BASE_URL || "http://127.0.0.1:11434").replace(/\/+$/, ""),
});
const scanService = createScanService({
  beginScan: () => restoreGate.begin("scan"),
  configStore: scanConfigStore,
  inbox: createScanInbox({ dir: path.join(SCAN_DIR, "inbox") }),
  layoutStore: scanLayoutStore(),
  getScope: () => operationalDomain.snapshot(async (state) => (state ? operationalScopeOf(state) : null), { readOnly: true }),
  readEntry: (nr) => operationalDomain.snapshot(async (state, read) => {
    if (!state || !read) return null;
    try { return await read.protocolEntry({ nr }); } catch (err) { if (err?.status === 404 || err?.message === "NOT_FOUND") return null; throw err; }
  }, { readOnly: true }),
  measureBlank: () => measureBlankLayout(withProtocolPdfPage),
  files: filesService,
  emit: () => emitPrivateSocket("scan:inbox", { changed: true }, (user) => isMeldestelle(user)),
  // Handschrift mit KI: Aufgabe „scan“ (Modell + Ollama-Server aus der KI-Modell-Verwaltung)
  ai: scanAi,
});
// GPU-Vorrang für den Scan: der Chatbot fragt vor jeder KI-Anfrage, ob Scan-Aufträge laufen (nur lokal + Token)
app.get("/api/internal/scan-ai-status", async (req, res) => {
  if (!isWorkerConfigRequest(req, process.env.EINFO_INTERNAL_SERVICE_TOKEN)) return res.status(401).json({ ok: false, error: "UNAUTHORIZED" });
  res.set("Cache-Control", "no-store");
  res.json({ ok: true, ...(await scanAi.status()) });
});
app.use("/api/scan", User_requireAuth, createScanRoutes({ service: scanService }));
app.use("/api/admin/scanner", User_requireAuth, createAdminScanRoutes({ service: scanService, configStore: scanConfigStore, requireAdmin: User_requireAdmin }));

// E-Mail-Postfächer (Dienst oben bei der Anmeldung angelegt)
app.use("/api/mailbox", User_requireAuth, createMailboxRoutes({ service: mailboxService, files: filesService }));
app.use("/api/admin/mailbox", User_requireAuth, createAdminMailboxRoutes({ service: mailboxService }));
if(!restoreGate.active)mailboxService.start().catch((e) => console.warn("[mailbox] Start fehlgeschlagen:", e.message));

// Texteingabe-Hilfen: Wortvorschläge (österreichische Wortliste) + Rechtschreibprüfung, im Adminpanel schaltbar
import { createTextInputService, createTextInputRoutes, createAdminTextInputRoutes } from "./routes/textInputRoutes.js";
import { createAdminPrintCopiesRoutes } from "./routes/printCopiesRoutes.js";
const textInputService = createTextInputService({ confDir: path.join(DATA_DIR, "conf") });
await textInputService.loadConfig().catch(err=>console.warn("[textinput] Config nicht verfügbar:",err.message));
app.use("/api/textinput", User_requireAuth, createTextInputRoutes({ service: textInputService }));
app.use("/api/admin/textinput", User_requireAuth, createAdminTextInputRoutes({ service: textInputService }));
// Protokolldruck: Druckanzahl automatisch (je Empfänger) oder fix – Adminpanel
app.use("/api/admin/print-copies", User_requireAuth, createAdminPrintCopiesRoutes());

// Spracheingabe: Browser-Erkennung + Whisper-Dienst (whisper.cpp), pro Rolle im Adminpanel konfigurierbar
import { createWhisperService } from "./whisperService.js";
import { createSpeechRoutes, createAdminSpeechRoutes } from "./routes/speechRoutes.js";
import { createAudioFileService } from "./audioFileService.js";
const speechService = createWhisperService();
// Configuration may start a slow model load; do not delay HTTP startup.
speechService.loadConfig().catch(e=>console.warn("[speech] Config nicht verfügbar:",e.message));
const audioFileService = createAudioFileService({ whisper: speechService, getConfig: () => speechService.getConfig() });
process.once("exit", () => speechService.killSync());
app.use("/api/speech", User_requireAuth, createSpeechRoutes({ service: speechService, files: audioFileService }));
app.use("/api/admin/speech", User_requireAuth, createAdminSpeechRoutes({ service: speechService, files: audioFileService }));
app.use("/api/contacts", User_requireAuth, createContactsRouter());
// Einzugsgebiete (INSPIRE, PostGIS) – GeoJSON für Lagekarte; unabhängig von der KI
app.use("/api/hydro", User_requireAuth, createHydroRoutes({ dataDir: DATA_DIR }));
// Wetter (GeoSphere Austria) – Layer in der Lagekarte + Daten für die KI; Konfiguration: Config-Datenbank (Modul weather)
app.use("/api/weather", User_requireAuth, createWeatherRoutes({ dataDir: DATA_DIR, readOperationalBoard, requireAdmin: User_requireAdmin, runBackground: fn=>restoreGate.run(fn,"weather") }));
app.use("/api/pegel", User_requireAuth, createPegelRoutes({ dataDir: DATA_DIR, requireAdmin: User_requireAdmin, runBackground: fn=>restoreGate.run(fn,"pegel") })); // Pegel
app.use("/api/lagekarte/start", User_requireAuth, createLagekarteStartRoutes({ readOperationalBoard, requireAdmin: User_requireAdmin })); // Lagekarte: Startansicht

// Fehler-Middleware zuletzt, auch für die später eingebundenen Router.
app.use(async (err, req, res, next) => {
  if (res.headersSent) return next(err);
  try { await appendError(`${req.method} ${req.url}`, err, { code: err?.code || "" }); } catch {}
  const status = Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599 ? err.status : 500;
  res.status(status).json({ ok: false, error: status === 500 ? "Interner Serverfehler" : String(err.message || "Fehler") });
});
