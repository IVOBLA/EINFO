import {aiAnalysisConfigStore} from "./services/aiAnalysisConfigStore.mjs";
import {workerConfigStore} from "./services/workerConfigStore.mjs";
import {normalizeGroupNameForAlert,extractAlertedGroupsFromItem,mapIncomingItemToCardFields,applyIncomingFieldsToCard} from "./utils/fetcherInput.mjs";
import {isWorkerConfigRequest} from "./utils/workerConfig.mjs";
import { publishDeployRuntimeIdentity } from "./utils/deployRuntimeGuard.mjs";
import {createDatabaseAudit} from "./services/databaseAudit.mjs";
import {monitorBackupPressure,handleCoreBackupStatus,configureCoreBackupStatus} from "./services/backupPressure.mjs";
import "./utils/loadEnv.mjs";
import { installTechnicalConsole, technicalHttpErrors, technicalLog } from "./utils/technicalLogger.mjs";
import { cardKind, isBrigadeVehicle, planAssignment } from "./utils/boardResources.mjs";
import express from "express";
import http from "http";
import https from "https";
import { Server as SocketIOServer } from "socket.io";
import compression from "compression";
import cors from "cors";
import crypto from "node:crypto";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import PDFDocument from "pdfkit";
import puppeteer from "puppeteer";
import protocolRouter,{userHasProtocolEditPermission,userHasAufgabenboardEditPermission,stabRoleCheck} from "./routes/protocol.js";
import {createOperationalCoreRoutes} from "./routes/operationalCoreRoutes.mjs";
import {createOperationalFetcher} from "./services/operationalFetcher.mjs";
import {expectedScope,scopeOf} from "./routes/operationalHttp.mjs";
import {createOperationalDomain} from "./services/operationalDomain.mjs";
import {readOperationalWmsSnapshot} from "./services/operationalWmsSnapshot.mjs";
import {projectStabStatus} from "./services/operationalScenarioProjection.mjs";
import {getDefaultDueOffsetMinutes} from "./utils/defaultDueOffset.mjs";
import {downloadJournal} from "./utils/journalDownloads.mjs";
import { businessFieldsForMail,subjectFromInformation } from "./utils/geschaeftsbuch.mjs";
import { withScenarioLifecycleLock } from "./utils/scenarioLifecycle.mjs";
import { createEtbService } from "./utils/einsatztagebuch.mjs";
import { withCoreDbClient, withConfigDbClient, coreTransaction, onConfigTableChanged } from "./db/runtime.mjs";
import {createRetryInitializer} from "./utils/retryInitializer.mjs";
import {createConfigModuleStore,getConfigModules} from "./services/configModuleStore.mjs";
import {operationalPolicy,resolveNearbyRadius,validateOperationalPolicy} from "./services/configOperationalPolicy.mjs";
import {authorizedWmsRequest,wmsToken} from "./utils/wmsCatalogClient.mjs";
import { configCatalogs } from "./services/configCatalogs.mjs";
import journalDownloadsRouter, { requireJournalPermission, etbRulesRouter } from "./routes/journalDownloads.js";
import attachPrintRoutes from "./printRoutes.js";
import attachIncidentPrintRoutes from "./routes/incidentPrintRoutes.js";
import aufgabenRoutes,{targetRoleOrSend,requireAufgabenEdit,userRoleFromReq} from "./routes/aufgabenRoutes.js";
import aufgabenFilesRoutes from "./routes/aufgabenFilesRoutes.js";
import incidentUploadsRoutes,{createIncidentUploadsRoutes} from "./routes/incidentUploadsRoutes.js";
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
import { loadWmsBoardFeatures,readLegacyWmsSnapshot } from "./utils/wmsBoardFeatures.mjs";
import { validateLagekarteExport } from "./utils/lagekarteExport.mjs";
import { isMailConfigured, sendMail } from "./utils/mailClient.mjs";
import { getMailInboxConfig, evaluateConfiguredInbox } from "./utils/mailEvaluator.mjs";
import { appendCsvRow, formatAuditRow } from "./auditLog.mjs";
import { withBoardFiles, commitBoardPair, boardFileVersion } from "./utils/boardTransaction.mjs";
import createServerPrintRoutes from "./routes/serverPrintRoutes.js";
import { getProtocolCreatedAt, parseAutoPrintTimestamp } from "./utils/autoPrintHelpers.js";
import { listSystemPrinters, sanitizePrinterName } from "./utils/printerUtils.mjs";
import {
  printNewProtocolLines,
  resetLinePrintState,
  sendRawText,
  formatProtocolLines,
  sanitizeLineCols,
  sanitizeLinePollSec,
  LINE_COLS_DEFAULT,
  LINE_POLL_SEC_DEFAULT,
} from "./utils/linePrinter.mjs";
import { getLogDirCandidates } from "./utils/logDirectories.mjs";
import { DATA_ROOT } from "./utils/pdfPaths.mjs";
import {
  generateWeatherFileIfWarning,
  collectWarningDates,
  collectWarningDatesFromMails,
  isWeatherWarningToday,
  handleWeatherIncidentAndSvgForNewCard,
  getWeatherHookDiagnose,
} from "./utils/weatherWarning.mjs";
import {
  generateFeldkirchenSvg,
  deleteFeldkirchenSvg,
  invalidateFeldkirchenMapCache,
} from "./utils/generateFeldkirchenSvg.mjs";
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

import { appendHistoryEntriesToCsv,ensureCreateRowInCsv } from "./utils/protocolCsv.mjs";
import { readJsonArrayWithBackup, writeJsonWithBackup, withProtocolLock } from "./utils/atomicFile.mjs";
import { allocateNextNr } from "./utils/protocolNr.mjs";
import { ensureTaskForRole } from "./utils/tasksService.mjs";
import { fileMutex } from "./utils/fileMutex.mjs";
import { hasBoardEditPermission } from "./utils/boardPermissions.mjs";
import { readBoardStrict } from "./utils/boardRead.mjs";
import { asyncRoute, protectAsyncHandlers } from "./utils/asyncRoute.mjs";
import { createReentrantLock } from "./utils/reentrantLock.mjs";
import { assertRestoreProcessesStopped } from "./utils/restoreProcessGuard.mjs";
import {openRequestDataCache,cachedRequestData,invalidateRequestData} from "./utils/requestDataCache.mjs";
import { createRestoreGate, isRestoreReadOnlyStream, isRestoreDiagnostic } from "./utils/restoreGate.mjs";
import { writeRestoreJournal } from "./services/postgresRestoreJournal.js";
import { socketOriginAllowed, emitAuthorized, isInternalMapRequest, mapScheduleFetch } from "./utils/realtimeSecurity.mjs";

// 🔐 Neues User-Management
import { User_authMiddleware, User_createRouter, User_requireAuth, User_requireAdmin, User_hasRole, User_onSessionDestroyed, User_readSession, User_onlineRoleIds, User_isAnyRoleOnline, createMaintenanceDiagnostics } from "./User_auth.mjs";
import { User_setGlobalFetcher, User_getGlobalFetcher, User_hasGlobalFetcher } from "./User_store.mjs";

// Fetcher Runner
import { ffStart, ffStop, ffStatus, ffRunOnce } from "./ffRunner.js";
import { configureChatbotOperationalCore, syncAiAnalysisLoop, chatbotStatus, chatbotStatusWithHealth, isAiEnabled } from "./chatbotRunner.js";
import { createTileProxyRouter } from "./tileProxy.mjs";
import { createAssetProxyRouter } from "./assetProxy.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Vom Runner gestartete Chatbot-Prozesse erben dieses Geheimnis; externe Dienste explizit konfigurieren.
process.env.EINFO_INTERNAL_SERVICE_TOKEN ||= crypto.randomBytes(32).toString("hex");
installTechnicalConsole("server");
const app  = protectAsyncHandlers(express());
app.use(technicalHttpErrors("server"));
const withBoardLock = createReentrantLock(fn => withBoardFiles(BOARD_FILE, async recovered => {
  const version = await boardFileVersion(BOARD_FILE);
  if (recovered || version !== boardDiskVersion) invalidateBoardCache();
  try { return await fn(); }
  finally { boardDiskVersion = await boardFileVersion(BOARD_FILE).catch(() => null); }
}));
const restoreGate = createRestoreGate({onDrainTimeout:blockers=>{
  for(const op of blockers) technicalLog("restore","drain-timeout",{phase:"maintenance",tag:op.label,count:op.count,durationMs:op.durationMs});
}});
const maintenanceDiagnostics = createMaintenanceDiagnostics();
let maintenanceCoreStatus=null;
// Persist a recovery marker before any database connection/name change. A
// process crash cannot silently resume writes against an uncertain target.
const databaseRecoveryFile = path.join(DATA_ROOT, "conf", "postgres-restore-recovery.json");
let databaseRecoveryRequired = false;
try { await fs.access(databaseRecoveryFile); databaseRecoveryRequired = true; }
catch (e) { if (e.code !== "ENOENT") databaseRecoveryRequired = true; }
if (databaseRecoveryRequired) await restoreGate.enter();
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
  headersTimeout: 60000,
}, app);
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
const emitPrivateSocket = (event, data, allowed) => {
  void emitAuthorized(io.sockets.sockets.values(), event, data, {
    getSession: User_readSession, allowed,
  }).catch(err => console.warn("[socket] Versand fehlgeschlagen:", err?.message));
};
User_onSessionDestroyed((session) => {
  for (const socket of io.sockets.sockets.values()) {
    if(session.digest?socket.request.session?.digest===session.digest:socket.request.session?.userId===session.userId)socket.disconnect(true);
  }
});
const PORT = process.env.PORT || 4040;
const SECURE_COOKIES = process.env.KANBAN_COOKIE_SECURE === "1";

const ROOT      = path.join(__dirname);
const DATA_DIR  = DATA_ROOT;
// Temporary integration-test entry point, not a production configuration.
// Until every remaining background consumer is switched, the SQL test
// instance must reject all unconverted operations rather than use JSON.
const coreCutoverTest=process.env.EINFO_CORE_CUTOVER_TEST==="1";
if(coreCutoverTest&&process.env.NODE_ENV!=="test")throw Error("Core-Umschalttest nur in isolierten Tests");
const operationalDomain=coreCutoverTest?createOperationalDomain({transaction:coreTransaction,dataDir:DATA_DIR}):null;
if(operationalDomain){
  configureChatbotOperationalCore(true);
  configureCoreBackupStatus({read:async()=>maintenanceCoreStatus??projectStabStatus(await operationalDomain.lifecycle.read()),port:PORT});
  app.use((req,res,next)=>{
    const p=req.path;
    if(!p.startsWith("/api/"))return next();
    // Operative SQL paths, independent auth/config reads and internal
    // transports. Everything else remains closed during integration tests.
    if(/^\/api\/(board|vehicles|groups|gps|cards|reset|aufgaben|protocol|protokolle|operational|mailbox)(?:\/|$)/.test(p)
      ||/^\/api\/user\/(master|login|logout|me|roles|users|online-roles)(?:\/|$)/.test(p)
      ||p==="/api/user/admin/initialsetup"||p==="/api/admin/filtering-rules/scenario"
      ||p==="/api/admin/etb-rules"||p==="/api/log.csv"||p==="/api/types"||p==="/api/nearby"||p==="/api/export/pdf"
      ||p==="/api/incident-upload"||/^\/api\/incidents\/[^/]+\/(upload-invite|uploads|print|mail)(?:\/|$)/.test(p)
      ||/^\/api\/internal\/(chatbot-(snapshot|scenario|step)|fetcher-(scope|incidents|gps)|wms-(board-snapshot|unit-templates)|worker-config|backup-status)$/.test(p)
      ||p==="/api/lagekarte/markers"||p==="/api/activity/status"||p==="/api/print/server"
      ||/^\/api\/(import|ff)(?:\/|$)/.test(p)
      ||/^\/api\/mail\/inbox(?:\/|$)/.test(p)
      ||/^\/api\/admin\/(catalogs|backup)(?:\/|$)/.test(p))return next();
    return res.status(503).json({ok:false,error:"Core-Umschalttest: Altpfad gesperrt"});
  });
}

publishDeployRuntimeIdentity(__dirname, DATA_DIR);
const DIST_DIR  = path.join(ROOT, "dist");
const PUBLIC_DIR = path.join(ROOT, "public");
const VEH_OVERRIDES = path.join(DATA_DIR, "vehicles-overrides.json");
const VEH_AVAILABILITY_FILE = path.join(DATA_DIR, "vehicles-availability.json");

const BOARD_FILE  = path.join(DATA_DIR, "board.json");
const VEH_EXTRA   = path.join(DATA_DIR, "vehicles-extra.json");
const GPS_FILE    = path.join(DATA_DIR, "vehicles_gps.json");
const LOG_FILE    = path.join(DATA_DIR, "Lage_log.csv");
const ARCHIVE_DIR = path.join(DATA_DIR, "archive");
const ERROR_LOG_FILE_NAME = "Log.txt";
const MAIL_ARCHIVE_DIR = path.join(DATA_DIR, "mail");
const errorLogDirCandidates = dedupeDirs([
  ...getLogDirCandidates(),
  path.join(DATA_DIR, "logs"),
  DATA_DIR,
]);
let activeErrorLogDir = null;
let lastErrorLogKey = null;
const GROUP_AVAILABILITY_FILE = path.join(DATA_DIR, "group-availability.json");
const GROUP_ALERTED_FILE = path.join(DATA_DIR, "conf", "group-alerted.json");
const PROTOCOL_JSON_FILE = path.join(DATA_DIR, "protocol.json");
const PROTOCOL_CSV_FILE = path.join(DATA_DIR, "protocol.csv");
const autoPrintConfigStore = createConfigModuleStore("autoPrint");
const LINE_PRINT_STATE_FILE = path.join(DATA_DIR, "conf", "line-print-state.json");
const AUTO_PRINT_OUTPUT_DIR = path.resolve(
  process.env.KANBAN_PROTOKOLL_PRINT_DIR || path.join(DATA_DIR, "prints", "protokoll"),
);

const DEFAULT_BOARD_COLUMNS = {
  neu: "Neu",
  "in-bearbeitung": "In Bearbeitung",
  erledigt: "Erledigt",
};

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

const BOARD_CACHE_MAX_AGE_MS = parseIntervalEnv("BOARD_CACHE_MAX_AGE_MS", 5_000, { min: 0, allowZero: true });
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

let boardCacheValue = null;
let boardDiskVersion = null;
let boardPublicJson = null;
let boardCacheExpiresAt = 0;
let boardCachePromise = null;


// maybeRegenerateFeldkirchenMapForNewCard ist jetzt in
// handleWeatherIncidentAndSvgForNewCard (weatherWarning.mjs) integriert.


const cloneBoard = (value) => {
  if (!value) return value;
  if (typeof globalThis.structuredClone === "function") {
    return globalThis.structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value));
};

function updateBoardCache(nextBoard) {
  boardCacheValue = cloneBoard(nextBoard);
  boardPublicJson = null;
  boardCacheExpiresAt = Date.now() + BOARD_CACHE_MAX_AGE_MS;
}

function invalidateBoardCache() {
  boardCacheValue = null;
  boardPublicJson = null;
  boardCacheExpiresAt = 0;
  boardCachePromise = null;
}


async function saveBoard(board) {
  await commitBoardPair(BOARD_FILE,board);
  updateBoardCache(board);
}

// Stage board and audit rows; publish together only after the operation succeeds.
async function withBoardMutation(fn) {
  return withBoardLock(async () => {
    let nextBoard;
    const rows = [];
    const tx = {
      saveBoard: board => { nextBoard = board; },
      append: (file,headers,payload,req,opts) => {
        if(file!==LOG_FILE)throw new Error("Falsches Einsatzlog");
        rows.push(formatAuditRow(headers,payload,req,opts));
      },
    };
    const result = await fn(tx);
    if(rows.length && !nextBoard)throw new Error("Einsatzlog ohne Board-Änderung");
    if(nextBoard) {
      try { await commitBoardPair(BOARD_FILE,nextBoard,{rows}); }
      catch(e) { invalidateBoardCache(); throw e; }
      updateBoardCache(nextBoard);
    }
    return result;
  });
}

/**
 * Gibt eine Board-Kopie zurück, bei der alle archivierten Karten
 * aus allen Spalten entfernt wurden.
 * Die Original-Daten in board.json bleiben unberührt.
 */
function stripArchivedFromBoard(board) {
  if (!board?.columns) return board;
  const result = { ...board, columns: {} };
  for (const [colId, col] of Object.entries(board.columns)) {
    result.columns[colId] = {
      ...col,
      items: (col.items || []).filter(card => !card.archived),
    };
  }
  return result;
}


const EINSATZ_HEADERS = [
"Zeitpunkt",
  "Benutzer",
  "EinsatzID",
  "Einsatz",
  "Aktion",
  "Von",
  "Nach",
  "Einheit",
  "Bemerkung",
  "InternID"
];
const AUTO_IMPORT_LOG_OPTIONS = { autoTimestampField: "Zeitpunkt", autoUserField: "Benutzer" };

function columnDisplayName(board, key) {
  if (!key) return "";
  return board?.columns?.[key]?.name || DEFAULT_BOARD_COLUMNS[key] || key || "";
}

async function appendAutoImportCsvLog({ action, card, columnKey, board, append }) {
  const logRow = buildEinsatzLog({
    action,
    card,
    from: columnDisplayName(board, columnKey),
    note: card?.ort || "",
    board,
    user: AUTO_IMPORT_USER,
  });

  if (!logRow.Benutzer) logRow.Benutzer = AUTO_IMPORT_USER;

  await append(
    LOG_FILE,
    EINSATZ_HEADERS,
    logRow,
    null,
    AUTO_IMPORT_LOG_OPTIONS,
  );
}

// ==== Auto-Import ====
const autoImportConfigStore = createConfigModuleStore("autoImport");
const AUTO_DEFAULT_FILENAME = "list_filtered.json";
const AUTO_DEFAULT          = { enabled:false, intervalSec:AUTO_IMPORT_DEFAULT_INTERVAL_SEC, filename:AUTO_DEFAULT_FILENAME, demoMode:false };
const AUTO_IMPORT_USER      = "EinsatzInfo";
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

function buildEmlFilename(mail) {
  const date = mail.date ? new Date(mail.date) : new Date(mail._inboxKey ? 0 : Date.now());
  const stamp = date.toISOString().replace(/[:.]/g, "-");
  const safeSubject = (mail.subject || "mail")
    .toLowerCase()
    .replace(/[^a-z0-9\-_.]+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 80);
  const base = safeSubject || "mail";
  return `${stamp}_${base}.eml`;
}

async function archiveRelevantMail(mail) {
  try {
    await ensureDir(MAIL_ARCHIVE_DIR);

    const filename = mail._inboxKey ? buildEmlFilename(mail).replace(/\.eml$/,"_"+mail._inboxKey.replace(":","").slice(-32)+".eml") : buildEmlFilename(mail);
    const fullPath = path.join(MAIL_ARCHIVE_DIR, filename);

    const from = mail.from || "";
    const to = Array.isArray(mail.to) ? mail.to.join(", ") : (mail.to || "");
    const date = mail.date
      ? new Date(mail.date).toUTCString()
      : new Date().toUTCString();
    const subject = mail.subject || "";
    const body = (mail.body || mail.text || "").replace(/\r\n/g, "\n");

    const content = [
      `From: ${from}`,
      `To: ${to}`,
      `Subject: ${subject}`,
      `Date: ${date}`,
      "Content-Type: text/plain; charset=utf-8",
      "",
      body,
      "",
    ].join("\r\n");

    await fs.writeFile(fullPath, content, "utf8");

    console.log("[mail-archive] .eml gespeichert", {
      id: mail.id,
      file: fullPath,
    });
    return true;
  } catch (err) {
    console.error("[mail-archive] Fehler beim Speichern der Mail", {
      id: mail.id,
      error: err?.message || String(err),
    });
    return false;
  }
}



// === Mail-Inbox Polling =====================================================
let mailInboxPollTimer=null,mailInboxPollRunning=false,lastInboxPollAt=0;

async function pollMailInboxOnce() {
  try {
    const cfg=await getMailInboxConfig();
    if(!cfg.enabled||Date.now()-lastInboxPollAt<cfg.pollSeconds*1000)return;
    lastInboxPollAt=Date.now();
    const scope=operationalDomain?scopeOf(await operationalDomain.lifecycle.read()):null;
    await evaluateConfiguredInbox(cfg,{dataDir:DATA_DIR,scope,consume:consumeMailInbox});
  } catch (err) {
    console.error("[mail-poll] Fehler beim Lesen des Postfachs",err?.message||err?.code||"Abruf fehlgeschlagen");
  }
}
async function consumeMailInbox({mails,acknowledge,rules}){
    const committed=[];
    // ALLE Mails von MAIL_ALLOWED_FROM sind bereits mit score=1 bewertet
    const relevant = mails.filter((m) => (m.evaluation?.score ?? 0) > 0);

    if (!relevant.length) {
      console.log("[mail-poll] Keine relevanten Mails gefunden");
      return {mails,rules};
    }

    const ids = relevant.map((m) => m.id).join(", ");
    console.log(`[mail-poll] Relevante Mails gefunden: ${ids}`);

    // 1) Alle relevanten Mails als .eml unter DATA_DIR/mail archivieren
    // Raw bytes remain queued until archive and operative append are durable.
    for (const mail of relevant) {
      try {
        if(!await archiveRelevantMail(mail))continue;
        const applied=await appendProtocolEntryFromMail(mail, acknowledge);
        if(!operationalDomain||applied)committed.push(mail);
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
    return {mails,rules};
}


// === Mail → Protokoll-Eintrag ===============================================

function snapshotForHistory(src) {
  const seen = new WeakSet();
  const clone = (v) => {
    if (v && typeof v === "object") {
      if (seen.has(v)) return undefined;
      seen.add(v);
      if (Array.isArray(v)) return v.map(clone);
      const o = {};
      for (const [k, val] of Object.entries(v)) {
        if (k === "history") continue;
        o[k] = clone(val);
      }
      return o;
    }
    return v;
  };
  return clone(src);
}

const infoText = (value) =>
  String(value?.information ?? value?.beschreibung ?? value?.text ?? "").trim();

const titleFromAnVon = (value) =>
  String(
    value?.anvon ?? value?.an_von ?? value?.anVon ?? value?.name_stelle ?? value?.nameStelle ?? value?.name ?? "",
  ).trim() || "An/Von";

const collectResponsibleRoles = (value) => {
  const set = new Set();

  if (Array.isArray(value?.verantwortliche)) {
    value.verantwortliche.forEach((role) => {
      const normalized = typeof role === "string" ? role.trim() : String(role ?? "").trim();
      if (normalized) set.add(normalized);
    });
  }

  for (const measure of value?.massnahmen || []) {
    const normalized = typeof measure?.verantwortlich === "string"
      ? measure.verantwortlich.trim()
      : String(measure?.verantwortlich ?? "").trim();
    if (normalized) set.add(normalized);
  }

  return [...set];
};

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

async function ensureWeatherMailTasks(entry){
  const actorLabel="MAIL-AUTO";
      const roles = collectResponsibleRoles(entry);
      const desc = infoText(entry);
      const baseTitle = titleFromAnVon(entry);

      for (const responsible of roles) {
        await ensureTaskForRole({
          roleId: responsible,
          responsibleLabel: responsible,
          protoNr: entry.nr,
          actor: actorLabel,
          actorRole: null,
          item: {
            title: baseTitle,
            type: entry.infoTyp ?? "",
            desc,
            meta: { source: "protokoll", protoNr: entry.nr },
          },
        });
      }
}

// Read-Modify-Write auf protocol.json unter Sperre (Server + Chatbot-Worker)
async function appendProtocolEntryFromMail(mail, acknowledge) {
  if(operationalDomain){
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
        eventAt:mailDate.toISOString(),direction:"ein",channel:"MAIL",messageType:"Lagemeldung",sender,content:information,status:"open",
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
  return withScenarioLifecycleLock(DATA_DIR, async () => {
    await withProtocolLock(PROTOCOL_JSON_FILE, () => appendProtocolEntryFromMailLocked(mail));
    await acknowledge(mail._inboxId);
  });
}

async function appendProtocolEntryFromMailLocked(mail) {
  // Aktuelle Protokoll-Liste laden – strikt: eine defekte/leere Datei darf nicht als []
  // gelten, sonst würde protocol.json mit nur diesem einen Eintrag überschrieben.
  const list = await readJsonArrayWithBackup(PROTOCOL_JSON_FILE, { restore: true });
  const replay=mail._inboxKey&&list.find(item=>item.mailInboxSourceKey===mail._inboxKey);
  if(replay){
    await ensureCreateRowInCsv(replay,PROTOCOL_CSV_FILE);
    if(replay.meta?.createdVia==="weather-mail")await ensureWeatherMailTasks(replay);
    return;
  }

  // Datum/Zeit aus Mail (Fallback: jetzt)
  const mailDate = mail.date ? new Date(mail.date) : new Date();
  const iso = mailDate.toISOString();
  const datum = iso.slice(0, 10);   // YYYY-MM-DD
  const zeit = iso.slice(11, 16);   // HH:MM

  // Nächste laufende Nummer ermitteln
  const nextNr = allocateNextNr(list);

  // Text aus Body (Fallback: Betreff) und Absender-Adresse
  const subject = (mail.subject || "").trim();
  const body = (mail.text || mail.body || "").trim();
  const information = (body || subject).slice(0, 2000);
  const fromAddress = senderAddress(mail);
  const anvon = fromAddress ? `Von ${fromAddress}` : "Mail-Eingang";
  const actorLabel = "MAIL-AUTO";

  const isWeatherMail = collectWarningDatesFromMails([mail]).length > 0;

  const entry = {
    id: crypto.randomUUID(),
    nr: nextNr,
    ...(mail._inboxKey?{mailInboxSourceKey:mail._inboxKey}:{}),

    datum,
    zeit,

    infoTyp: "Lagemeldung",           // oder „Information“ – nach Wunsch anpassbar
    anvon,
    uebermittlungsart: {
      kanalNr: "MAIL",
      kanal: "Mail",
      art: "eingehend",
      ein: true,
      aus: false,
    },

    information,
    ...await businessFieldsForMail(DATA_DIR,subject,information),

    ergehtAn: ["LtStb", "S2"],
    verantwortliche: isWeatherMail ? ["S2"] : [],
    bemerkung: "",
    vermerk: "",

    // Basis-Metadaten – ähnlich wie beim normalen Protokoll
    erstelltAm: iso,
    erstelltVon: actorLabel,
    geaendertAm: iso,
    geaendertVon: actorLabel,
    createdBy: actorLabel,
    lastBy: actorLabel,

    printCount: 0,
    history: [],

    otherRecipientConfirmation: {
      confirmed: false,
      by: null,
      byRole: null,
      at: null,
    },

    meta: {
      createdVia: isWeatherMail ? "weather-mail" : "mail",
    },
  };

  if (isWeatherMail) {
    entry.massnahmen = Array.from({ length: 5 }, (_, idx) => ({
      massnahme: "",
      verantwortlich: idx === 0 ? "S2" : "",
      done: false,
    }));
  }

  const historyEntry = {
    ts: Date.now(),
    action: "create",
    by: actorLabel,
    after: snapshotForHistory(entry),
  };

  entry.history.push(historyEntry);
  list.push(entry);
  await writeJsonWithBackup(PROTOCOL_JSON_FILE, JSON.stringify(list, null, 2));

  await appendHistoryEntriesToCsv(entry, [historyEntry], PROTOCOL_CSV_FILE);

  if(isWeatherMail)await ensureWeatherMailTasks(entry);

  console.log("[mail-poll] Protokolleintrag aus Mail erzeugt", {
    id: entry.id,
    nr: entry.nr,
    from: fromAddress,
    subject,
  });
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
if(!operationalDomain){
  attachPrintRoutes(app, "/api/protocol");
  attachIncidentPrintRoutes(app, "/api/incidents");
}

function areaLabel(card = {}, board = null) {
  if (!card) return "";
  const format = (c) => {
    if (!c) return "";
    const idPart = c.humanId ? String(c.humanId) : "";
    const titlePart = c.content ? String(c.content) : "";
    const composed = [idPart, titlePart].filter(Boolean).join(" – ");
    return composed || idPart || titlePart || "";
  };
  if (cardKind(card) === "section") return format(card) || "Abschnitt";
  const targetId = card.areaCardId;
  if (!targetId || !board) return "";
  const area = findCardById(board, targetId);
  return format(area);
}

const DEFAULT_AREA_COLOR = "#2563eb";
function normalizeAreaColor(input, fallback = DEFAULT_AREA_COLOR) {
  if (typeof input !== "string") return fallback;
  const trimmed = input.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed;
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return fallback;
}

function buildEinsatzLog({ action, card = {}, from = "", to = "", einheit = "", note = "", board = null, user = "" }) {
  const userName = typeof user === "string" ? user.trim() : "";
  return {
    Benutzer: userName,
    EinsatzID: card.humanId || "",
    InternID: card.id || "",
    Einsatz:   card.content || "",
    Aktion:    action || "",
    Von:       from || "",
    Nach:      to || "",
    Einheit:   einheit || "",
    Bemerkung: note || ""
  };
}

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

async function readOverrides(){ return await readJson(VEH_OVERRIDES, {}); }
async function writeOverrides(next){
  await writeJson(VEH_OVERRIDES, next);
  invalidateVehiclesCache();
}

function collectAssignedVehicleIds(board){
  const assigned = new Set();
  if (!board || typeof board !== "object") return assigned;
  const columns = board.columns && typeof board.columns === "object" ? board.columns : {};
  for (const col of Object.values(columns)) {
    const items = Array.isArray(col?.items) ? col.items : [];
    for (const card of items) {
      const vehicles = Array.isArray(card?.assignedVehicles) ? card.assignedVehicles : [];
      for (const id of vehicles) {
        if (id === null || id === undefined) continue;
        const key = String(id);
        if (key) assigned.add(key);
      }
    }
  }
  return assigned;
}

async function cleanupVehicleOverrides({ board = null, candidateIds = null } = {}){
  const overrides = await readOverrides();
  const keys = Object.keys(overrides || {});
  if (keys.length === 0) return;

  const candidates = candidateIds ? new Set(Array.from(candidateIds, (id) => String(id))) : null;
  let refBoard = board;
  if (!refBoard) {
    try {
      refBoard = await ensureBoard();
    } catch {
      refBoard = null;
    }
  }
  const assigned = collectAssignedVehicleIds(refBoard);

  let changed = false;
  for (const key of keys) {
    const idStr = String(key);
    if (candidates && !candidates.has(idStr)) continue;
    if (!assigned.has(idStr)) {
      delete overrides[key];
      changed = true;
    }
  }

  if (changed) {
    await writeOverrides(overrides);
  }
}

function parseAvailabilityTimestamp(raw) {
  if (raw === null || typeof raw === "undefined") return null;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const asNumber = Number(trimmed);
    if (Number.isFinite(asNumber)) return asNumber;
    const parsed = Date.parse(trimmed);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return null;
}

function sanitizeAvailabilityValue(value) {
  if (value === false) {
    return { unavailable: true, untilMs: null };
  }
  if (value && typeof value === "object") {
    const flag = value.available;
    const unavailable = flag === undefined || flag === null ? true : flag === false;
    if (!unavailable) {
      return { unavailable: false, untilMs: null };
    }
    const untilMs = parseAvailabilityTimestamp(value.until ?? value.untilMs ?? value.untilTimestamp);
    return { unavailable: true, untilMs };
  }
  return { unavailable: false, untilMs: null };
}

function normalizeAvailabilityMap(map = {}) {
  const cleaned = {};
  const now = Date.now();
  let changed = false;

  for (const [key, value] of Object.entries(map || {})) {
    const { unavailable, untilMs } = sanitizeAvailabilityValue(value);
    if (!unavailable) {
      if (value !== undefined) changed = true;
      continue;
    }
    if (Number.isFinite(untilMs) && untilMs <= now) {
      changed = true;
      continue;
    }
    if (Number.isFinite(untilMs)) {
      const iso = new Date(untilMs).toISOString();
      const prevUntilMs =
        value && typeof value === "object"
          ? parseAvailabilityTimestamp(value.until ?? value.untilMs ?? value.untilTimestamp)
          : null;
      const prevIso = Number.isFinite(prevUntilMs) ? new Date(prevUntilMs).toISOString() : null;
      if (value && typeof value === "object" && value.available === false && prevIso === iso) {
        cleaned[key] = value;
      } else {
        cleaned[key] = { available: false, until: iso };
        if (!value || typeof value !== "object" || value.available !== false || prevIso !== iso) {
          changed = true;
        }
      }
    } else {
      cleaned[key] = false;
      if (value !== false) changed = true;
    }
  }

  return { map: cleaned, changed };
}

function getAvailabilityInfo(map, key) {
  const raw = map ? map[key] : undefined;
  const { unavailable, untilMs } = sanitizeAvailabilityValue(raw);
  const untilIso = Number.isFinite(untilMs) ? new Date(untilMs).toISOString() : null;
  return { unavailable, untilIso };
}

async function readVehicleAvailability(){
  const raw = await readJson(VEH_AVAILABILITY_FILE, {});
  const { map, changed } = normalizeAvailabilityMap(raw);
  if (changed) await writeJson(VEH_AVAILABILITY_FILE, map);
  return map;
}
async function writeVehicleAvailability(next){ await writeJson(VEH_AVAILABILITY_FILE, next); }

async function readGroupAvailability(){
  const raw = await readJson(GROUP_AVAILABILITY_FILE, {});
  const { map, changed } = normalizeAvailabilityMap(raw);
  if (changed) await writeJson(GROUP_AVAILABILITY_FILE, map);
  return map;
}
async function writeGroupAvailability(next){ await writeJson(GROUP_AVAILABILITY_FILE, next); }

async function readGroupAlerted(){ return await readJson(GROUP_ALERTED_FILE, {}); }
async function writeGroupAlerted(next){ await writeJson(GROUP_ALERTED_FILE, next); }

// GPS > manuell > leer
async function getAllVehiclesMerged(){
  const [base, ov] = await Promise.all([getAllVehicles(), readOverrides()]);
  return base.map(v=>{
    const hasGps = Number.isFinite(v?.latitude) && Number.isFinite(v?.longitude);
    if (hasGps) return { ...v, source:"gps" };
    const o = ov[v.id];
    if (o && Number.isFinite(o.lat) && Number.isFinite(o.lng)) {
      return { ...v, latitude:o.lat, longitude:o.lng, source:o.source||"manual" };
    }
    return v;
  });
}

// --- Zeitformatierung ---
const pad=n=>String(n).padStart(2,"0");
function tsFile(){ const d=new Date(); return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`; }
function tsHuman(){ return new Intl.DateTimeFormat("de-AT",{year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false}).format(new Date()); }
function fmt24(iso){ return new Intl.DateTimeFormat("de-AT",{year:"2-digit",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false}).format(new Date(iso||Date.now())); }
function uid(){ return Math.random().toString(36).slice(2,10); }
const stripTypePrefix = raw => String(raw||"").replace(/^T\d+\s*,?\s*/i,"").trim();

const HUMAN_ID_PATTERN=/^([EMB])-(\d+)$/i;
const HUMAN_ID_PREFIX_MANUAL = "M";
const HUMAN_ID_PREFIX_AREA = "B";
const HUMAN_ID_PREFIX_IMPORT = "E";

const CLONE_SUFFIX_RE = /(.*?)-(\d+)$/;
const normalizeLabel = (value) => String(value || "").trim().toLowerCase();

async function readExtraVehiclesRaw() {
  return await readJson(VEH_EXTRA, []);
}

function invalidateVehiclesCache() {
  invalidateRequestData("operational.vehicles","config.catalog.unitTemplates");
}

function buildVehicleLabelIndex(baseList = [], extraList = []) {
  const index = new Map();
  const push = (veh) => {
    if (!veh) return;
    const key = normalizeLabel(veh.label);
    if (!key) return;
    if (!index.has(key)) index.set(key, []);
    index.get(key).push(veh);
  };
  for (const v of baseList) push(v);
  for (const v of extraList) push(v);
  return index;
}

function isCloneMarker(value) {
  return value === true || value === "clone";
}

function detectCloneMeta(entry, labelIndex) {
  if (!entry) return { isClone: false, baseId: null };
  const cloneOfRaw = typeof entry.cloneOf === "string" ? entry.cloneOf.trim() : "";
  if (cloneOfRaw) return { isClone: true, baseId: cloneOfRaw };
  const explicitClone = entry.isClone === true || isCloneMarker(entry.clone);
  if (!explicitClone) return { isClone: false, baseId: null };

  const label = String(entry.label || "");
  const match = label.match(CLONE_SUFFIX_RE);
  if (match) {
    const baseLabel = match[1].trim();
    if (baseLabel) {
      const candidates = labelIndex.get(normalizeLabel(baseLabel)) || [];
      const baseCandidate = candidates.find((veh) => veh.id !== entry.id);
      if (baseCandidate?.id) return { isClone: true, baseId: String(baseCandidate.id) };
      if (baseCandidate) return { isClone: true, baseId: baseLabel };
      return { isClone: true, baseId: baseLabel };
    }
  }
  return { isClone: true, baseId: null };
}

function applyCloneMetadata(extraList, labelIndex) {
  return extraList.map((entry) => {
    if (!entry) return entry;
    const meta = detectCloneMeta(entry, labelIndex);
    if (!meta.isClone) {
      if (typeof entry.cloneOf === "string") {
        return { ...entry, cloneOf: entry.cloneOf };
      }
      return entry;
    }
    const baseId = meta.baseId || "";
    const cloneOf = baseId || (typeof entry.cloneOf === "string" ? entry.cloneOf : "");
    const payload = { ...entry, isClone: true, clone: isCloneMarker(entry.clone) ? entry.clone : "clone" };
    if (cloneOf) payload.cloneOf = cloneOf;
    return payload;
  });
}

async function getVehiclesData() {
  return cachedRequestData("operational.vehicles",async()=>{
    const [base,extraRaw]=await Promise.all([configCatalogs.unitTemplates(),readExtraVehiclesRaw()]);
    const labelIndex=buildVehicleLabelIndex(base,extraRaw);
    return {base,extra:applyCloneMetadata(extraRaw,labelIndex),extraRaw,labelIndex};
  });
}

function boardHasVehicle(board, vehicleId) {
  if (!board) return false;
  const wanted = String(vehicleId);
  for (const colId of ["neu", "in-bearbeitung", "erledigt"]) {
    const items = board?.columns?.[colId]?.items || [];
    for (const card of items) {
      if ((card?.assignedVehicles || []).some((id) => String(id) === wanted)) return true;
    }
  }
  return false;
}

async function removeClonesByIds(ids, board = null) {
  if (!ids || ids.size === 0) return;
  const normalized = new Set([...ids].map((id) => String(id)));
  if (normalized.size === 0) return;
  const { extraRaw, labelIndex } = await getVehiclesData();
  let changed = false;
  const next = [];
  for (const entry of extraRaw) {
    if (!entry) {
      next.push(entry);
      continue;
    }
    const vid = String(entry?.id || "");
    if (!normalized.has(vid)) {
      next.push(entry);
      continue;
    }
    if (board && boardHasVehicle(board, vid)) {
      next.push(entry);
      continue;
    }
    const meta = detectCloneMeta(entry, labelIndex);
    if (!meta.isClone) {
      next.push(entry);
      continue;
    }
    const cloneOf = meta.baseId || (typeof entry.cloneOf === "string" ? entry.cloneOf : "");
    const payload = { ...entry, isClone: true, clone: isCloneMarker(entry.clone) ? entry.clone : "clone" };
    if (cloneOf) payload.cloneOf = cloneOf;
    if (!isCloneMarker(entry.clone) || !entry.isClone || payload.cloneOf !== entry.cloneOf) {
      changed = true;
    }
    next.push(payload);
  }
  if (changed) {
    await writeJson(VEH_EXTRA, next);
    invalidateVehiclesCache();
  }
}

function ensureHumanIdWithPrefix(value, prefix, allocateNumber) {
  const parsed = parseHumanIdNumber(value);
  if (Number.isFinite(parsed)) {
    return `${prefix}-${parsed}`;
  }
  if (typeof allocateNumber === "function") {
    const next = allocateNumber();
    if (Number.isFinite(next)) {
      return `${prefix}-${next}`;
    }
  }
  return `${prefix}-${Date.now()}`;
}

const ensureAreaHumanIdValue = (value, allocateNumber) =>
  ensureHumanIdWithPrefix(value, HUMAN_ID_PREFIX_AREA, allocateNumber);

const ensureManualHumanIdValue = (value, allocateNumber) =>
  ensureHumanIdWithPrefix(value, HUMAN_ID_PREFIX_MANUAL, allocateNumber);


function parseHumanIdNumber(value){
  if(typeof value!=="string") return null;
  const match=value.trim().match(HUMAN_ID_PATTERN);
  if(!match) return null;
  const num=Number.parseInt(match[2],10);
  return Number.isFinite(num)?num:null;
}

function collectHumanIdStats(board){
  let total=0;
  let max=0;
  const cols=board?.columns||{};
  for(const key of Object.keys(cols)){
    const items=cols[key]?.items||[];
    total+=items.length;
    for(const card of items){
      const n=parseHumanIdNumber(card?.humanId);
      if(Number.isFinite(n)&&n>max) max=n;
    }
  }
  return { total, max };
}

function nextHumanNumber(board){
  const { total, max }=collectHumanIdStats(board);
  return Math.max(total,max)+1;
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
async function ensureLogFile(){
  await ensureDir(path.dirname(LOG_FILE));
  try{ await fs.access(LOG_FILE); }
  catch(err){
    if (err?.code !== "ENOENT") throw err;
    try {
      await fs.writeFile(LOG_FILE, "\uFEFFZeitpunkt;Benutzer;EinsatzID;Einsatz;Aktion;Von;Nach;Einheit;Bemerkung\n", { encoding: "utf8", flag: "wx" });
    } catch (e) { if(e?.code !== "EEXIST") throw e; }
  }
}


function createEmptyBoard() {
  const columns = {};
  for (const [key, name] of Object.entries(DEFAULT_BOARD_COLUMNS)) {
    columns[key] = { name, items: [] };
  }
  return { columns };
}

function normalizeBoardStructure(inputBoard) {
  const board = (inputBoard && typeof inputBoard === "object") ? inputBoard : createEmptyBoard();
  if (!board.columns || typeof board.columns !== "object") {
    board.columns = {};
  }

  for (const [key, name] of Object.entries(DEFAULT_BOARD_COLUMNS)) {
    const col = board.columns[key];
    if (!col || typeof col !== "object") {
      board.columns[key] = { name, items: [] };
    } else {
      if (typeof col.name !== "string" || !col.name.trim()) col.name = name;
      if (!Array.isArray(col.items)) col.items = [];
    }
  }

  for (const key of Object.keys(board.columns)) {
    const col = board.columns[key];
    if (!Array.isArray(col.items)) col.items = [];
    if (typeof col.name !== "string" || !col.name.trim()) col.name = key;
  }

  const isoNow = new Date().toISOString();
  let highestHumanId = 0;
  for (const col of Object.values(board.columns)) {
    for (const card of col.items) {
      if (!card || typeof card !== "object") continue;
      const parsed = parseHumanIdNumber(card?.humanId);
      if (Number.isFinite(parsed) && parsed > highestHumanId) highestHumanId = parsed;
    }
  }

  const areaIds = new Set();
  const areaColorById = new Map();

  for (const col of Object.values(board.columns)) {
    for (const card of col.items) {
      if (!card || typeof card !== "object") continue;
      card.createdAt ||= isoNow;
      card.statusSince ||= isoNow;
      card.assignedVehicles ||= [];
      card.everVehicles ||= [];
      if (!card.everVehicleLabels || typeof card.everVehicleLabels !== "object" || Array.isArray(card.everVehicleLabels)) {
        card.everVehicleLabels = {};
      }
      if (typeof card.everPersonnel !== "number") card.everPersonnel = 0;
      if (!("externalId" in card)) card.externalId = "";
      if (!("alerted" in card)) card.alerted = "";
      if (!("latitude" in card)) card.latitude = null;
      if (!("longitude" in card)) card.longitude = null;
      if (!("location" in card)) card.location = "";
      if (!("description" in card)) card.description = "";
      if (!("timestamp" in card)) card.timestamp = null;
      if (!("updated" in card)) card.updated = null;
      card.cardKind = cardKind(card);
      card.isArea = card.cardKind !== "incident";
      if (!("areaCardId" in card)) card.areaCardId = null;
      if (!("areaColor" in card)) card.areaColor = null;

      if (card.isArea) {
        if (card.cardKind === "section") card.areaCardId = null;
        card.areaColor = normalizeAreaColor(card.areaColor || DEFAULT_AREA_COLOR, DEFAULT_AREA_COLOR);
        if (card.id && card.cardKind === "section") {
          const idStr = String(card.id);
          areaIds.add(idStr);
          areaColorById.set(idStr, card.areaColor);
        }
      } else if (!card.areaCardId) {
        card.areaColor = null;
      }

      if (typeof card.humanId !== "string" || !card.humanId.trim()) {
        const prefix = card.externalId
          ? HUMAN_ID_PREFIX_IMPORT
          : (card.isArea ? HUMAN_ID_PREFIX_AREA : HUMAN_ID_PREFIX_MANUAL);
        highestHumanId += 1;
        card.humanId = `${prefix}-${highestHumanId}`;
      } else if (card.isArea) {
        card.humanId = ensureAreaHumanIdValue(card.humanId, () => {
          highestHumanId += 1;
          return highestHumanId;
        });
      } else if (!card.externalId && /^B-/i.test(String(card.humanId))) {
        card.humanId = ensureManualHumanIdValue(card.humanId, () => {
          highestHumanId += 1;
          return highestHumanId;
        });
      }
    }
  }

  if (areaIds.size) {
    for (const col of Object.values(board.columns)) {
      for (const card of col.items) {
        if (!card || typeof card !== "object" || card.cardKind === "section") continue;
        if (!card.areaCardId) {
          card.areaCardId = null;
          if (!card.isArea) card.areaColor = null;
          continue;
        }
        const refId = String(card.areaCardId);
        if (!areaIds.has(refId)) {
          card.areaCardId = null;
          if (!card.isArea) card.areaColor = null;
        } else {
          if (!card.isArea) card.areaColor = areaColorById.get(refId) || null;
        }
      }
    }
  } else {
    for (const col of Object.values(board.columns)) {
      for (const card of col.items) {
        if (!card || typeof card !== "object") continue;
        card.areaCardId = null;
        if (!card.isArea) card.areaColor = null;
      }
    }
  }

  return board;
}

async function normalizeBoardVehicleRefs(board) {
  if (!board || typeof board !== "object") {
    return { board, changed: false };
  }

  const { base, extra } = await getVehiclesData();
  const vehicles = [...(Array.isArray(base) ? base : []), ...(Array.isArray(extra) ? extra : [])];

  const knownIds = new Set();
  const labelToIds = new Map();

  for (const veh of vehicles) {
    if (!veh) continue;
    const idStr = String(veh.id ?? "").trim();
    if (!idStr) continue;
    knownIds.add(idStr);
    const labelKey = normalizeLabel(veh.label);
    if (labelKey) {
      if (!labelToIds.has(labelKey)) labelToIds.set(labelKey, new Set());
      labelToIds.get(labelKey).add(idStr);
    }
  }

  const resolveVehicleId = (value) => {
    const raw = String(value ?? "").trim();
    if (!raw) return null;
    if (knownIds.has(raw)) return raw;
    const labelKey = normalizeLabel(raw);
    if (labelKey && labelToIds.has(labelKey)) {
      const hits = Array.from(labelToIds.get(labelKey)).sort();
      if (hits.length > 0) return hits[0];
    }
    return raw;
  };

  const normalizeIdList = (list) => {
    const arr = Array.isArray(list) ? list : [];
    const next = [];
    const seen = new Set();
    let localChanged = false;
    for (const entry of arr) {
      const resolved = resolveVehicleId(entry);
      if (!resolved) {
        if (entry != null && String(entry).trim() !== "") localChanged = true;
        continue;
      }
      const key = String(resolved);
      if (seen.has(key)) {
        if (String(entry) !== key) localChanged = true;
        continue;
      }
      seen.add(key);
      next.push(key);
      if (String(entry) !== key) localChanged = true;
    }
    if (next.length !== arr.length) localChanged = true;
    return { list: next, changed: localChanged };
  };

  const normalizeLabelMap = (map) => {
    if (!map || typeof map !== "object" || Array.isArray(map)) {
      return { map, changed: false };
    }
    const next = {};
    let localChanged = false;
    for (const [rawKey, value] of Object.entries(map)) {
      const resolved = resolveVehicleId(rawKey);
      const key = resolved ? String(resolved) : String(rawKey);
      if (!(key in next)) next[key] = value;
      if (key !== rawKey) localChanged = true;
    }
    return { map: next, changed: localChanged };
  };

  let changed = false;
  for (const col of Object.values(board.columns || {})) {
    const items = Array.isArray(col?.items) ? col.items : [];
    for (const card of items) {
      if (!card || typeof card !== "object") continue;
      const assigned = normalizeIdList(card.assignedVehicles);
      if (assigned.changed) {
        card.assignedVehicles = assigned.list;
        changed = true;
      }
      const ever = normalizeIdList(card.everVehicles);
      if (ever.changed) {
        card.everVehicles = ever.list;
        changed = true;
      }
      const labelMap = normalizeLabelMap(card.everVehicleLabels);
      if (labelMap.changed) {
        card.everVehicleLabels = labelMap.map;
        changed = true;
      }
    }
  }

  return { board, changed };
}

async function loadBoardFresh() {
  await ensureDir(DATA_DIR);
  const raw = await readBoardStrict(BOARD_FILE);
  const board = normalizeBoardStructure(raw ?? createEmptyBoard());
  const { changed: idsChanged } = await normalizeBoardVehicleRefs(board);
  await cleanupVehicleOverrides({ board });
  if (!raw || idsChanged) {
    await saveBoard(board);
  } else {
    updateBoardCache(board);
  }
  return board;
}

// --- Distanz (Haversine) ---
function haversineKm(a, b) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s1 =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((a.lat * Math.PI) / 180) *
      Math.cos((b.lat * Math.PI) / 180) *
      Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(s1), Math.sqrt(1 - s1));
  return R * c;
}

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
      if (!hopByHopHeaders.includes(lowerKey) && lowerKey !== "content-type") {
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

    // Forward body for POST/PUT/PATCH requests
    if (["POST", "PUT", "PATCH"].includes(req.method)) {
      // Always serialize body, even if empty (ensures Content-Length is set correctly)
      const bodyData = req.body && Object.keys(req.body).length > 0 ? req.body : {};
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
    return res.status(503).json({ ok: false, error: "Rücksicherung läuft – bitte in wenigen Sekunden erneut versuchen." });
  }
  res.on("finish", finish);
  res.on("close", () => {
    // A disconnected client does not prove that its async handler has stopped writing.
    if(!res.writableFinished)restoreGate.markInterrupted();
    finish();
  });
  next();
});

app.use((_req,res,next)=>openRequestDataCache(close=>{res.once("finish",close);res.once("close",close);next();}));
app.use(User_authMiddleware({secureCookies:SECURE_COOKIES,maintenance:()=>restoreGate.active,diagnosticPath:req=>isRestoreDiagnostic(req.method,req.path),diagnostics:maintenanceDiagnostics}));

// Proxy erst NACH Sitzung und Restore-Gate. Lesender Status bleibt für alle
// angemeldeten Rollen verfügbar; Modell-/Simulationsänderungen nur Admin.
const requireChatbotWriteAdmin = (req, res, next) =>
  ["GET", "HEAD", "OPTIONS"].includes(req.method) ? next() : User_requireAdmin(req, res, next);
import {createConfigCatalogRoutes} from "./routes/configCatalogRoutes.mjs";
import {createConfigCatalogAdmin} from "./services/configCatalogAdmin.mjs";
import {assertUnitCatalogChange} from "./services/unitCatalogSafety.mjs";
const adminCatalogService=createConfigCatalogAdmin({beforeUpdate:async(key,current,next)=>{
  if(key!=="unitTemplates")return;
  const board=await readBoardStrict(BOARD_FILE);
  const readStrict=async(file,fallback)=>{
    try{
      const value=JSON.parse(await fs.readFile(file,"utf8"));
      if(Array.isArray(value)!==Array.isArray(fallback)||!value||typeof value!=="object")throw Error("Ungültige operative Daten");
      return value;
    }catch(error){if(error.code==="ENOENT")return fallback;throw error;}
  };
  const [extra,overrides,availability]=await Promise.all([readStrict(VEH_EXTRA,[]),readStrict(VEH_OVERRIDES,{}),readStrict(VEH_AVAILABILITY_FILE,{})]);
  assertUnitCatalogChange(current,next,board,extra,overrides,availability);
}});
// Config owns template definitions; Core owns the scoped operational copies.
  // A Config commit followed by a Core commit failure is repaired before
  // accepting another dependent request, without deleting historical units.
let coreTemplateEpoch=1,coreTemplateSynced=0,coreTemplateSync=null;
const markCoreTemplatesDirty=()=>{coreTemplateEpoch++;};
if(operationalDomain)onConfigTableChanged(table=>{if(table==="unit_templates")markCoreTemplatesDirty();});
async function reconcileCoreTemplates(){
  if(!operationalDomain||coreTemplateSynced===coreTemplateEpoch)return;
  if(coreTemplateSync)return coreTemplateSync;
  coreTemplateSync=(async()=>{
    while(coreTemplateSynced!==coreTemplateEpoch){
      const epoch=coreTemplateEpoch,state=await operationalDomain.lifecycle.read();
      if(!state.scenario_id||state.status==="ended")return;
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
    if(state.status==="ended"){
      // An ended workspace is immutable; only Config changes. A shared
      // lifecycle lock prevents a new workspace from replacing it mid-save.
      const result=await coreTransaction(async client=>{
        const current=(await client.query("SELECT scenario_id,generation FROM public.scenario_state WHERE singleton=true FOR SHARE")).rows[0];
        if(current.scenario_id!==scope.id||current.generation!==scope.generation)
          throw Object.assign(Error("Arbeitsbereich oder Startgeneration veraltet"),{status:409});
        const saved=await update(async()=>{});configCommitted=true;return saved;
      });
      return {...result,operationalScope:scope};
    }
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
      return operationalDomain&&key==="unitTemplates"?{...result,operationalScope:scopeOf(await operationalDomain.lifecycle.read())}:result;
    },
    update:(key,input,actor,req)=>key!=="unitTemplates"?adminCatalogService.update(key,input,actor):operationalDomain?updateCoreUnitTemplates(input,actor,req):withBoardLock(async()=>{
      const result=await adminCatalogService.update(key,input,actor);
      invalidateVehiclesCache();
      invalidateBoardCache();
      return result;
    }),
  },
}));
import {createScenarioTemplateRoutes} from "./routes/scenarioTemplateRoutes.mjs";
app.use("/api/admin/scenario-templates",User_requireAuth,createScenarioTemplateRoutes({requireAdmin:User_requireAdmin}));
import {createExperimentalScenarioRoutes} from "./routes/experimentalScenarioRoutes.mjs";
app.use("/api/admin/experimental-scenarios",User_requireAuth,createExperimentalScenarioRoutes({requireAdmin:User_requireAdmin}));
import {applyGlobalModelOverride, applyTaskUpdates, selectTaskConfig, normalizeTaskConfig, getDefaultRagForTask} from "./utils/llmTaskConfig.mjs";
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
    res.json({ok:true,...config,defaults:{tasks}});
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
import {createPromptTemplateRoutes} from "./routes/promptTemplateRoutes.mjs";
app.use("/api/llm/prompt-templates",User_requireAuth,createPromptTemplateRoutes({requireAdmin:User_requireAdmin}));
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
  dataDir: DATA_DIR,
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
import { onInitialSetup } from "./utils/initialSetupHooks.mjs";
if(!operationalDomain){
onInitialSetup(() => mailboxService.clearProtocolLinks());
// Initialsetup / "Stab hochfahren": Einsatzboard wie "Board zurücksetzen" archivieren und leeren.
// (data/initial enthält keine board.json – ohne diesen Hook blieb das Board des vorigen Einsatzes stehen.)
onInitialSetup(async ({ dataDir, managedFiles }) => {
  if (path.resolve(dataDir) !== path.resolve(DATA_DIR)) throw new Error("Initialsetup: falsches Datenverzeichnis");
  await etbAutomation.syncLocked();
  await resetBoardWithArchive();
  for (const file of [BOARD_FILE, LOG_FILE]) {
    managedFiles.add(path.relative(dataDir, file).split(path.sep).join("/").toLowerCase());
  }
}, { critical: true, phase: "before" }); // vor jedem generischen Löschen/Kopieren
}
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
  const lockOnly=/^\/api\/protocol\/\d+\/lock$/.test(url);
  if(!lockOnly)triggerEtbSync();
  emitPrivateSocket("protocol:changed",{nr:result?.nr??null,ts:Date.now()},()=>true);
  if(!lockOnly)emitPrivateSocket("operational:changed",{ts:Date.now()},()=>true);
  if(url==="/api/cards"&&req.method==="POST"&&result?.card?.cardKind==="incident"){
    await ensureTypeKnown(result.card.typ,actor?.id);
    try{
      await operationalDomain.atomic({scope,board:true},async tx=>{
        await tx.incidents.get({id:result.card.id});
        await handleWeatherIncidentAndSvgForNewCard(result.card,{source:"ui"});
      });
    }catch(e){console.warn("[core weather hook]",e.message);}
  }
  if(kind==="incidents"){
    importLastLoadedAt=Date.now();importLastFile=AUTO_DEFAULT_FILENAME;
    for(const card of result.weatherCards??[])try{await handleWeatherIncidentAndSvgForNewCard(card,{source:"fetcher"});}catch(e){console.warn("[core weather hook]",e.message);}
  }
}
if(operationalDomain){
  app.use(async(req,res,next)=>{
    if(!/^\/api\/(board|vehicles|groups|gps|cards|reset|aufgaben|protocol|operational|internal|import|ff)(?:\/|$)/.test(req.path))return next();
    try{await reconcileCoreTemplates();next();}
    catch(e){res.status(e.status||503).json({ok:false,error:"Fahrzeugstammdaten noch nicht synchronisiert: "+e.message});}
  });
  attachPrintRoutes(app,"/api/protocol",{domain:operationalDomain});
  attachIncidentPrintRoutes(app,"/api/incidents",{domain:operationalDomain});
  const {router}=createOperationalCoreRoutes({
    domain:operationalDomain,permissions:{
      requireAuth:User_requireAuth,requireAdmin:User_requireAdmin,
      requireBoardEdit:(req,res,next)=>requireBoardEdit(req,res,next),
      requireFreeUnitsEdit:(req,res,next)=>requireFreeUnitsEdit(req,res,next),
      requireJournalPermission:requireJournalPermission(DATA_DIR),
      targetRoleOrSend,requireAufgabenEdit,userRoleFromReq,isPrimaryOnline:User_isAnyRoleOnline,
      canEditProtocol:userHasProtocolEditPermission,canEditTaskBoard:userHasAufgabenboardEditPermission,
      canManageStab:async req=>(await stabRoleCheck(req)).ok,
    },getDefaultDueMinutes:getDefaultDueOffsetMinutes,loadTemplates:()=>configCatalogs.unitTemplates(),
    loadEtbPolicy:()=>etbAutomation.rules(),defaultStab:"BFKDO",getOnlineRoles:User_onlineRoleIds,onCommitted:onCoreCommitted
  });
  app.use("/api",router);
  // Do not let an unmatched command reach a legacy board/task/protocol
  // handler. Protocol print routes above have their own SQL implementation.
  app.use((req,res,next)=>{
    if(/^\/api\/protocol\/auto-print-(config|printers|test)$/.test(req.path))return next();
    if(/^\/api\/(board|vehicles|groups|gps|cards|reset|aufgaben|protocol)(?:\/|$)/.test(req.path))
      return res.status(404).json({ok:false,error:"Core-Route nicht verfügbar"});
    next();
  });
}else app.use("/api/protocol", protocolRouter);
const etbAutomation=createEtbService({dataDir:DATA_DIR,withClient:withCoreDbClient,withConfigClient:withConfigDbClient,withTransaction:coreTransaction,withBoardLock,operational:!!operationalDomain});
app.use("/api/protokolle", journalDownloadsRouter({ dataDir: DATA_DIR, withBoardLock, etb:etbAutomation, getFiles:()=>filesService, domain:operationalDomain }));
app.use("/api/admin/etb-rules",etbRulesRouter(etbAutomation));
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

app.use("/api/user", userRolesRouter({ dataDir: DATA_DIR }));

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
  const snapshot = operationalDomain?(await downloadJournal(DATA_DIR,"lage",withBoardLock,etbAutomation,operationalDomain)).body:await withBoardLock(async () => { await ensureLogFile(); return fs.readFile(LOG_FILE); });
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
const readWmsBoardSnapshot=()=>operationalDomain?readOperationalWmsSnapshot(operationalDomain):withBoardLock(()=>readLegacyWmsSnapshot(DATA_DIR));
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
    const outputFile = await generateFeldkirchenSvg({ show, hours });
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

app.use("/api/mail/inbox", User_requireAuth, User_requireAdmin, createMailInboxRouter({dataDir:DATA_DIR,...(operationalDomain?{captureScope:async()=>scopeOf(await operationalDomain.lifecycle.read()),consume:consumeMailInbox}:{})}));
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
  if(operationalDomain&&!isInternalAutoPrintRequest(req))return res.status(403).json({ok:false,error:"FORBIDDEN"});
  next();
},createServerPrintRoutes({ baseDir: DATA_DIR }));

// ===================================================================
// =                         BOARD & VEHICLES                        =
// ===================================================================
async function ensureBoard(){
  return withBoardLock(async () => {
  const now = Date.now();
  if (boardCacheValue && boardCacheExpiresAt > now) {
    return cloneBoard(boardCacheValue);
  }

  if (!boardCachePromise) {
    boardCachePromise = loadBoardFresh()
      .catch((error) => {
        invalidateBoardCache();
        throw error;
      })
      .finally(() => {
        boardCachePromise = null;
      });
  }

  const board = await boardCachePromise;
  return cloneBoard(boardCacheValue ?? board);
  });
}
async function getAllVehicles(){
  const { base, extra } = await getVehiclesData();
  const [availability, groupAvailability] = await Promise.all([
    readVehicleAvailability().catch(() => ({})), readGroupAvailability().catch(() => ({})),
  ]);
  const list = [...base, ...extra];
  return list.map((veh) => {
    if (!veh) return veh;
    const idStr = String(veh.id ?? "");
    const ortStr = String(veh.ort ?? "");
    const vehicleInfo = getAvailabilityInfo(availability || {}, idStr);
    const groupInfo = getAvailabilityInfo(groupAvailability || {}, ortStr);
    const vehicleAvailable = !vehicleInfo.unavailable;
    const groupAvailable = !groupInfo.unavailable;
    const combinedAvailable = vehicleAvailable && groupAvailable;
    let unavailableUntil = null;
    if (!combinedAvailable) {
      const candidates = [];
      if (vehicleInfo.untilIso) candidates.push(vehicleInfo.untilIso);
      if (groupInfo.untilIso) candidates.push(groupInfo.untilIso);
      if (candidates.length > 0) {
        unavailableUntil = candidates.reduce((latest, candidate) => {
          if (!latest) return candidate;
          const latestMs = Date.parse(latest);
          const candidateMs = Date.parse(candidate);
          if (!Number.isFinite(latestMs)) return candidate;
          if (!Number.isFinite(candidateMs)) return latest;
          return candidateMs > latestMs ? candidate : latest;
        }, null);
      }
    }
    return { ...veh, available: combinedAvailable, groupAvailable, unavailableUntil };
  });
}
const vehiclesByIdMap = list => new Map(list.map(v=>[v.id,v]));
const computedPersonnel = (card,vmap)=>(card.assignedVehicles||[]).reduce((s,vid)=>s+(vmap.get(vid)?.mannschaft??0),0);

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

function findCardById(board,id){
  if(!id) return null;
  const wanted=String(id);
  for(const k of ["neu","in-bearbeitung","erledigt"]){
    const hit=(board.columns[k].items||[]).find(c=>!c?.archived && String(c?.id||"")===wanted);
    if(hit) return hit;
  }
  return null;
}

function listAreaCards(board){
  const out=[];
  for(const k of ["neu","in-bearbeitung","erledigt"]){
    for(const c of (board.columns[k].items||[])){
      if(cardKind(c) === "section" && !c?.archived) out.push(c);
    }
  }
  return out;
}

function findCardByExternalId(board,extId){
  if(!extId) return null;
  for(const k of ["neu","in-bearbeitung","erledigt"]){
    const hit=(board.columns[k].items||[]).find(c=>!c?.archived && String(c.externalId||"")===String(extId));
    if(hit) return hit;
  }
  return null;
}

function findCardByCoordinates(board, lat, lng, columnKeys = ["neu", "in-bearbeitung"]) {
  const latNum = Number(lat);
  const lngNum = Number(lng);
  if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) return null;
  const epsilon = 1e-6;
  for (const key of columnKeys) {
    const items = board?.columns?.[key]?.items || [];
    const match = items.find((card) => {
      if (card?.archived) return false;
      const cLat = Number(card?.latitude);
      const cLng = Number(card?.longitude);
      if (!Number.isFinite(cLat) || !Number.isFinite(cLng)) return false;
      return Math.abs(cLat - latNum) <= epsilon && Math.abs(cLng - lngNum) <= epsilon;
    });
    if (match) return match;
  }
  return null;
}

// --- API: Basics ---
// S1 darf wie in der UI freie Einheiten verwalten, aber keine Karten ändern.
const boardPermission = (allowS1 = false) => async (req, res, next) => {
  if (!req.user) return User_requireAuth(req, res, next);
  try {
    if ((allowS1 && User_hasRole(req.user, "S1")) ||
        await hasBoardEditPermission(req.user)) return next();
    return res.status(403).json({ ok: false, error: "FORBIDDEN" });
  } catch (e) {
    console.error("[roles] Rollenrichtlinie nicht lesbar:", e.message);
    return res.status(503).json({ ok: false, error: "Rollenrichtlinie nicht verfügbar" });
  }
};
const requireBoardEdit = boardPermission();
const requireFreeUnitsEdit = boardPermission(true);
app.get("/api/board", async (_req,res) => {
  const body = await withBoardLock(async () => {
    if (!boardCacheValue || boardCacheExpiresAt <= Date.now()) await ensureBoard();
    if (boardPublicJson === null) boardPublicJson = JSON.stringify(stripArchivedFromBoard(boardCacheValue));
    return boardPublicJson;
  });
  res.type("application/json").send(body);
});
app.get("/api/vehicles", async (_req,res)=>res.json(await getAllVehiclesMerged()));
app.get("/api/groups/availability", async (_req,res)=>{
  const availability = await readGroupAvailability().catch(() => ({}));
  res.json({ availability });
});
app.get("/api/groups/alerted", async (_req,res)=>{
  const alerted = await readGroupAlerted().catch(() => ({}));
  res.json({ alerted });
});

app.get("/api/gps", async (_req,res)=>{
  try{ const txt = await fs.readFile(GPS_FILE, "utf8"); res.type("json").send(txt); }
  catch{ res.json([]); }
});

app.get("/api/types", async (_req,res)=>{
  try { res.json(await configCatalogs.incidentTypes()); }
  catch(err) {
    await appendError("incident-type/read", err);
    res.status(err?.code === "EINFO_DATABASE_UNAVAILABLE" ? 503 : 500).json({ok:false,error:"incident_types_unavailable"});
  }
});

// Note: /api/llm/action-history is handled by the chatbot server via proxy
// See server.js:1479-1515 for proxy implementation

app.post("/api/vehicles", requireFreeUnitsEdit, async (req,res)=>{
  const { ort, label, mannschaft=0, cloneOf="" } = req.body||{};
  if(!ort||!label) return res.status(400).json({ error:"ort und label sind erforderlich" });

  const cloneTag = typeof cloneOf === "string" ? cloneOf.trim() : "";
  const isCloneRequest = !!cloneTag;

  const result = await withBoardLock(()=>fileMutex.withLock("vehicles-extra", async () => {
    const extra = await readExtraVehiclesRaw();
    if (!isCloneRequest) {
      const exists = extra.find(v => {
        if ((v.ort||"")!==ort) return false;
        if ((v.label||"")!==label) return false;
        const existingCloneTag = typeof v.cloneOf === "string" ? v.cloneOf.trim() : "";
        if (existingCloneTag) return false;
        if (v.isClone === true) return false;
        if (isCloneMarker(v.clone)) return false;
        return true;
      });
      if(exists) return { conflict: true };
    }

    const base=await configCatalogs.unitTemplates();
    const used=new Set([...base,...extra].map(v=>String(v.id).toLowerCase()));
    if(isCloneRequest&&![...base,...extra].some(v=>v.id===cloneTag||v.label===cloneTag))
      return {missingSource:true};
    let id;
    do{id=`X${Math.random().toString(36).slice(2,8)}`;}while(used.has(id.toLowerCase()));
    const v  = { id, ort, label, mannschaft: Number(mannschaft)||0 };
    if (isCloneRequest) {
      v.cloneOf = cloneTag;
      v.isClone = true;
      v.clone = "clone";
    }
    extra.push(v);
    await writeJson(VEH_EXTRA, extra);
    invalidateVehiclesCache();
    return { vehicle: v };
  }));
  if(result.missingSource)return res.status(409).json({error:"Ursprüngliche Einheit nicht gefunden"});
  if (result.conflict) return res.status(409).json({ error:"Einheit existiert bereits" });

  const action = isCloneRequest ? "Einheit geteilt" : "Einheit angelegt";
  await withBoardLock(() => appendCsvRow(
    LOG_FILE,
    EINSATZ_HEADERS,
    buildEinsatzLog({ action, note: `${label} (${ort})` }),
    req,
    { autoTimestampField: "Zeitpunkt", autoUserField: "Benutzer" }
  ));
  res.json({ ok:true, vehicle:result.vehicle });
});

app.patch("/api/vehicles/:id/availability", requireFreeUnitsEdit, async (req,res)=>{
  const id = String(req.params?.id || "").trim();
  if(!id) return res.status(400).json({ ok:false, error:"vehicle id erforderlich" });
  const available = req.body?.available !== false;
  let untilIso = null;
  if (!available) {
    const untilMs = parseAvailabilityTimestamp(
      req.body?.until ?? req.body?.untilMs ?? req.body?.untilTimestamp
    );
    if (Number.isFinite(untilMs) && untilMs > Date.now()) {
      untilIso = new Date(untilMs).toISOString();
    }
  }
  const changed=await withBoardLock(()=>fileMutex.withLock("vehicle-availability", async () => {
    if(!(await getAllVehicles()).some(v=>String(v?.id||"")===id))return false;
    const map = await readVehicleAvailability().catch(() => ({}));
    if (available) delete map[id];
    else if (untilIso) map[id] = { available: false, until: untilIso };
    else map[id] = false;
    await writeVehicleAvailability(map);
    return true;
  }));
  if(!changed)return res.status(404).json({ok:false,error:"vehicle not found"});
  res.json({ ok:true, id, available, until: untilIso });
});

app.patch("/api/groups/:name/availability", requireFreeUnitsEdit, async (req,res)=>{
  const name = String(req.params?.name || "").trim();
  if(!name) return res.status(400).json({ ok:false, error:"group name erforderlich" });
  const available = req.body?.available !== false;
  let untilIso = null;
  if (!available) {
    const untilMs = parseAvailabilityTimestamp(
      req.body?.until ?? req.body?.untilMs ?? req.body?.untilTimestamp
    );
    if (Number.isFinite(untilMs) && untilMs > Date.now()) {
      untilIso = new Date(untilMs).toISOString();
    }
  }
  // Lock the catalog/board as well as both availability maps.
  await withBoardLock(()=>fileMutex.withLock("vehicle-availability", async () => {
    const map = await readGroupAvailability().catch(() => ({}));
    if (available) delete map[name];
    else if (untilIso) map[name] = { available: false, until: untilIso };
    else map[name] = false;
    await writeGroupAvailability(map);

    const vehicleAvailability = await readVehicleAvailability().catch(() => ({}));
    const allVehicles = await getAllVehicles();
    for (const vehicle of allVehicles) {
      if (!vehicle) continue;
      const ort = String(vehicle.ort ?? "");
      if (ort !== name) continue;
      const idStr = String(vehicle.id ?? "");
      if (!idStr) continue;
      if (available) delete vehicleAvailability[idStr];
      else if (untilIso) vehicleAvailability[idStr] = { available: false, until: untilIso };
      else vehicleAvailability[idStr] = false;
    }
    await writeVehicleAvailability(vehicleAvailability);
  }));

  res.json({ ok:true, name, available, until: untilIso });
});

// ---- Karten anlegen (mit Koordinaten) ----
app.post("/api/cards", requireBoardEdit, asyncRoute(async (req, res) => {
  let {
    title,
    columnId = "neu",
    toIndex = 0,
    ort = "",
    typ = "",
    externalId = "",
    alerted = "",
    latitude = null,
    longitude = null,
    location = "",
    description = "",
    timestamp = null,
	isArea = false,
    cardKind: requestedKind,
    areaCardId = null,
	areaColor = null
  } = req.body || {};

  if (!title || typeof title !== "string") {
    return res.status(400).json({ error: "title erforderlich" });
  }

  if (requestedKind !== undefined && !["incident", "section", "area"].includes(requestedKind)) {
    return res.status(400).json({error: "Ungültige Kachelart"});
  }

  const { board, card, key } = await withBoardMutation(async tx => {
    const board = await ensureBoard();

    const now = new Date().toISOString();
    const cleanTitle = stripTypePrefix(title);
    const key = ["neu", "in-bearbeitung", "erledigt"].includes(columnId) ? columnId : "neu";

    const nextHumanIdNumber = nextHumanNumber(board);
    const manualHumanId = `${HUMAN_ID_PREFIX_MANUAL}-${nextHumanIdNumber}`;
    const areaHumanId = `${HUMAN_ID_PREFIX_AREA}-${nextHumanIdNumber}`;

    const latIn = latitude ?? req.body?.lat;
    const lngIn = longitude ?? req.body?.lng;

    const kind = cardKind({cardKind: requestedKind, isArea});
    const isAreaBool = kind !== "incident";
    const areaIdStr = areaCardId ? String(areaCardId) : null;
    const requestedAreaColor = areaColor;

    const card = {
      id: uid(),
      content: cleanTitle,
      createdAt: now,
      statusSince: now,
      assignedVehicles: [],
      everVehicles: [],
      everVehicleLabels: {},
      everPersonnel: 0,
      ort,
      typ: kind === "incident" ? typ : "",
      externalId,
      alerted,
      humanId: isAreaBool ? areaHumanId : manualHumanId,
      latitude: Number.isFinite(+latIn) ? +latIn : null,
      longitude: Number.isFinite(+lngIn) ? +lngIn : null,
      location: String(location || ""),
      description: String(description || "").trim(),
      timestamp: timestamp ? new Date(timestamp).toISOString() : null,
      cardKind: kind,
      isArea: isAreaBool,
      areaCardId: null,
      areaColor: null,
      // Wer hat den Einsatz angelegt? Client spielt für eigene Einsätze keinen Hinweiston
      // (auch nicht in einem zweiten Tab/Gerät). Import/Fetcher setzen kein createdBy.
      // nur der angemeldete Benutzer (keine Header-Fallbacks -> kein Token im Board)
      createdBy: req.user?.displayName || req.user?.username || null,
    };

    if (kind !== "section" && areaIdStr) {
      const area = findCardById(board, areaIdStr);
      if (area && cardKind(area) === "section") card.areaCardId = String(area.id);
    }

    if (card.isArea) {
      card.areaColor = normalizeAreaColor(requestedAreaColor || DEFAULT_AREA_COLOR, DEFAULT_AREA_COLOR);
    } else if (card.areaCardId) {
      const area = findCardById(board, card.areaCardId);
      card.areaColor = area?.areaColor || null;
    }
    const arr = board.columns[key].items;
    arr.splice(Math.max(0, Math.min(Number(toIndex) || 0, arr.length)), 0, card);

    if (kind === "incident") await ensureTypeKnown(card.typ, req.user?.id);
    await tx.saveBoard(board);
    await tx.append(
      LOG_FILE, EINSATZ_HEADERS,
      buildEinsatzLog({ action:"Einsatz erstellt", card, from:board.columns[key].name, note:[kind === "area" ? "Freier Bereich" : kind === "section" ? "Abschnitt" : "", card.ort].filter(Boolean).join(" – "), board }),
      req, { autoTimestampField:"Zeitpunkt", autoUserField:"Benutzer" }
    );
    return { board, card, key };
  });

  if (cardKind(card) === "incident") await handleWeatherIncidentAndSvgForNewCard(card, { source: "ui" });
  markActivity("card:create");
  res.json({ ok: true, card, column: key });
}));

app.post("/api/cards/:id/move", requireBoardEdit, asyncRoute(async (req,res)=>{
  const { id }=req.params;
  const { from, to, toIndex=0 }=req.body||{};

  const result = await withBoardMutation(async tx => {
    const board=await ensureBoard();
    const src=board.columns[from]?.items||[];
    const idx=src.findIndex(c=>c.id===id);
    if(idx<0) return { notFound: true };

    const [card]=src.splice(idx,1);
    const dst=board.columns[to]?.items||[];
    if(from!==to) card.statusSince=new Date().toISOString();
    const fromName = board.columns[from]?.name || from || "";
    const toName   = board.columns[to]?.name   || to   || "";

    let clonesToRemove = null;
    let groupsToResolve = null;
    let overridesToCleanup = null;
    if(to==="erledigt"){
      const allVehicles = await getAllVehicles();
      const vmap=vehiclesByIdMap(allVehicles);
      const removedIds = [...(card.assignedVehicles||[])];
      const snapshotLabels = { ...(card.everVehicleLabels || {}) };
      const prevEver = Array.isArray(card.everVehicles) ? card.everVehicles : [];
      const dedupedEver = [];
      const seenEver = new Set();
      for (const rawId of [...prevEver, ...removedIds]) {
        const idKey = String(rawId);
        if (seenEver.has(idKey)) continue;
        seenEver.add(idKey);
        dedupedEver.push(rawId);
      }
      for (const vid of removedIds) {
        const veh = vmap.get(vid);
        const vidStr = String(vid);
        const prev = snapshotLabels[vidStr];
        const prevLabel = typeof prev === "string" ? prev : prev?.label;
        const prevOrt = typeof prev === "object" && prev ? prev.ort : null;
        const label = veh?.label || prevLabel || veh?.id || vidStr;
        const ort = typeof veh?.ort === "string" ? veh.ort : prevOrt;
        snapshotLabels[vidStr] = { label, ort };
      }
      card.everVehicleLabels = snapshotLabels;
      card.everVehicles = dedupedEver;
      card.everPersonnel=Number.isFinite(card?.manualPersonnel)?card.manualPersonnel:computedPersonnel(card,vmap);
      // CSV: aktuell zugeordnete Einheiten als "entfernt" loggen
      for (const vid of removedIds) {
        const veh = vmap.get(vid);
        const vidStr = String(vid);
        const snapshotEntry = snapshotLabels[vidStr];
        const einheitsLabel = formatVehicleDisplay(veh, snapshotEntry, vidStr);
        await tx.append(
          LOG_FILE, EINSATZ_HEADERS,
          buildEinsatzLog({ action:"Einheit entfernt", card, einheit: einheitsLabel, board }),
          req, { autoTimestampField:"Zeitpunkt", autoUserField:"Benutzer" }
        );
      }
      card.assignedVehicles=[];
      clonesToRemove = new Set(removedIds);
      overridesToCleanup = new Set(removedIds);

      const resolveNames = new Set();
      for (const token of collectAlertedTokens(card?.alerted)) {
        resolveNames.add(token);
      }
      for (const entry of Object.values(snapshotLabels)) {
        if (!entry) continue;
        if (typeof entry === "string") {
          resolveNames.add(entry);
          continue;
        }
        const ortName = typeof entry?.ort === "string" ? entry.ort : "";
        if (ortName) resolveNames.add(ortName);
        else if (typeof entry?.label === "string" && entry.label) resolveNames.add(entry.label);
      }
      for (const vid of removedIds) {
        const veh = vmap.get(vid);
        if (veh?.ort) resolveNames.add(veh.ort);
      }
      if (resolveNames.size > 0) groupsToResolve = resolveNames;
    }
    dst.splice(Math.max(0,Math.min(Number(toIndex)||0,dst.length)),0,card);
    await tx.saveBoard(board);
    await tx.append(
      LOG_FILE, EINSATZ_HEADERS,
      buildEinsatzLog({ action:"Status gewechselt", card, from:fromName, to:toName, board }),
      req, { autoTimestampField:"Zeitpunkt", autoUserField:"Benutzer" }
    );
    return { board, card, fromName, toName, clonesToRemove, groupsToResolve, overridesToCleanup };
  });
  if (result.notFound) return res.status(404).json({ error:"card not found" });
  const { board, card, fromName, toName, clonesToRemove, groupsToResolve, overridesToCleanup } = result;

  if (overridesToCleanup && overridesToCleanup.size) {
    try {
      await cleanupVehicleOverrides({ board, candidateIds: overridesToCleanup });
    } catch (error) {
      await appendError("vehicle:cleanup-overrides", error);
    }
  }

  if (clonesToRemove) {
    try {
      await removeClonesByIds(clonesToRemove, board);
    } catch (e) {
      await appendError("vehicle:cleanup-done", e);
    }
  }

  if (groupsToResolve) {
    for (const name of groupsToResolve) {
      await markGroupAlertedResolved(name);
    }
  }
  markActivity("card:move");
  res.json({ ok:true, card, from, to });
}));

// Group and individual transfers use the same atomic board/audit transaction.
async function assignBoardResources(req, res, group = false) {
  const { id } = req.params;
  const { vehicleId, groupName, expectedSources = {} } = req.body || {};
  if ((group ? typeof groupName !== "string" || !groupName.trim() : !vehicleId) ||
      !expectedSources || typeof expectedSources !== "object" || Array.isArray(expectedSources)) {
    return res.status(400).json({error: "Ungültige Zuweisung"});
  }
  const result = await withBoardMutation(async tx => {
    const board = await ensureBoard();
    const all = await getAllVehicles();
    const selected = group
      ? all.filter(v => isBrigadeVehicle(v) && v.ort === groupName)
      : all.filter(v => String(v?.id) === String(vehicleId));
    const plan = planAssignment(board, selected, id, expectedSources);
    if (plan.error) return plan;
    const { target, changes } = plan;
    const card = target.card;
    const log = (action, changedCard, vehicle, note = "") => tx.append(
      LOG_FILE, EINSATZ_HEADERS,
      buildEinsatzLog({action, card: changedCard, einheit: formatVehicleDisplay(vehicle, null, String(vehicle.id)), note, board}),
      req, AUTO_IMPORT_LOG_OPTIONS
    );
    for (const {vehicle, source, already} of changes) {
      if (source) {
        source.card.assignedVehicles = source.card.assignedVehicles.filter(v => String(v) !== String(vehicle.id));
        await log("Einheit entfernt", source.card, vehicle, "Verschoben zu " + card.humanId);
      }
      if (!already) {
        card.assignedVehicles.push(vehicle.id);
        card.everVehicles = [...new Set([...(card.everVehicles || []), vehicle.id])];
        card.everVehicleLabels = {...card.everVehicleLabels, [String(vehicle.id)]: {
          label: vehicle.label || String(vehicle.id), ort: vehicle.ort
        }};
        await log("Einheit zugewiesen", card, vehicle,
          group ? "Sammelzuordnung " + groupName : source ? "Verschoben von " + source.card.humanId : "");
      }
    }
    if (changes.length && target.col === "neu") {
      target.arr.splice(target.i, 1);
      card.statusSince = new Date().toISOString();
      board.columns["in-bearbeitung"].items.unshift(card);
      await tx.append(LOG_FILE, EINSATZ_HEADERS, buildEinsatzLog({
        action: "Status gewechselt", card, from: board.columns.neu.name,
        to: board.columns["in-bearbeitung"].name, note: "durch Zuweisung", board
      }), req, AUTO_IMPORT_LOG_OPTIONS);
    }
    if (changes.length) await tx.saveBoard(board);
    return {card, changes, changedIds: [...new Set([card.id, ...changes.map(c => c.source?.card.id).filter(Boolean)])]};
  });
  if (result.error) return res.status(result.status).json({error: result.error});
  for (const name of new Set(result.changes.map(c => c.vehicle.ort).filter(Boolean))) {
    await markGroupAlertedResolved(name);
  }
  if (result.changes.length) {
    markActivity("vehicle:assign");
    try {
      const ov = await readOverrides();
      let changed = false;
      for (const {vehicle} of result.changes) if (Object.hasOwn(ov, vehicle.id)) {
        delete ov[vehicle.id]; changed = true;
      }
      if (changed) await writeOverrides(ov);
    } catch {}
  }
  res.json({ok: true, card: result.card, changedIds: result.changedIds});
}
app.post("/api/cards/:id/assign", requireBoardEdit, asyncRoute((req,res) => assignBoardResources(req,res)));
app.post("/api/cards/:id/assign-fire-brigade", requireBoardEdit, asyncRoute((req,res) => assignBoardResources(req,res,true)));

app.post("/api/cards/:id/unassign", requireBoardEdit, asyncRoute(async (req,res)=>{
  const { id }=req.params; const { vehicleId }=req.body||{};

  const result = await withBoardMutation(async tx => {
    const board=await ensureBoard();
    const ref=findCardRef(board,id);
    if(!ref) return { notFound: true };

    ref.card.assignedVehicles=(ref.card.assignedVehicles||[]).filter(v=>v!==vehicleId);
    await tx.saveBoard(board);
    const vmap=vehiclesByIdMap(await getAllVehicles());
    const veh = vmap.get(vehicleId);
    const labelStore = ref.card.everVehicleLabels || {};
    const einheitsLabel = formatVehicleDisplay(veh, labelStore[String(vehicleId)], vehicleId);
    await tx.append(
      LOG_FILE, EINSATZ_HEADERS,
      buildEinsatzLog({ action:"Einheit entfernt", card: ref.card, einheit: einheitsLabel, board }),
      req, { autoTimestampField:"Zeitpunkt", autoUserField:"Benutzer" }
    );
    return { board, card: ref.card };
  });
  if (result.notFound) return res.status(404).json({ error:"card not found" });
  const { board, card: unassignedCard } = result;


  try {
    await removeClonesByIds(new Set([vehicleId]), board);
  } catch (e) {
    await appendError("vehicle:cleanup-unassign", e);
  }
  markActivity("vehicle:unassign");
  res.json({ ok:true, card:unassignedCard });

  // Manuelle Koordinaten löschen, wenn das Fahrzeug vom Einsatz entfernt wird
  try {
    const ov = await readOverrides();
    if (ov[vehicleId]) {
      delete ov[vehicleId];
      await writeOverrides(ov);
    }
  } catch {}
}));

app.patch("/api/cards/:id/personnel", requireBoardEdit, asyncRoute(async (req,res)=>{
  const { id }=req.params; const { manualPersonnel }=req.body||{};

  if(manualPersonnel!==null&&manualPersonnel!==""&&manualPersonnel!==undefined){
    const n=Number(manualPersonnel);
    if(!Number.isFinite(n)||n<0) return res.status(400).json({ error:"manualPersonnel ungültig" });
  }

  const result = await withBoardMutation(async tx => {
    const board=await ensureBoard(); const ref=findCardRef(board,id);
    if(!ref) return { notFound: true };

    const vmap = vehiclesByIdMap(await getAllVehicles());
    const prevAuto = (ref.card.assignedVehicles||[]).reduce((s,vid)=>s+(vmap.get(vid)?.mannschaft??0),0);
    const prev = Number.isFinite(ref.card?.manualPersonnel) ? ref.card.manualPersonnel : prevAuto;

    if(manualPersonnel===null||manualPersonnel===""||manualPersonnel===undefined){
      delete ref.card.manualPersonnel;
    }else{
      ref.card.manualPersonnel=Number(manualPersonnel);
    }
    const next = Number.isFinite(ref.card.manualPersonnel) ? ref.card.manualPersonnel : computedPersonnel(ref.card, vmap);
    await tx.saveBoard(board);
    await tx.append(
      LOG_FILE, EINSATZ_HEADERS,
      buildEinsatzLog({action:"Personenzahl geändert",card:ref.card,note:`${prev}→${next}`,board}),
      req, {autoTimestampField:"Zeitpunkt",autoUserField:"Benutzer"}
    );
    return {card:ref.card};
  });
  if (result.notFound) return res.status(404).json({ error:"card not found" });
  const { card: updatedCard } = result;

  markActivity("personnel:update");
  res.json({ ok:true, card:updatedCard });
}));

app.patch("/api/cards/:id", requireBoardEdit, asyncRoute(async (req, res) => {
  const { id } = req.params;
  const updates = req.body || {};

  if (Object.hasOwn(updates, "cardKind") && !["incident", "section", "area"].includes(updates.cardKind)) {
    return res.status(400).json({error: "Ungültige Kachelart"});
  }
  // Pre-validate title outside lock to allow early return
  if (Object.prototype.hasOwnProperty.call(updates, "title")) {
    const nextTitle = String(updates.title || "").trim();
    if (!nextTitle) return res.status(400).json({ error: "Titel darf nicht leer sein" });
  }

  const result = await withBoardMutation(async tx => {
    const board = await ensureBoard();
    const ref = findCardRef(board, id);
    if (!ref) return { notFound: true };

    const prevSnapshot = {
      content: ref.card.content,
      humanId: ref.card.humanId,
      ort: ref.card.ort,
      typ: ref.card.typ,
      cardKind: cardKind(ref.card),
      isArea: !!ref.card.isArea,
      areaCardId: ref.card.areaCardId ? String(ref.card.areaCardId) : null,
      areaColor: ref.card.areaColor || null,
    };
    const prevAreaLabel = areaLabel(prevSnapshot, board);
    const prevLat = Number.isFinite(Number(ref.card.latitude)) ? Number(ref.card.latitude) : null;
    const prevLng = Number.isFinite(Number(ref.card.longitude)) ? Number(ref.card.longitude) : null;

    let changed = false;
    const notes = [];

    const formatCoords = (lat, lng) =>
      Number.isFinite(lat) && Number.isFinite(lng)
        ? `${lat.toFixed(5)}, ${lng.toFixed(5)}`
        : "—";

    if (Object.prototype.hasOwnProperty.call(updates, "title")) {
      const nextTitle = String(updates.title || "").trim();
      if (nextTitle !== ref.card.content) {
        notes.push(`Titel: ${ref.card.content || ""}→${nextTitle}`);
        ref.card.content = nextTitle;
        changed = true;
      }
    }

    if (Object.prototype.hasOwnProperty.call(updates, "ort")) {
      const nextOrt = String(updates.ort || "").trim();
      if (nextOrt !== (ref.card.ort || "")) {
        notes.push(`Ort: ${ref.card.ort || ""}→${nextOrt}`);
        ref.card.ort = nextOrt;
        changed = true;
      }
    }

    if (Object.prototype.hasOwnProperty.call(updates, "typ")) {
      const nextTyp = String(updates.typ || "").trim();
      if (nextTyp !== (ref.card.typ || "")) {
        notes.push(`Typ: ${ref.card.typ || ""}→${nextTyp}`);
        ref.card.typ = nextTyp;
        changed = true;
      }
    }

    if (Object.prototype.hasOwnProperty.call(updates, "description")) {
      const nextDescription = String(updates.description || "").trim();
      if (nextDescription !== (ref.card.description || "")) {
        notes.push("Notiz geändert");
        ref.card.description = nextDescription;
        changed = true;
      }
    }

    if (Object.prototype.hasOwnProperty.call(updates, "location")) {
      const nextLocation = String(updates.location || "").trim();
      if (nextLocation !== (ref.card.location || "")) {
        notes.push(`Adresse: ${(ref.card.location || "—")}→${nextLocation || "—"}`);
        ref.card.location = nextLocation;
        changed = true;
      }
    }

    const hasLatUpdate =
      Object.prototype.hasOwnProperty.call(updates, "latitude") ||
      Object.prototype.hasOwnProperty.call(updates, "lat");
    const hasLngUpdate =
      Object.prototype.hasOwnProperty.call(updates, "longitude") ||
      Object.prototype.hasOwnProperty.call(updates, "lng");

    let coordsChanged = false;
    if (hasLatUpdate) {
      const raw = Number(updates.latitude ?? updates.lat);
      const nextLat = Number.isFinite(raw) ? raw : null;
      if (nextLat !== (Number.isFinite(ref.card.latitude) ? Number(ref.card.latitude) : null)) {
        ref.card.latitude = nextLat;
        coordsChanged = true;
        changed = true;
      }
    }
    if (hasLngUpdate) {
      const raw = Number(updates.longitude ?? updates.lng);
      const nextLng = Number.isFinite(raw) ? raw : null;
      if (nextLng !== (Number.isFinite(ref.card.longitude) ? Number(ref.card.longitude) : null)) {
        ref.card.longitude = nextLng;
        coordsChanged = true;
        changed = true;
      }
    }

    if (coordsChanged) {
      notes.push(`Koordinaten: ${formatCoords(prevLat, prevLng)}→${formatCoords(ref.card.latitude, ref.card.longitude)}`);
    }

    const areaCards = listAreaCards(board).filter((c) => c.id !== ref.card.id);
    const areaIdSet = new Set(areaCards.map((c) => String(c.id)));
    const areaColorMap = new Map(areaCards.map((c) => [String(c.id), c.areaColor || null]));

    let areaChanged = false;
    let becameArea = null;
    if (Object.hasOwn(updates, "cardKind") || Object.hasOwn(updates, "isArea")) {
      const nextKind = Object.hasOwn(updates, "cardKind") ? updates.cardKind :
        (!!updates.isArea === ref.card.isArea ? cardKind(ref.card) : updates.isArea ? "section" : "incident");
      if (nextKind !== cardKind(ref.card)) {
        notes.push(`Kachelart: ${cardKind(ref.card)}→${nextKind}`);
        ref.card.cardKind = nextKind;
        changed = true;
        areaChanged = true;
      }
      const nextIsArea = nextKind !== "incident";
      if (nextIsArea !== ref.card.isArea) {
        ref.card.isArea = nextIsArea;
        changed = true;
        areaChanged = true;
        becameArea = nextIsArea;
        if (nextIsArea) {
          ref.card.areaCardId = null;
        }
      }
    }

    if (cardKind(ref.card) !== "section" && Object.prototype.hasOwnProperty.call(updates, "areaCardId")) {
      const raw = updates.areaCardId;
      let nextArea = null;
      if (raw) {
        const idStr = String(raw);
        if (!areaIdSet.has(idStr)) {
          return { badRequest: true, error: "Bereich ungültig" };
        }
        nextArea = idStr;
      }
      if (nextArea !== (ref.card.areaCardId ? String(ref.card.areaCardId) : null)) {
        ref.card.areaCardId = nextArea;
        changed = true;
        areaChanged = true;
      }
      const desiredColor = nextArea ? (areaColorMap.get(nextArea) || null) : null;
      if (!ref.card.isArea && desiredColor !== (ref.card.areaColor || null)) {
        ref.card.areaColor = desiredColor;
        changed = true;
      }
    }

    if (cardKind(ref.card) === "section") {
      ref.card.areaCardId = null;
    }

    let areaColorChanged = false;
    if (ref.card.isArea) {
      const hasColorUpdate = Object.prototype.hasOwnProperty.call(updates, "areaColor");
      const proposed = hasColorUpdate ? updates.areaColor : (ref.card.areaColor || DEFAULT_AREA_COLOR);
      const nextColor = normalizeAreaColor(proposed || DEFAULT_AREA_COLOR, DEFAULT_AREA_COLOR);
      if (nextColor !== ref.card.areaColor) {
        notes.push(`Farbe: ${(prevSnapshot.areaColor || "—")}→${nextColor}`);
        ref.card.areaColor = nextColor;
        changed = true;
        areaColorChanged = true;
      }
    } else {
      const currentArea = ref.card.areaCardId ? String(ref.card.areaCardId) : null;
      const nextColor = currentArea ? (areaColorMap.get(currentArea) || null) : null;
      if (nextColor !== (ref.card.areaColor || null)) {
        ref.card.areaColor = nextColor;
        changed = true;
        areaColorChanged = true;
      }
    }

    if (becameArea === true) {
      const ensured = ensureAreaHumanIdValue(ref.card.humanId, () => nextHumanNumber(board));
      if (ensured !== ref.card.humanId) {
        ref.card.humanId = ensured;
        changed = true;
      }
    } else if (becameArea === false && !ref.card.externalId) {
      const ensured = ensureManualHumanIdValue(ref.card.humanId, () => nextHumanNumber(board));
      if (ensured !== ref.card.humanId) {
        ref.card.humanId = ensured;
        changed = true;
      }
    }

    const cleared = [];
    if (prevSnapshot.cardKind === "section" && cardKind(ref.card) !== "section") {
      if (!ref.card.isArea && ref.card.areaColor) {
        ref.card.areaColor = null;
        changed = true;
      }
      for (const colKey of Object.keys(board.columns || {})) {
        for (const c of board.columns[colKey]?.items || []) {
          if (c.id === ref.card.id) continue;
          if (c.areaCardId && String(c.areaCardId) === String(ref.card.id)) {
            c.areaCardId = null;
            if (!c.isArea && c.areaColor) {
              c.areaColor = null;
            }
            cleared.push(c);
          }
        }
      }
      if (cleared.length) changed = true;
    }

    if (cardKind(ref.card) === "section" && (areaColorChanged || areaChanged)) {
      for (const colKey of Object.keys(board.columns || {})) {
        for (const c of board.columns[colKey]?.items || []) {
          if (!c || c.id === ref.card.id) continue;
          if (c.areaCardId && String(c.areaCardId) === String(ref.card.id)) {
            if (!c.isArea && c.areaColor !== ref.card.areaColor) {
              c.areaColor = ref.card.areaColor;
              changed = true;
            }
          }
        }
      }
    }

    const nextAreaLabel = areaLabel(ref.card, board);
    if (areaChanged && prevAreaLabel !== nextAreaLabel) {
      notes.push(`Abschnitt: ${prevAreaLabel || "—"}→${nextAreaLabel || "—"}`);
    }

    if (!changed) {
      return { unchanged: true, card: ref.card, board };
    }

    await tx.saveBoard(board);
    let actionLabel = "Einsatz aktualisiert";
    if (!ref.card.isArea && areaChanged && ref.card.areaCardId) {
      actionLabel = "Zu Abschnitt zugeordnet";
    }

    await tx.append(
      LOG_FILE,
      EINSATZ_HEADERS,
      buildEinsatzLog({
        action: actionLabel,
        card: ref.card,
        note: notes.join("; ") || "",
        board,
      }),
      req,
      { autoTimestampField: "Zeitpunkt", autoUserField: "Benutzer" }
    );

    if (becameArea === true) {
      await tx.append(
        LOG_FILE,
        EINSATZ_HEADERS,
        buildEinsatzLog({
          action: "Bereich aktiviert",
          card: ref.card,
          note: "Als Bereich markiert",
          board,
        }),
        req,
        { autoTimestampField: "Zeitpunkt", autoUserField: "Benutzer" }
      );
    } else if (becameArea === false) {
      await tx.append(
        LOG_FILE,
        EINSATZ_HEADERS,
        buildEinsatzLog({
          action: "Bereich deaktiviert",
          card: ref.card,
          note: "Bereich-Markierung entfernt",
          board,
        }),
        req,
        { autoTimestampField: "Zeitpunkt", autoUserField: "Benutzer" }
      );
    }

    if (cleared.length) {
      for (const c of cleared) {
        await tx.append(
          LOG_FILE,
          EINSATZ_HEADERS,
          buildEinsatzLog({
            action: "Bereich entfernt",
            card: c,
            note: `Bereich ${ref.card.humanId || ref.card.content || ref.card.id} nicht mehr verfügbar`,
            board,
          }),
          req,
          { autoTimestampField: "Zeitpunkt", autoUserField: "Benutzer" }
        );
      }
    }
    return { board, card: ref.card };
  });
  if (result.notFound) return res.status(404).json({ error: "card not found" });
  if (result.badRequest) return res.status(400).json({ error: result.error });
  if (result.unchanged) return res.json({ ok: true, card: result.card, board: result.board });
  const { board, card: updatedCard } = result;

  markActivity("card:update");
  res.json({ ok: true, card: updatedCard, board });
}));


// ---- Erledigt-Spalte leeren -----------------------------------
// Löscht alle Karten aus der "erledigt"-Spalte.
// Archiviert den Board-Stand davor (wie beim normalen Reset).
app.delete("/api/cards/erledigt", requireBoardEdit, asyncRoute(async (req, res) => {
  const result = await withBoardMutation(async tx => {
    const board = await ensureBoard();
    const erledigtItems = board.columns["erledigt"]?.items || [];
    if (!erledigtItems.length) return { count: 0, board, deletedCards: [] };

    // Board-Stand archivieren bevor Karten gelöscht werden
    await ensureDir(ARCHIVE_DIR);
    await writeFileAtomic(
      path.join(ARCHIVE_DIR, `board_erledigt_${tsFile()}-${crypto.randomUUID()}.json`),
      JSON.stringify(board, null, 2),
      "utf8"
    );

    // Karten logisch archivieren statt physisch löschen
    const archivedAt = new Date().toISOString();
    const deletedCards = [];
    for (const card of erledigtItems) {
      if (card.archived) continue; // bereits archiviert – überspringen
      card.archived = true;
      card.archivedAt = archivedAt;
      deletedCards.push(card);
    }
    await tx.saveBoard(board);
    // Pro gelöschter Karte einen eigenen CSV-Logeintrag — konsistent mit
    // allen anderen Board-Aktionen (Status-Wechsel, Zuweisung etc.)
    for (const card of deletedCards) {
      await tx.append(
        LOG_FILE,
        EINSATZ_HEADERS,
        buildEinsatzLog({
          action: "Erledigt gelöscht",
          card,
          from: "Erledigt",
          to: "",
          note: "Logisch archiviert (bleibt in board.json erhalten)",
          board,
        }),
        req,
        { autoTimestampField: "Zeitpunkt", autoUserField: "Benutzer" }
      );
    }
    return { count: deletedCards.length, board, deletedCards };
  });

  markActivity("cards:purge-done");
  res.json({ ok: true, count: result.count });
}));

// Board archivieren (data/archive/board_<ts>.json) und leeren, Einsatz-Log archivieren und neu beginnen.
// Genutzt von "Board zurücksetzen" UND vom Initialsetup/"Stab hochfahren" (Hook unten).
async function resetBoardWithArchive() {
  await withBoardLock(async () => {
    // Niemals einen leeren Cache-Fallback archivieren, wenn die Datei beschädigt ist.
    const board = (await readBoardStrict(BOARD_FILE)) ?? createEmptyBoard();
    await ensureDir(ARCHIVE_DIR);
    // Beide Archive müssen vor dem Reset vollständig existieren.
    await fileMutex.withLock(`csv:${path.resolve(LOG_FILE)}`, async () => {
    await ensureLogFile();
    const suffix = `${tsFile()}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await writeFileAtomic(path.join(ARCHIVE_DIR, `board_${suffix}.json`), JSON.stringify(board,null,2), "utf8");
    await fs.copyFile(LOG_FILE, path.join(ARCHIVE_DIR, `log_${suffix}.csv`), fs.constants.COPYFILE_EXCL);

    const fresh={ columns:{
      "neu":{name:"Neu",items:[]},
      "in-bearbeitung":{name:"In Bearbeitung",items:[]},
      "erledigt":{name:"Erledigt",items:[]}
    }};
    try { await commitBoardPair(BOARD_FILE,fresh,{resetLog:true}); }
    catch(e) { invalidateBoardCache(); throw e; }
    updateBoardCache(fresh);
    });
  });
}

app.post("/api/reset", User_requireAdmin, async (_req,res,next)=>{
  try { await withScenarioLifecycleLock(DATA_DIR,async()=>{await etbAutomation.syncLocked();await resetBoardWithArchive();}); res.json({ ok:true }); }
  catch (e) { next(e); }
});

// ===================================================================
// =                           NEARBY                                =
// ===================================================================
app.get("/api/nearby", async (req, res) => {
  const cardId   = String(req.query.cardId || "");
  let radiusKm;
  try{radiusKm=resolveNearbyRadius(req.query.radiusKm,await operationalPolicy.get());}
  catch(e){return res.status(e.status||503).json({ok:false,error:e.message});}

  const snapshot=operationalDomain?await operationalDomain.snapshot(async(_s,r)=>({board:await r.board(),vehicles:(await r.resourceView()).vehicles})):null;
  const board = operationalDomain?snapshot.board:await ensureBoard();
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

  const vehicles = operationalDomain?snapshot.vehicles:await getAllVehiclesMerged();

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

// Speichert manuell gesetzte Fahrzeug-Koordinaten in data/vehicles-overrides.json
app.patch("/api/vehicles/:id/position", requireBoardEdit, async (req,res)=>{
  const { id } = req.params;
  const { lat, lng, incidentId=null, source="manual" } = req.body||{};
  if (!Number.isFinite(+lat) || !Number.isFinite(+lng)) {
    return res.status(400).json({ ok:false, error:"lat/lng erforderlich" });
  }
  const saved=await withBoardLock(async()=>{
    if(!(await getAllVehicles()).some(v=>String(v.id)===id))return false;
    const ov=await readOverrides();
    ov[id]={lat:+lat,lng:+lng,source,...(incidentId?{incidentId}:{}),ts:Date.now()};
    await writeOverrides(ov);
    return true;
  });
  if(!saved)return res.status(404).json({ok:false,error:"Fahrzeug nicht gefunden"});
  markActivity("vehicle:move");
  res.json({ ok:true });
});

app.delete("/api/vehicles/:id/position", requireBoardEdit, async (req,res)=>{
  const { id } = req.params;
  const ov = await readOverrides();
  if (ov[id]) { delete ov[id]; await writeOverrides(ov); }
  res.json({ ok:true });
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
        const ts = operationalDomain?null:parseAutoPrintTimestamp(merged.lastRunAt);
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
    const info = formatAutoPrintInformation(item?.information ?? item?.beschreibung ?? "");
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
  const fileName = `auto-protokolle-${timestamp}${operationalDomain?"-"+crypto.randomUUID():""}.pdf`;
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
    return {scope:scopeOf(state),entries:await read.protocolEntries(),ended:state.status==="ended"};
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
    if(operationalDomain)return await runCoreAutoPrintCycle(cfg);
    const intervalMinutes = Math.max(cfg.intervalMinutes, AUTO_PRINT_MIN_INTERVAL_MINUTES);
    const intervalMs = intervalMinutes * 60_000;
    const now = Date.now();
    let since = Number.isFinite(cfg.lastRunAt) ? cfg.lastRunAt : now - intervalMs;
    if (!Number.isFinite(since) || since > now) since = now - intervalMs;
    const scope = cfg.entryScope === "all" ? "all" : "interval";
    const all = await readJson(PROTOCOL_JSON_FILE, []);
    const list = Array.isArray(all) ? all.slice() : [];
    const withMeta = list.map((item) => ({ item, createdAt: getProtocolCreatedAt(item) }));
    const filtered = scope === "all"
      ? withMeta
      : withMeta.filter(({ createdAt }) => Number.isFinite(createdAt) && createdAt > since && createdAt <= now);
    const sorted = filtered.slice().sort((a, b) => {
      const aTs = Number.isFinite(a.createdAt) ? a.createdAt : null;
      const bTs = Number.isFinite(b.createdAt) ? b.createdAt : null;
      if (aTs !== null && bTs !== null && aTs !== bTs) return aTs - bTs;
      if (aTs !== null && bTs === null) return -1;
      if (aTs === null && bTs !== null) return 1;
      const nrA = Number(a.item?.nr);
      const nrB = Number(b.item?.nr);
      if (Number.isFinite(nrA) && Number.isFinite(nrB) && nrA !== nrB) return nrA - nrB;
      return 0;
    });
    const relevant = sorted.map(({ item }) => item);
    const finiteDates = sorted
      .map(({ createdAt }) => (Number.isFinite(createdAt) ? createdAt : null))
      .filter((ts) => ts !== null);
    const rangeSince = scope === "all"
      ? (finiteDates.length ? Math.min(...finiteDates) : null)
      : since;
    if (!relevant.length){
      await writeAutoPrintCfg({ lastRunAt: now },"system:auto-print");
      return;
    }
    const { fileName } = await renderAutoPrintPdf(relevant, { since: rangeSince, until: now, scope });
    try {
      await sendAutoPrintToPrinter(fileName, cfg.printer);
    } catch (err) {
      await appendError("auto-print/print", err, { file: fileName, printer: cfg.printer || "(Standard)" });
      throw err;
    }
    await writeAutoPrintCfg({ lastRunAt: now },"system:auto-print");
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
async function startAutoPrintTimer(options){return autoPrintInitializer.start(options);}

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
    if(operationalDomain){await runCoreLinePrintCycle(cfg);linePrintLastRunAt=Date.now();return;}
    const entries = await readJson(PROTOCOL_JSON_FILE, []);
    await printNewProtocolLines({
      entries,
      stateFile: LINE_PRINT_STATE_FILE,
      printerName: cfg.linePrinter,
      cols: cfg.lineCols,
      normalizeChannel: normalizeProtocolChannel,
      normalizeDirection: normalizeProtocolDirection,
      normalizeNr: normalizeNrLabel,
    });
    linePrintLastRunAt = Date.now();
  } finally {
    linePrintRunning = false;
  }
}

const linePrintInitializer=createRetryInitializer({
  async initialize(_options,isCurrent){
    clearLinePrintTimer();
    const cfg=await readAutoPrintCfg();
    if(!isCurrent()||!cfg.lineEnabled||!cfg.linePrinter)return;
    const runner=async()=>{
      try{await restoreGate.run(runLinePrintCycle,"line-print");}
      catch(err){await appendError("auto-print/line",err,{printer:cfg.linePrinter});}
    };
    linePrintTimer=setInterval(runner,cfg.linePollSec*1000);
    linePrintTimer.unref?.();
    await runner(); // beim ersten Mal wird nur der aktuelle Stand gemerkt
  },
  onError:err=>appendError("auto-print/line-start",err),
});
async function startLinePrintTimer(){return linePrintInitializer.start();}

function collectAlertedTokens(value) {
  const tokens = [];
  const push = (input) => {
    const normalized = normalizeGroupNameForAlert(input);
    if (normalized) tokens.push(normalized);
  };

  if (value === null || value === undefined) return tokens;
  if (Array.isArray(value)) {
    for (const entry of value) push(entry);
    return tokens;
  }
  if (value && typeof value === "object") {
    for (const key of Object.keys(value)) push(key);
    return tokens;
  }
  if (typeof value === "string") {
    if (!value.trim()) return tokens;
    const replaced = value
      .replace(/[\u2022\u2023\u25E6\u2043\u2219•◆●■◦▪◉]/g, ",")
      .replace(/\s+\/\s+/g, ",")
      .replace(/\s+\|\s+/g, ",")
      .replace(/\s+·\s+/g, ",");
    for (const part of replaced.split(/[,;\n\r]+/)) push(part);
    return tokens;
  }

  push(String(value));
  return tokens;
}

function mergeAlertedValues(existingValue, incomingValue) {
  const seen = new Set();
  const merged = [];
  const append = (value) => {
    for (const token of collectAlertedTokens(value)) {
      if (seen.has(token)) continue;
      seen.add(token);
      merged.push(token);
    }
  };

  append(existingValue);
  append(incomingValue);

  return merged.join(", ");
}

async function updateGroupAlertedStatuses(alertedGroups) {
  try {
    await fileMutex.withLock("group-alerted", async () => {
      const prev = await readGroupAlerted().catch(() => ({}));
      const groupLocations = await configCatalogs.groupLocations();
      const normalizedAlerted = new Set(
        Array.from(alertedGroups || [])
          .map(normalizeGroupNameForAlert)
          .filter(Boolean)
      );
      const combined = new Set([
        ...Object.keys(prev || {}).map(normalizeGroupNameForAlert),
        ...Object.keys(groupLocations || {}).map(normalizeGroupNameForAlert),
        ...normalizedAlerted,
      ]);

      const next = {};
      for (const name of combined) {
        const normalized = normalizeGroupNameForAlert(name);
        if (!normalized) continue;

        if (normalizedAlerted.has(normalized)) {
          // Neue Alarmierung gilt immer – auch für Gruppen, die vorher auf "nicht alarmiert" standen
          next[normalized] = true;
        } else {
          next[normalized] = false;
        }
      }

      await writeGroupAlerted(next);
    });
  } catch (error) {
    await appendError("group-alerted/update", error);
  }
}

async function markGroupAlertedResolved(groupName) {
  const normalized = normalizeGroupNameForAlert(groupName);
  if (!normalized) return;

  try {
    await fileMutex.withLock("group-alerted", async () => {
      const prev = await readGroupAlerted().catch(() => ({}));
      if (Object.prototype.hasOwnProperty.call(prev || {}, normalized) && prev[normalized] === false) {
        return;
      }
      const next = { ...prev, [normalized]: false };
      await writeGroupAlerted(next);
    });
  } catch (error) {
    await appendError("group-alerted/resolve", error, { group: normalized });
  }
}

async function importFromFileOnce(filename=AUTO_DEFAULT_FILENAME,scope=null){
  const context=operationalDomain?{scope:scope??scopeOf(await operationalDomain.lifecycle.read()),recordedAt:new Date().toISOString()}:null;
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

  if(operationalDomain){
    const result=await createOperationalFetcher({domain:operationalDomain}).incidents({...context,items:arr});
    if(!result.stale)await onCoreCommitted({result,kind:"incidents",scope:context.scope});
    importLastFile=filename;
    const {weatherCards,...publicResult}=result;
    return {...publicResult,file:filename};
  }
  const weatherCards = [];
  const result = await withBoardMutation(async tx => {
    const board=await ensureBoard();
    let created=0, updated=0, skipped=0;
    const createdIds = [];   // IDs der in DIESEM Lauf angelegten Einsätze (Client: kein Ton beim Sofort-Import)
    const alertedGroups = new Set();
    let lastCreatedCard = null;

    try{
      for(const item of arr){
        const m=mapIncomingItemToCardFields(item);
        const incomingAlertedGroups = Array.from(extractAlertedGroupsFromItem(item));
        if (!m.externalId) {
          for (const groupName of incomingAlertedGroups) {
            alertedGroups.add(groupName);
          }
          skipped++;
          continue;
        }
        const existing=findCardByExternalId(board,m.externalId);
        const existingRef = existing ? findCardRef(board, existing.id) : null;
        const existingIsDone = existingRef?.col === "erledigt";
        if (!existingIsDone) {
          for (const groupName of incomingAlertedGroups) {
            alertedGroups.add(groupName);
          }
        }
        if(existing){
          const existingChanged = applyIncomingFieldsToCard(existing, m);
          if (existingChanged) {
            updated++;
            await appendAutoImportCsvLog({
              append: tx.append,
              action: "Einsatz aktualisiert (Auto-Import)",
              card: existing,
              columnKey: existingRef?.col,
              board,
            });
          }
        }else{
          const duplicateByCoords = findCardByCoordinates(board, m.latitude, m.longitude, ["neu", "in-bearbeitung"]);
          if (duplicateByCoords) {
            const duplicateRef = findCardRef(board, duplicateByCoords.id);
            const duplicateChanged = applyIncomingFieldsToCard(duplicateByCoords, m);
            if (duplicateChanged) {
              updated++;
              await appendAutoImportCsvLog({
              append: tx.append,
                action: "Einsatz aktualisiert (Auto-Import)",
                card: duplicateByCoords,
                columnKey: duplicateRef?.col,
                board,
              });
            }
            continue;
          }
          const now=new Date().toISOString();
          const importHumanId = `E-${nextHumanNumber(board)}`;
          const card={ id:uid(), content:m.content||"(ohne Titel)", createdAt:now, statusSince:now,
            assignedVehicles:[], everVehicles:[], everPersonnel:0,
            ort:m.ort, typ:m.typ, externalId:m.externalId, alerted:m.alerted,
            humanId: importHumanId,
            latitude:m.latitude, longitude:m.longitude,
            location: m.location || "",
            timestamp: m.timestamp || null,
            updated: m.updated ?? null,
            description: m.description || ""
          };
          board.columns["neu"].items.unshift(card);
          weatherCards.push(card);
          created++;
          createdIds.push(card.id);
          lastCreatedCard = card;
          await appendAutoImportCsvLog({
              append: tx.append,
            action: "Einsatz erstellt (Auto-Import)",
            card,
            columnKey: "neu",
            board,
          });
        }
      }

      await updateGroupAlertedStatuses(alertedGroups);
      await tx.saveBoard(board);
      return { ok:true, created, createdIds, updated, skipped, file:filename };
    }catch(e){
      await appendError("importFromFileOnce/loop", e);
      throw e;
    }
  });
  // Both manual and timer-based imports use this path; notify only after
  // the board and Lage_log.csv have successfully committed.
  if(result.created||result.updated)triggerEtbSync();
  importLastLoadedAt = Date.now();
  importLastFile = filename;
  for(const card of weatherCards) await handleWeatherIncidentAndSvgForNewCard(card,{source:"fetcher"});
  return result;
}

let autoTimer=null;
function clearAutoTimer(){ if(autoTimer){ clearInterval(autoTimer); autoTimer=null; } }
async function startAutoTimer(config){
  clearAutoTimer();
  const cfg=config??await readAutoCfg();
  if(!cfg.enabled||operationalDomain&&!cfg.demoMode) return;
  autoNextAt = Date.now() + resolveAutoIntervalMs(cfg.intervalSec);
  autoTimer=setInterval(()=>restoreGate.run(async ()=>{
    try{
      const current=await readAutoCfg();
      if(!current.enabled||operationalDomain&&!current.demoMode)return;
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
            await ffStart({ username: it.creds.username, password: it.creds.password, pollIntervalMs: pollMs, coreFetcher:!!operationalDomain });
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
    if(operationalDomain){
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
    if (update.lineEnabled === true && !before.lineEnabled) {
      // Beim Einschalten nicht das ganze bisherige Protokoll nachdrucken
      if(!operationalDomain)await resetLinePrintState(LINE_PRINT_STATE_FILE);
    } else if (update.lineEnabled === false) {
      linePrintLastRunAt = null;
    }
    if(operationalDomain&&(update.enabled===true&&!before.enabled||update.lineEnabled===true&&!before.lineEnabled)){
      const scope=scopeOf(await operationalDomain.lifecycle.read());
      await operationalDomain.atomic({scope},async tx=>{
        const entries=await tx.protocol.list();
        const lastNr=entries.reduce((max,item)=>Math.max(max,item.gz),0);
        for(const mode of ["auto","line"]){
          if(mode==="auto"?update.enabled===true&&!before.enabled:update.lineEnabled===true&&!before.lineEnabled)
            await tx.protocol.advancePrintCursor({mode,lastNr,lastRunAt:Date.now(),actor:scheduledPrintActor});
        }
      });
    }
    const next = await writeAutoPrintCfg(update,req.user?.id);
    if(operationalDomain)next.lastRunAt=(await operationalDomain.snapshot((_s,r)=>r?.printCursor({mode:"auto"})??null))?.lastRunAt??null;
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
    const scope=operationalDomain?expectedScope(req):null;
    if(operationalDomain)await operationalDomain.atomic({scope},async()=>{});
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
          pollIntervalMs: pollMs,coreFetcher:!!operationalDomain,expectedScope:scope,
        });
        markActivity("fetcher:run-once");
        if(operationalDomain)return res.json({...run.result,file:AUTO_DEFAULT_FILENAME});
      } catch (err) {
        await appendError("triggerOnce/fetcher-once", err);
        return res.status(500).json({ ok:false, error: err.message || "Fetcher konnte nicht gestartet werden" });
      }
    }

    if(operationalDomain&&!cfg.demoMode){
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
app.post("/api/ff/start", async (_req,res)=>{
  try{
    const cfg = await readAutoCfg();
    if (!cfg.enabled) return res.status(403).json({ ok:false, error:"Auto-Import ist deaktiviert" });
    if (cfg.demoMode) {
      return res.status(403).json({ ok:false, error:"Demomodus aktiv – Fetcher darf nicht gestartet werden" });
    }

    const it = await User_getGlobalFetcher();
    if (!it?.creds?.username || !it?.creds?.password) {
      return res.status(400).json({ ok:false, error:"Keine globalen Fetcher-Zugangsdaten hinterlegt" });
    }

    const st = await ffStart({
      username: it.creds.username,
      password: it.creds.password,
      pollIntervalMs: resolveAutoIntervalMs(cfg.intervalSec),coreFetcher:!!operationalDomain
    });
    markActivity("ff/start");
    importLastLoadedAt = null;
    importLastFile     = AUTO_DEFAULT_FILENAME;
    autoNextAt         = null;
    res.json({ ok:true, status:st });
  } catch (e) {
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
  const snapshot=operationalDomain?await operationalDomain.snapshot(async(_s,r)=>({board:await r.board(),vehicles:(await r.resourceView()).vehicles})):null;
  const board=operationalDomain?snapshot.board:await ensureBoard();
  const vmap=vehiclesByIdMap(operationalDomain?snapshot.vehicles:await getAllVehicles());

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
      const entries = ids.map(id => formatVehicleDisplayById(id, vmap, labelStore));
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

app.use(operationalDomain?createIncidentUploadsRoutes({domain:operationalDomain,onCommitted:onCoreCommitted}):incidentUploadsRoutes);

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
    const upstream = await fetch(`${WMS_UPSTREAM}/wms${qs}`);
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
    res.json({ markers: await loadWmsBoardFeatures(DATA_DIR,{readSnapshot:readWmsBoardSnapshot}) });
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
    const dir = path.join(DATA_DIR, "lage_export");
    await fs.mkdir(dir, { recursive: true });
    const fileName = `lagekarte_aktuell.${ext}`;
    await fs.writeFile(path.join(dir, fileName), buf); // überschreibt die vorhandene Datei
    console.log(`[Lagekarte] Export überschrieben: ${fileName} (${buf.length} B)`);
    res.json({ ok: true, file: fileName, bytes: buf.length });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Aktuelle Lagekarte-Export-Datei herunterladen (neueste lagekarte_aktuell.*)
app.get("/api/lagekarte/export", async (req, res) => {
  try {
    const dir = path.join(DATA_DIR, "lage_export");
    let files;
    try { files = await fs.readdir(dir); } catch { files = []; }
    const matches = files.filter((f) => f.startsWith("lagekarte_aktuell."));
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
    res.status(500).json({ ok: false, error: err.message });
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

// Replay a committed pair before accepting requests or starting periodic jobs.
if(operationalDomain&&!restoreGate.active){
  const state=await operationalDomain.lifecycle.read();
  if(!state.scenario_id)await operationalDomain.lifecycle.prepareNormal({id:"normal_"+crypto.randomUUID(),title:"Normalbetrieb",stab:"BFKDO",
    actor:{id:"system:startup",label:"System"},templates:await configCatalogs.unitTemplates()});
  await reconcileCoreTemplates();
}else if(!operationalDomain)await withBoardLock(async () => {});
httpServer.listen(PORT, async ()=>{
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
  if(!operationalDomain){
    await startMailScheduleTimer({ immediate: true });
    await startApiScheduleTimer({ immediate: true });
  }
});

// Routen aus Aufgaben-Board
if(!operationalDomain){
  app.use("/api/aufgaben", User_requireAuth, aufgabenRoutes);
  app.use("/api/aufgaben", User_requireAuth, aufgabenFilesRoutes);
}

 // Admin-Maintenance: DATA_DIR an Routes durchreichen (synchron zu server.js)
 process.env.DATA_DIR = DATA_DIR;
import createAdminMaintenanceRoutes from "./routes/userAdminMaintenanceRoutes.js";
if(!operationalDomain)app.use(
  "/api/user/admin",
  User_requireAdmin,
  createAdminMaintenanceRoutes({
    baseDir: DATA_DIR,
    onSetupComplete: async () => {
      invalidateBoardCache();
      if (typeof invalidateVehiclesCache === "function") {
        invalidateVehiclesCache();
      }
    },
  })
);

// Automatische Sicherung + Rücksicherung (Admin) – siehe services/backupService.js
import { createBackupService } from "./services/backupService.js";
import { User_invalidateAllSessions } from "./User_auth.mjs";
import { User_lockMaster } from "./User_store.mjs";
import createAdminBackupRoutes from "./routes/adminBackupRoutes.js";
import { closePostgresPoolsAndCaches, resumePostgresPools } from "./services/postgresRestoreMaintenance.js";

const databaseQuiesce = {
  get active() { return restoreGate.active; },
  async enter() {
    await restoreGate.enter(15000);
    try {
      assertRestoreProcessesStopped({fetcher:ffStatus(), ...chatbotStatus()});
      if(process.env.EINFO_EXTERNAL_WRITERS === "1") throw Object.assign(new Error("Externe Schreiber vor Rücksicherung stoppen."),{status:409});
      if(operationalDomain){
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
    if(role==="config"){
      // Restored session tokens must never revive. Reopen verified pools with
      // the application gate still closed before invalidating sessions.
      User_lockMaster();
      await resumePostgresPools();
      await User_invalidateAllSessions();
      maintenanceDiagnostics.clear();
      io.disconnectSockets(true);
    }
  },
  async leave() {
    await resumePostgresPools();
    maintenanceCoreStatus=null;
    invalidateVehiclesCache();invalidateBoardCache();markCoreTemplatesDirty();
    await mailboxService.reload({force:true});maintenanceDiagnostics.clear();restoreGate.leave();
  },
};
import { invalidateProtocolCache } from "./routes/protocol.js";
const backupService = createBackupService({
  dataDir: DATA_DIR,
  coreMode:!!operationalDomain,
  audit:createDatabaseAudit(DATA_DIR),
  maintenance:()=>restoreGate.active,
  quiesce: {
    enter: async () => {
      await restoreGate.enter(15000);
      try {
        assertRestoreProcessesStopped({ fetcher:ffStatus(), ...chatbotStatus() });
        if (process.env.EINFO_EXTERNAL_WRITERS === "1") throw Object.assign(new Error("Externe Schreiber müssen vor Rücksicherung gestoppt und EINFO_EXTERNAL_WRITERS für das Wartungsfenster deaktiviert werden"),{status:409});
        await maintenanceDiagnostics.capture();
      } catch(e) { maintenanceDiagnostics.clear(); restoreGate.leave(); throw e; }
    },
    leave: () => { maintenanceDiagnostics.clear(); restoreGate.leave(); },
  },
  onRestored: async ({ files = [] } = {}) => {
    invalidateBoardCache();
    if (typeof invalidateVehiclesCache === "function") invalidateVehiclesCache();
    invalidateProtocolCache();
    // Mail-Konfiguration (SMTP/IMAP) liegt im Speicher-Cache -> neu einlesen
    // Postfächer (Zugangsdaten, Abruf) und Dateiablage (Ersteller-Infos) aus dem wiederhergestellten Stand (Codex-Review #830)
    try { await mailboxService.reload({force:true}); } catch (e) { console.warn("[backup] mailbox reload:", e?.message); }
    try { filesService.invalidate(); } catch (e) { console.warn("[backup] files invalidate:", e?.message); }
    // Texteingabe-Schalter (Wortvorschläge/Rechtschreibung) liegen im Speicher -> neu einlesen.
    // textInputService wird weiter unten angelegt; eine Rücksicherung ist erst nach dem Serverstart möglich.
    try { await textInputService.loadConfig(); } catch (e) { console.warn("[backup] textInput loadConfig:", e?.message); }
    // Timer-gesteuerte Dienste aus der wiederhergestellten Konfiguration neu starten (Starter räumen alte Timer selbst ab)
    for (const [label, fn] of [
      ["auto-import", () => startAutoTimer()],
      ["auto-print", () => startAutoPrintTimer()],
      ["line-print", () => startLinePrintTimer()],
      ["mail-schedule", () => startMailScheduleTimer({ immediate: false })],
      ["api-schedule", () => startApiScheduleTimer({ immediate: false })],
      ["ai-analysis", () => syncAiAnalysisLoop()],
    ]) {
      try { await fn(); } catch (e) { console.warn(`[backup] Neustart ${label}:`, e?.message); }
    }
  },
});
app.use("/api/admin/backup", createAdminBackupRoutes({ service: backupService, databaseQuiesce, databaseJournal, dataDir:DATA_DIR }));
if (!databaseRecoveryRequired && process.env.BACKUP_AUTO !== "off") backupService.start();

// Admin-Filtering: Hybrid-Filtersystem (Regeln + Context-Fingerprint + Lernen)
import adminFilteringRouter from "./routes/admin_filtering.js";
if(!operationalDomain)app.use("/api/admin/filtering-rules", User_requireAuth, adminFilteringRouter);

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

// E-Mail-Postfächer (Dienst oben bei der Anmeldung angelegt)
app.use("/api/mailbox", User_requireAuth, createMailboxRoutes({ service: mailboxService, files: filesService }));
app.use("/api/admin/mailbox", User_requireAuth, createAdminMailboxRoutes({ service: mailboxService }));
if(!operationalDomain)mailboxService.start().catch((e) => console.warn("[mailbox] Start fehlgeschlagen:", e.message));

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
app.use("/api/contacts", User_requireAuth, createContactsRouter({ dataDir: DATA_DIR }));
// Einzugsgebiete (INSPIRE, PostGIS) – GeoJSON für Lagekarte; unabhängig von der KI
app.use("/api/hydro", User_requireAuth, createHydroRoutes({ dataDir: DATA_DIR }));
// Wetter (GeoSphere Austria) – Layer in der Lagekarte + Daten für die KI; Konfiguration: Config-Datenbank (Modul weather)
app.use("/api/weather", User_requireAuth, createWeatherRoutes({ dataDir: DATA_DIR, requireAdmin: User_requireAdmin, runBackground: fn=>restoreGate.run(fn,"weather") }));
app.use("/api/pegel", User_requireAuth, createPegelRoutes({ dataDir: DATA_DIR, requireAdmin: User_requireAdmin, runBackground: fn=>restoreGate.run(fn,"pegel") })); // Pegel
app.use("/api/lagekarte/start", User_requireAuth, createLagekarteStartRoutes({ dataDir: DATA_DIR, requireAdmin: User_requireAdmin })); // Lagekarte: Startansicht

// Fehler-Middleware zuletzt, auch für die später eingebundenen Router.
app.use(async (err, req, res, next) => {
  if (res.headersSent) return next(err);
  try { await appendError(`${req.method} ${req.url}`, err, { code: err?.code || "" }); } catch {}
  const status = Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599 ? err.status : 500;
  res.status(status).json({ ok: false, error: status === 500 ? "Interner Serverfehler" : String(err.message || "Fehler") });
});
