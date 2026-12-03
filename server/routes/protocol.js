import { roleApps } from "../utils/roleApps.mjs";
import { appendProtocolCache } from "../utils/protocolAppendCache.mjs";
import { fileVersion } from "../utils/versionedJson.mjs";
import { protectAsyncHandlers } from "../utils/asyncRoute.mjs";
// server/routes/protocol.js
import fs from "fs";
import { isProtocolCoreFieldPath, msCanEditCoreFields } from "../utils/protocolCoreEdit.mjs";
import fsp from "fs/promises";
import path from "path";
import express from "express";
import { randomUUID } from "crypto";
import { resolveUserName } from "../auditLog.mjs";
import {
  User_authMiddleware,
  User_requireAuth,
  User_isAnyRoleOnline,
  USER_ONLINE_ROLE_ACTIVE_LIMIT_MS,
  User_onSessionDestroyed,
} from "../User_auth.mjs";
import { User_initStore } from "../User_store.mjs";
import { ensureTaskForRole, loadBoard, saveBoard, withAufgBoardLock } from "../utils/tasksService.mjs";
import { CSV_HEADER, ensureCsvStructure, appendHistoryEntriesToCsv, ensureCreateRowInCsv } from "../utils/protocolCsv.mjs";
import { DATA_ROOT } from "../utils/pdfPaths.mjs";
import { writeFileAtomic, writeJsonWithBackup, readJsonArrayWithBackup, readJsonArrayStrict, withProtocolLock } from "../utils/atomicFile.mjs";
import { captureBusinessContext, subjectFromInformation } from "../utils/geschaeftsbuch.mjs";
import { requireJournalPermission } from "./journalDownloads.js";
import { allocateNextNr, findDuplicateNrs } from "../utils/protocolNr.mjs";
import { runInitialSetup } from "../utils/initialsetup.mjs";
import { withScenarioLifecycleLock } from "../utils/scenarioLifecycle.mjs";
import { readPendingStabStart, resumeStabStart } from "../utils/stabStartTransition.mjs";
import { withBoardFiles } from "../utils/boardTransaction.mjs";
import { createEtbService } from "../utils/einsatztagebuch.mjs";
import { withEinfoDbClient } from "../services/contactsDb.js";
import { setStabStatus, STAB_STATUS_REL } from "../utils/stabStatus.mjs";
import { fileMutex } from "../utils/fileMutex.mjs";
import { sanitizeClientRequestId, findByClientRequestId, findContentDuplicate } from "../utils/protocolDuplicates.mjs";
import { sanitizeDirectCommunication, hasDirectCommunication } from "../utils/directCommunication.mjs";

const isLage = v => /^(lage|lagemeldung)$/i.test(String(v || ""));
const infoText = x => String(x?.information ?? x?.INFORMATION ?? x?.beschreibung ?? x?.text ?? x?.ERGAENZUNG ?? "").trim();
const taskType = x => /^(auftrag|lage|lagemeldung)$/i.test(String(x?.infoTyp ?? x?.TYP ?? x?.type ?? ""));

// ---- S2 safety-net helpers for incoming Lage entries -------------------------
const _norm = (s) => String(s ?? "").trim();
const _isFreeRow = (r) => _norm(r?.massnahme) === "" && _norm(r?.verantwortlich) === "";
const _isIncomingLageEntry = (e) =>
  isLage(e?.infoTyp) && isEingang(e?.uebermittlungsart) && _norm(e?.anvon).toUpperCase() !== "S2";
function ensureS2InNextFreeRow(entry) {
  if (!_isIncomingLageEntry(entry)) return;
  const m = Array.isArray(entry.massnahmen) ? entry.massnahmen : (entry.massnahmen = []);
  if (m.some((r) => _norm(r?.verantwortlich).toUpperCase() === "S2")) return;
  const idx = m.findIndex(_isFreeRow);
  if (idx >= 0) { m[idx] = { ...m[idx], verantwortlich: "S2" }; }
  else { m.push({ massnahme: "", verantwortlich: "S2", done: false }); }
}

const trimRoleLabel = (value) => String(value ?? "").trim();
const canonicalRoleId = (value) => {
  const raw = trimRoleLabel(value);
  if (!raw) return "";
  const match = raw.match(/\b(S[1-6]|EL|LTSTB)\b/i);
  if (match) return match[1].toUpperCase();
  return raw.replace(/\s+/g, "").toUpperCase();
};

const normalizeRoleValue = (value) => (typeof value === "string" ? value.trim() : "");
const sanitizeZu = (value) => (typeof value === "string" ? value.trim() : "");
const splitLegacyProtocolNumber = (value) => {
  if (value == null) return null;
  const raw = typeof value === "number" ? String(value) : String(value || "").trim();
  if (!raw) return null;

  const match = raw.match(/^\s*(\d+)\s*(?:[-/]|ZU[:\s-]*)\s*(.+)$/i);
  if (!match) return null;

  const nrPart = Number(match[1]);
  let zuPart = sanitizeZu(match[2]);
  if (/^ZU\b/i.test(zuPart)) {
    zuPart = sanitizeZu(zuPart.replace(/^ZU[:\s-]*/i, ""));
  }

  const nrValue = Number.isFinite(nrPart) ? nrPart : match[1];
  return { nr: nrValue, zu: zuPart };
};
const resolveActorRole = (req) => {
  const direct = normalizeRoleValue(req?.user?.role);
  if (direct) return direct;
  const headers = req?.headers || {};
  const headerCandidates = [
    headers["x-role-id"],
    headers["x-user-role"],
    headers["x-auth-role"],
  ];
  for (const cand of headerCandidates) {
    const role = normalizeRoleValue(cand);
    if (role) return role;
  }
  const bodyRole = normalizeRoleValue(req?.body?.role ?? req?.body?.userRole);
  if (bodyRole) return bodyRole;
  return "";
};

const CONFIRM_ROLES = new Set(["LTSTB", "LTSTBSTV", "S3"]);
const PRIMARY_CONFIRM_ROLES = new Set(["LTSTB", "LTSTBSTV"]);
const BACKUP_CONFIRM_ROLE = "S3";
const defaultConfirmation = () => ({ confirmed: false, by: null, byRole: null, at: null });
const normalizeConfirmation = (value) => {
  if (!value || typeof value !== "object" || !value.confirmed) return defaultConfirmation();
  const by = typeof value.by === "string" && value.by.trim() ? value.by.trim() : null;
  const rawRole = typeof value.byRole === "string" && value.byRole.trim() ? value.byRole.trim() : null;
  const byRole = canonicalRoleId(rawRole) || rawRole || null;
  let at = null;
  if (Number.isFinite(value.at)) {
    at = Number(value.at);
  } else if (value.at) {
    const parsed = Date.parse(value.at);
    if (Number.isFinite(parsed)) at = parsed;
  }
  return { confirmed: true, by, byRole, at };
};
const collectActorRoles = (req) => {
  const roles = new Set();
  const add = (raw) => {
    const id = canonicalRoleId(raw);
    if (id) roles.add(id);
  };
  add(req?.user?.role);
  if (Array.isArray(req?.user?.roles)) {
    for (const r of req.user.roles) {
      if (!r) continue;
      if (typeof r === "string") add(r);
      else if (typeof r?.id === "string") add(r.id);
      else if (typeof r?.role === "string") add(r.role);
    }
  }
  add(resolveActorRole(req));
  return roles;
};
const sanitizeConfirmation = (input, { existing, identity, actorRoles }) => {
  const existingNorm = normalizeConfirmation(existing);
  const existingRole = existingNorm.confirmed ? canonicalRoleId(existingNorm.byRole) || existingNorm.byRole || null : null;
  const actorHasExistingRole = existingRole
    ? actorRoles.has(existingRole) ||
      (existingRole === BACKUP_CONFIRM_ROLE && [...actorRoles].some((roleId) => PRIMARY_CONFIRM_ROLES.has(roleId)))
    : false;
  const ltStbAvailable = User_isAnyRoleOnline(
    [...PRIMARY_CONFIRM_ROLES],
    { activeWithinMs: USER_ONLINE_ROLE_ACTIVE_LIMIT_MS },
  );
  const actorConfirmRoles = [...actorRoles]
    .filter((roleId) => CONFIRM_ROLES.has(roleId))
    .filter((roleId) => roleId !== BACKUP_CONFIRM_ROLE || !ltStbAvailable);
  const hasConfirmPermission = actorConfirmRoles.length > 0;

  if (!input || typeof input !== "object") {
    return existingNorm.confirmed ? existingNorm : defaultConfirmation();
  }

  const requestedConfirmed = !!input.confirmed;

  if (requestedConfirmed) {
    if (existingNorm.confirmed) return existingNorm;
    if (!hasConfirmPermission) {
      const err = new Error("CONFIRM_NOT_ALLOWED");
      err.status = 403;
      throw err;
    }
    const requestedRole = actorConfirmRoles[0];
    if (!requestedRole) {
      const err = new Error("CONFIRM_NOT_ALLOWED");
      err.status = 403;
      throw err;
    }
    const displayName = identity?.displayName || identity?.username || identity?.userId || null;
    return {
      confirmed: true,
      by: displayName,
      byRole: requestedRole,
      at: Date.now(),
    };
  }

  if (existingNorm.confirmed && !actorHasExistingRole) {
    const err = new Error("CONFIRM_LOCKED");
    err.status = 403;
    throw err;
  }

  return defaultConfirmation();
};

function collectMeasureRoles(item) {
  const roles = new Map();
  const baseAnVon = titleFromAnVon(item);
  const desc = infoText(item);
  for (const measure of item?.massnahmen || []) {
    const label = trimRoleLabel(measure?.verantwortlich);
    if (!label) continue;
    const key = canonicalRoleId(label);
    if (!key) continue;
    const title = `${baseAnVon} ${String(measure?.massnahme ?? "").trim()}`.trim() || baseAnVon;
    if (!roles.has(key)) roles.set(key, { label, title });
  }
  return { roles, baseAnVon, desc };
}
const rolesOf = x => {
  const set = new Set();
  // 1) explizit angegebene Rollen
  if (Array.isArray(x?.verantwortliche)) {
    x.verantwortliche.forEach((r) => set.add(String(r).trim()));
  }
  // 2) Maßnahmen-Verantwortliche
  (x?.massnahmen || []).forEach((m) => {
    if (m?.verantwortlich) set.add(String(m.verantwortlich).trim());
  });
  return [...set].filter(Boolean);
};

// ► Datenpfad aus zentraler Konfiguration (z.B. via DATA_DIR)
const DATA_DIR   = DATA_ROOT;   // => <repo>/server/data oder konfigurierter Pfad
const CSV_FILE   = path.join(DATA_DIR, "protocol.csv");
const JSON_FILE  = path.join(DATA_DIR, "protocol.json");
const ROLES_FILE = path.join(DATA_DIR, "user", "User_roles.json");
const PROTOCOL_APP_ID = "protokoll";
const AUFGABEN_APP_ID = "aufgabenboard";
const TASK_OVERRIDE_HEADER = "x-protocol-task-override";
const TRUE_HEADER_VALUES = new Set(["1", "true", "yes", "on"]);

User_initStore(DATA_DIR);

const router = protectAsyncHandlers(express.Router());
const SECURE_COOKIES = process.env.KANBAN_COOKIE_SECURE === "1";
router.use(User_authMiddleware({ secureCookies: SECURE_COOKIES }));
router.use(User_requireAuth);

async function loadRolesVAny() {
  try {
    const raw = JSON.parse(await fsp.readFile(ROLES_FILE, "utf8"));
    const arr = Array.isArray(raw) ? raw : (Array.isArray(raw?.roles) ? raw.roles : []);
    return arr
      .map((entry) => {
        if (!entry) return null;
        const idSource = entry.id ?? entry.label ?? "";
        const canonicalId = canonicalRoleId(idSource) || trimRoleLabel(idSource).toUpperCase();
        if (!canonicalId) return null;
        const apps = roleApps(entry);
        return { id: canonicalId, apps };
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function userHasAppEditPermission(req, appId) {
  const actorRoles = collectActorRoles(req);
  if (!actorRoles.size) return false;
  const roles = await loadRolesVAny();
  const roleMap = new Map();
  for (const role of roles) {
    if (!role?.id) continue;
    if (!roleMap.has(role.id)) roleMap.set(role.id, role);
  }
  for (const roleId of actorRoles) {
    const role = roleMap.get(roleId);
    if (!role) continue;
    const level = role.apps?.[appId];
    if (typeof level !== "string") continue;
    if (level.toLowerCase() === "edit") return true;
  }
  return false;
}

async function userHasProtocolEditPermission(req) {
  if (await userHasAppEditPermission(req, PROTOCOL_APP_ID)) {
    return true;
  }

  // Fallback: Ist kein LtStb/LtStbStv online, darf S3 bearbeiten
  const actorRoles = collectActorRoles(req);
  if (!actorRoles.has("S3")) return false;

  const ltStbAvailable = User_isAnyRoleOnline(
    ["LTSTB", "LTSTBSTV"],
    { activeWithinMs: USER_ONLINE_ROLE_ACTIVE_LIMIT_MS }
  );

  return !ltStbAvailable;
}

async function userHasAufgabenboardEditPermission(req) {
  return userHasAppEditPermission(req, AUFGABEN_APP_ID);
}

function hasTaskOverrideRequest(req) {
  const headerValue = req?.get?.(TASK_OVERRIDE_HEADER) ?? req?.headers?.[TASK_OVERRIDE_HEADER];
  if (headerValue == null) return false;
  const value = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (typeof value !== "string") return false;
  return TRUE_HEADER_VALUES.has(value.trim().toLowerCase());
}

const LOCK_TTL_MS = 5 * 60 * 1000; // 5 Minuten
const activeLocks = new Map(); // nr -> { userId, username, displayName, lockedAt, expiresAt }

const releaseLocksForUser = (userId) => {
  const targetId = userId == null ? null : String(userId).trim();
  if (!targetId) return 0;
  let removed = 0;
  for (const [nr, info] of activeLocks.entries()) {
    const lockUserId = info?.userId == null ? null : String(info.userId).trim();
    if (lockUserId && lockUserId === targetId) {
      activeLocks.delete(nr);
      removed += 1;
    }
  }
  return removed;
};

User_onSessionDestroyed((session) => {
  if (!session) return;
  const userId = session?.userId ?? null;
  if (userId) releaseLocksForUser(userId);
});

const describeLock = (lock) => {
  if (!lock) return null;
  return {
    userId: lock.userId ?? null,
    username: lock.username ?? null,
    lockedBy: lock.displayName || lock.username || "Unbekannt",
    lockedAt: lock.lockedAt ?? null,
    expiresAt: lock.expiresAt ?? null,
  };
};

const cleanupExpiredLocks = () => {
  const now = Date.now();
  for (const [nr, info] of activeLocks.entries()) {
    if (!info || !info.expiresAt || info.expiresAt <= now) {
      activeLocks.delete(nr);
    }
  }
};

const resolveUserIdentity = (req) => {
  const user = req?.user || {};
  const userId =
    user?.id != null
      ? String(user.id)
      : user?.username
        ? String(user.username)
        : null;
  const username = user?.username ? String(user.username) : null;
  const displayName =
    resolveUserName(req) ||
    (typeof user?.displayName === "string" && user.displayName.trim()) ||
    username ||
    (userId != null ? `ID ${userId}` : "");
  return {
    userId,
    username,
    displayName: displayName || "Unbekannt",
  };
};

const titleFromAnVon = (o) =>
  String(
    o?.anvon ?? o?.an_von ?? o?.anVon ??
    o?.name_stelle ?? o?.nameStelle ?? o?.name ?? ""
  ).trim() || "An/Von";

const isEingang = v => {
  const x = (v?.ein ?? v)?.toString().trim().toLowerCase();
  return x === "true" || x === "1" || x === "x" || x === "eingang";
};

// ==== Files sicherstellen ====
let ensureFilesPromise = null;
function ensureFiles() {
  if (!ensureFilesPromise) {
    ensureFilesPromise = (async () => {
      try {
        await fsp.mkdir(DATA_DIR, { recursive: true });
        try {
          await fsp.access(JSON_FILE, fs.constants.F_OK);
        } catch (e) {
          if(e.code!=="ENOENT")throw e;
          // Fehlt protocol.json, aber es gibt noch protocol.json.bak, darf KEIN leeres "[]" angelegt
          // werden – readAllJson() stellt dann aus dem Backup wieder her.
          const hasBackup = await fsp.access(`${JSON_FILE}.bak`, fs.constants.F_OK).then(() => true, err => {if(err.code==="ENOENT")return false;throw err;});
          if (!hasBackup) {try{await fsp.writeFile(JSON_FILE,"[]",{encoding:"utf8",flag:"wx"});}catch(err){if(err.code!=="EEXIST")throw err;}}
        }
        try {
          await fsp.access(CSV_FILE, fs.constants.F_OK);
        } catch (e) {
          if(e.code!=="ENOENT")throw e;
          // CRLF-Zeilenende für maximale Excel-Kompatibilität
          try{await fsp.writeFile(CSV_FILE,CSV_HEADER.join(";")+"\r\n",{encoding:"utf8",flag:"wx"});}catch(err){if(err.code!=="EEXIST")throw err;}
        }
      } catch (err) {
        ensureFilesPromise = null;
        throw err;
      }
    })();
  }
  return ensureFilesPromise;
}

// Migration: id + printCount + history ergänzen
function migrateMeta(arr) {
  let changed = false;
  for (const it of arr) {
    if (!it.id) { it.id = randomUUID(); changed = true; }
    if (!Array.isArray(it.history)) { it.history = []; changed = true; }
    else {
      let historyChanged = false;
      for (const entry of it.history) {
        if (!entry || entry.action !== PRINT_HISTORY_ACTION) continue;
        const before = entry.printCount;
        normalizePrintHistoryEntry(entry);
        if (before !== entry.printCount) historyChanged = true;
      }
      if (historyChanged) changed = true;
    }
    const historyPrintSum = sumPrintHistory(it.history);
    if (typeof it.printCount !== "number" || it.printCount !== historyPrintSum) {
      it.printCount = historyPrintSum;
      changed = true;
    }
    if (typeof it.createdBy === "undefined") {
      const creatorFromHistory = it.history.find?.(h => h?.action === "create" && h?.by)?.by;
      it.createdBy = creatorFromHistory || it.lastBy || null;
      changed = true;
    }
    if (typeof it.DuMeBest !== "boolean") { it.DuMeBest = false; changed = true; }
    const normalizedConfirm = normalizeConfirmation(it.otherRecipientConfirmation);
    const currentConfirmJson = JSON.stringify(it.otherRecipientConfirmation ?? defaultConfirmation());
    const normalizedJson = JSON.stringify(normalizedConfirm);
    if (currentConfirmJson !== normalizedJson) {
      it.otherRecipientConfirmation = normalizedConfirm;
      changed = true;
    }
    let normalizedZu = sanitizeZu(it.zu);
    if (/^ZU\b/i.test(normalizedZu)) {
      const trimmedZu = sanitizeZu(normalizedZu.replace(/^ZU[:\s-]*/i, ""));
      if (trimmedZu !== normalizedZu) {
        normalizedZu = trimmedZu;
      }
    }
    if (it.zu !== normalizedZu) {
      it.zu = normalizedZu;
      changed = true;
    }

    const legacySplit = splitLegacyProtocolNumber(it.nr);
    if (legacySplit) {
      if (!it.zu && legacySplit.zu) {
        it.zu = sanitizeZu(legacySplit.zu);
        changed = true;
      }
      if (typeof legacySplit.nr !== "undefined") {
        const numericNr = Number(legacySplit.nr);
        if (Number.isFinite(numericNr) && it.nr !== numericNr) {
          it.nr = numericNr;
          changed = true;
        }
      }
    }

    if (typeof it.nr === "string") {
      const numericNr = Number(it.nr);
      if (Number.isFinite(numericNr)) {
        if (it.nr !== numericNr) changed = true;
        it.nr = numericNr;
      }
    }
  }
  return changed;
}

let cachedJson = null;
let lastVersion = null;
let serializedSnapshot = null;
let compactProtocolText = null;
async function protocolVersion(){
  try { return fileVersion(await fsp.stat(JSON_FILE,{bigint:true})); }
  catch(e){if(e.code==="ENOENT")return null;throw e;}
}
function cacheProtocol(arr,version){
  cachedJson=structuredClone(arr);lastVersion=version;serializedSnapshot=null;compactProtocolText=null;
}
let csvStructureEnsured = false;

async function persistJson(arr) {
  // atomar schreiben: Leser (GET-Polling, Chatbot-Worker, Druck) sehen nie eine halbe Datei
  // inkl. Backup-Kopie (protocol.json.bak) des letzten guten Stands
  await writeJsonWithBackup(JSON_FILE, JSON.stringify(arr, null, 2));
}

// Doppelt vergebene Protokollnummern (z. B. aus Altdaten) nur melden, nie automatisch umnummerieren
// (Aufgaben/Bezüge verweisen auf die Nummer). Jede Konstellation wird nur einmal protokolliert.
let lastDuplicateKey = "";
function warnDuplicateNrs(arr) {
  try {
    const dups = findDuplicateNrs(arr);
    const key = dups.map((d) => `${d.nr}x${d.count}`).join(",");
    if (key === lastDuplicateKey) return;
    lastDuplicateKey = key;
    if (dups.length) console.error(`[protocol] WARNUNG: doppelt vergebene Protokollnummern: ${key}`);
  } catch { /* Diagnose darf nie stören */ }
}

/**
 * Liest protocol.json (mit mtime-Cache).
 * - Eine leere/defekte Datei wird NIE still als [] interpretiert (das hat in der
 *   Übersicht "0 Protokolle" erzeugt und konnte beim nächsten POST alle Einträge
 *   überschreiben). Stattdessen: Fehler werfen bzw. beim reinen Lesen den
 *   letzten guten Stand liefern (allowStale).
 * - locked: true nur innerhalb von withProtocolLock – nur dort wird eine
 *   Migration auch zurückgeschrieben (sonst Lost-Update gegenüber dem Worker).
 */
async function readAllJson({ allowStale = false, locked = false, readOnly = false, snapshotOnly = false, appendOnly = false } = {}) {
  if(appendOnly&&(!locked||readOnly||allowStale))throw new Error("Append requires exclusive writer lock");
  await ensureFiles();
  // All readers share the writer lock; never publish an in-progress mutable array.
  if(!locked)return withProtocolLock(JSON_FILE,()=>readAllJson({allowStale,locked:true,readOnly:true}));
  const version = await protocolVersion();
  if (!cachedJson || version===null || version !== lastVersion) {
    let arr, fallback=false;
    try {
      // bei defekter Hauptdatei automatisch auf die Backup-Kopie ausweichen (kein Ausfall);
      // wiederhergestellt wird nur unter Sperre
      if(readOnly){
        try{arr=await readJsonArrayStrict(JSON_FILE,{allowMissing:false});}
        catch{fallback=true;arr=await readJsonArrayWithBackup(JSON_FILE,{restore:false});}
      }else arr=await readJsonArrayWithBackup(JSON_FILE,{restore:true,requireRestore:true});
    } catch (err) {
      console.error("[protocol] protocol.json nicht lesbar:", err?.message || err);
      if (allowStale && cachedJson) return structuredClone(cachedJson); // letzter guter Stand
      throw err;
    }
    warnDuplicateNrs(arr);
    const migrated=migrateMeta(arr);
    if (migrated && !readOnly) await persistJson(arr);
    if (!csvStructureEnsured) { await ensureCsvStructure(arr, CSV_FILE); csvStructureEnsured = true; }
    // A read-only migration must not suppress the next writer\u0027s migration.
    cacheProtocol(arr,readOnly&&(migrated||fallback)?null:await protocolVersion());
  }
  // The create route may inspect existing entries but never mutate them.
  if(appendOnly)return cachedJson.slice();
  return snapshotOnly && readOnly ? cachedJson : structuredClone(cachedJson);
}

async function writeAllJson(arr) {
  try {
    await persistJson(arr); // erst schreiben, dann Cache setzen
  } catch (err) {
    cachedJson = null; // im Cache evtl. schon mutierte, aber nicht gespeicherte Daten verwerfen
    throw err;
  }
  cacheProtocol(arr,await protocolVersion());
}
// Specialized append: reuse the serialized immutable prefix, keep the full atomic JSON and independent .bak.
async function writeAppendedJson(arr){
  try{
    const next=appendProtocolCache(cachedJson,compactProtocolText,arr);
    await writeJsonWithBackup(JSON_FILE,next.text);
    const version=await protocolVersion();
    cachedJson=next.items;compactProtocolText=next.text;lastVersion=version;serializedSnapshot=null;
  }catch(e){cachedJson=null;compactProtocolText=null;serializedSnapshot=null;lastVersion=null;throw e;}
}
// Einheitliche Vergabe (siehe utils/protocolNr.mjs) – nur unter withProtocolLock aufrufen
function nextNr(arr) {
  return allocateNextNr(arr);
}

// ----- History-Helfer --------------------------------------------------------
const HIST_IGNORE = new Set(["id", "nr", "printCount", "history"]);
const PRINT_HISTORY_ACTION = "print";
function flatten(obj, prefix = "", out = {}) {
  if (obj && typeof obj === "object" && !Array.isArray(obj)) {
    for (const [k, v] of Object.entries(obj)) {
      const key = prefix ? `${prefix}.${k}` : k;
      if (HIST_IGNORE.has(k)) continue;
      flatten(v, key, out);
    }
  } else {
    out[prefix] = obj;
  }
  return out;
}
function computeDiff(before, after) {
  const a = flatten(before), b = flatten(after);
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const changes = [];
  for (const k of keys) {
    const va = a[k], vb = b[k];
    const eq = JSON.stringify(va) === JSON.stringify(vb);
    if (!eq) changes.push({ path: k, before: va ?? null, after: vb ?? null });
  }
  return changes;
}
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

function normalizePrintHistoryEntry(entry) {
  if (!entry || entry.action !== PRINT_HISTORY_ACTION) return entry;
  const raw = entry.printCount ?? entry.pages ?? 0;
  const numeric = Number(raw);
  if (Number.isFinite(numeric)) {
    if (entry.printCount !== numeric) entry.printCount = numeric;
  } else {
    entry.printCount = 0;
  }
  return entry;
}

function sumPrintHistory(history) {
  if (!Array.isArray(history)) return 0;
  return history.reduce((total, entry) => {
    if (!entry || entry.action !== PRINT_HISTORY_ACTION) return total;
    const value = Number(entry.printCount ?? entry.pages ?? 0);
    return Number.isFinite(value) ? total + value : total;
  }, 0);
}

// ---------- API ----------

// GET / – Liste aller Protokolleinträge (für UnreadProtocolIndicator)
router.get("/", async (_req, res) => {
  try {
    await ensureFiles();
    const body = await withProtocolLock(JSON_FILE,async()=>{
      const all=await readAllJson({allowStale:true,locked:true,readOnly:true,snapshotOnly:true});
      if(serializedSnapshot===null)serializedSnapshot=JSON.stringify({ok:true,items:all});
      return serializedSnapshot;
    });
    res.set("Cache-Control", "private, no-cache");
    res.type("application/json").send(body);
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// CSV-Download (Route vor '/:nr')
router.get("/csv/file", requireJournalPermission(DATA_DIR), async (_req, res) => {
  try {
    await ensureFiles();
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="protocol.csv"');
    const buf = await withProtocolLock(JSON_FILE, () => fsp.readFile(CSV_FILE));
    res.send(buf);
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

router.post("/:nr(\\d+)/lock", async (req, res) => {
  try {
    const nr = Number(req.params.nr);
    if (!Number.isFinite(nr) || nr <= 0) {
      return res.status(400).json({ ok: false, error: "INVALID_NUMBER" });
    }

    const all = await readAllJson({ allowStale: true });
    const itemExists = all.some((x) => Number(x?.nr) === nr);
    if (!itemExists) {
      return res.status(404).json({ ok: false, error: "NOT_FOUND" });
    }

    cleanupExpiredLocks();
    const identity = resolveUserIdentity(req);
    if (!identity.userId) {
      return res.status(401).json({ ok: false, error: "UNAUTHORIZED" });
    }

    if (!(await userHasProtocolEditPermission(req))) {
      return res.status(403).json({ ok: false, error: "EDIT_FORBIDDEN" });
    }

    const existing = activeLocks.get(nr);
    const now = Date.now();
    if (existing && existing.userId && existing.userId !== identity.userId) {
      return res.status(423).json({
        ok: false,
        error: "LOCKED",
        lockedBy: existing.displayName || existing.username || "Unbekannt",
        lock: describeLock(existing),
      });
    }

    const lock = {
      userId: identity.userId,
      username: identity.username,
      displayName: identity.displayName,
      lockedAt: existing?.lockedAt || now,
      expiresAt: now + LOCK_TTL_MS,
    };
    activeLocks.set(nr, lock);

    res.json({ ok: true, lock: describeLock(lock) });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

router.delete("/:nr(\\d+)/lock", async (req, res) => {
  try {
    const nr = Number(req.params.nr);
    if (!Number.isFinite(nr) || nr <= 0) {
      return res.status(400).json({ ok: false, error: "INVALID_NUMBER" });
    }

    cleanupExpiredLocks();
    const existing = activeLocks.get(nr);
    if (!existing) {
      return res.json({ ok: true, released: false });
    }

    const identity = resolveUserIdentity(req);
    if (!identity.userId) {
      return res.status(401).json({ ok: false, error: "UNAUTHORIZED" });
    }

    if (existing.userId && existing.userId !== identity.userId) {
      return res.status(423).json({
        ok: false,
        error: "LOCKED",
        lockedBy: existing.displayName || existing.username || "Unbekannt",
        lock: describeLock(existing),
      });
    }

    activeLocks.delete(nr);
    res.json({ ok: true, released: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// Detail
router.get("/:nr(\\d+)", async (req, res) => {
  try {
    const nr  = Number(req.params.nr);
    const all = await readAllJson({ allowStale: true });
    const it  = all.find(x => Number(x.nr) === nr);
    if (!it) return res.status(404).json({ ok: false, error: "Not found" });
    res.json({ ok: true, item: it });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

/**
 * Folgeschritte nach dem Anlegen eines Protokolleintrags:
 * Aufgaben aus Maßnahmen (bzw. S2-Lageaufgabe) und – bei Anlage über das
 * Aufgaben-Board – Verknüpfung der Meldung mit der Aufgabe.
 * Alle Schritte sind idempotent (ensureTaskForRole prüft Protokoll-Nr + Rolle,
 * die Verknüpfung überspringt bereits vorhandene Nummern) und werden daher auch
 * bei einer Wiederholung mit derselben clientRequestId erneut ausgeführt, damit
 * nach einem Abbruch nach dem Speichern nichts dauerhaft fehlt.
 */
// Stammt der Eintrag zur clientRequestId vom anfragenden Benutzer?
// Primär über die gespeicherte Benutzer-ID; Einträge ohne diese (vor Einführung angelegt)
// fallen auf den Anzeigenamen des Erstellers zurück.
function isSameRequestOwner(entry, identity) {
  const ownerId = entry?.meta?.clientRequestUserId;
  if (ownerId != null && ownerId !== "") return String(ownerId) === String(identity?.userId ?? "");
  const creator = String(entry?.createdBy ?? "").trim();
  return !!creator && creator === String(identity?.displayName ?? "").trim();
}

// Serialisiert die Folgeschritte pro Protokollnummer: Eine Wiederholung, die eintrifft,
// während der ursprüngliche Request seine Folgeschritte noch ausführt (z. B. nach einem
// Proxy-Timeout), wartet darauf. ensureTaskForRole ist nur sequenziell idempotent
// (Laden -> Prüfen -> Speichern ohne eigene Sperre); parallel könnten doppelte Karten
// bzw. verlorene Board-Änderungen entstehen. Der Kanban-Server ist der einzige Prozess,
// der diese Route bedient – eine prozessinterne Sperre genügt.
async function applyPostCreateSideEffects(args) {
  const key = `protocol-post-create:${args?.payload?.nr ?? args?.payload?.id ?? ""}`;
  return fileMutex.withLock(key, () => applyPostCreateSideEffectsUnlocked(args));
}

async function applyPostCreateSideEffectsUnlocked({ req, payload, allowTaskOverride, actorRoles, isReplay = false }) {
  // Aufgaben je Verantwortlicher aus Maßnahmen (alle Meldungstypen)
  try {
    if (!allowTaskOverride) {
      const actor = payload.createdBy || resolveUserName(req);
      // bei Wiederholungen die ursprüngliche Rolle des Erstellers verwenden (Audit-Zuordnung),
      // die aktive Rolle der Wiederholung nur als Fallback für Alt-Einträge
      const actorRole = (isReplay && payload?.meta?.createdByRole) || resolveActorRole(req);
      const { roles, desc } = collectMeasureRoles(payload);
      const type = payload?.infoTyp ?? "";

      for (const { label, title } of roles.values()) {
        await ensureTaskForRole({
          roleId: label,
          responsibleLabel: label,
          protoNr: payload.nr,
          repairAuditLog: isReplay,
          actor,
          actorRole,
          item: {
            title,
            type,
            desc,
            meta: { source: "protokoll", protoNr: payload.nr }
          }
        });
      }

      if (
        taskType(payload) &&
        isLage(payload?.infoTyp) &&
        isEingang(payload?.uebermittlungsart) &&
        String(payload?.anvon || "").trim().toUpperCase() !== "S2"
      ) {
        const titleAuto = `${titleFromAnVon(payload)} ${String(payload?.massnahmen?.[0]?.massnahme ?? "").trim()}`.trim();

        await ensureTaskForRole({
          roleId: "S2",
          responsibleLabel: "S2",
          protoNr: payload.nr,
          repairAuditLog: isReplay,
          actor,
          actorRole,
          item: {
            title: titleAuto,
            type,
            desc: infoText(payload),
            meta: { source: "protokoll", protoNr: payload.nr }
          }
        });
      }
    }
  } catch (err) {
    console.warn("[protocol→tasks POST]", err?.message || err);
  }
  // Auto-link: if protocol was created from a task, add protocol nr to task.linkedProtocolNrs
  if (allowTaskOverride) {
    try {
      const taskId = String(payload?.meta?.originTaskId ?? req.body?.taskId ?? req.body?.meta?.taskId ?? "").trim();
      // gespeicherte Rolle bevorzugen: bei einer Wiederholung kann die aktive Rolle (X-Role-Id)
      // fehlen oder abweichen – dann würde sonst das falsche Board geladen
      const taskRole = canonicalRoleId(payload?.meta?.originTaskRole)
        || canonicalRoleId(resolveActorRole(req))
        || canonicalRoleId([...actorRoles][0])
        || "";
      if (taskId && taskRole) {
        // Laden -> Verknüpfen -> Speichern atomar je Board (gleiche Sperre wie ensureTaskForRole)
        await withAufgBoardLock(taskRole, async () => {
          const board = await loadBoard(taskRole);
          const taskIdx = (board.items || []).findIndex((x) => (x?.id ?? x?._id ?? x?.key) === taskId);
          if (taskIdx >= 0) {
            const task = board.items[taskIdx];
            const existingNrs = new Set(
              (Array.isArray(task.linkedProtocolNrs) ? task.linkedProtocolNrs : []).map((n) => String(n).trim()).filter(Boolean)
            );
            const protoNrStr = String(payload.nr);
            if (!existingNrs.has(protoNrStr)) {
              existingNrs.add(protoNrStr);
              task.linkedProtocolNrs = [...existingNrs];
              const fixedNrs = new Set(
                (Array.isArray(task?.meta?.fixedProtocolNrs) ? task.meta.fixedProtocolNrs : [])
                  .map((n) => String(n).trim())
                  .filter(Boolean)
              );
              fixedNrs.add(protoNrStr);
              task.meta = {
                ...(task.meta && typeof task.meta === "object" ? task.meta : {}),
                fixedProtocolNrs: [...fixedNrs],
              };
              // Also update linkedProtocols detail array
              const existingDetails = Array.isArray(task.linkedProtocols) ? task.linkedProtocols : [];
              const alreadyInDetails = existingDetails.some((d) => String(d?.nr) === protoNrStr);
              if (!alreadyInDetails) {
                existingDetails.push({
                  nr: protoNrStr,
                  title: String(payload?.title ?? payload?.betreff ?? "").trim() || null,
                  information: String(payload?.information ?? "").trim() || null,
                  infoTyp: String(payload?.infoTyp ?? "").trim() || null,
                  datum: String(payload?.datum ?? "").trim() || null,
                  zeit: String(payload?.zeit ?? "").trim() || null,
                  anvon: typeof payload?.anvon === "string" ? payload.anvon.trim() : null,
                });
                task.linkedProtocols = existingDetails;
              }
              task.updatedAt = Date.now();
              board.items[taskIdx] = task;
              await saveBoard(taskRole, board);
            }
          }
        });
      }
    } catch (err) {
      console.warn("[protocol→task-link POST]", err?.message || err);
    }
  }
}

// Neu
router.post("/", express.json(), async (req, res) => {
  try {
    const identity = resolveUserIdentity(req);
    if (!identity.userId) {
      return res.status(401).json({ ok: false, error: "UNAUTHORIZED" });
    }
    // Doppel-/Mehrfacherfassung: Steuerfelder aus dem Body lösen (werden nicht gespeichert)
    const {
      clientRequestId: rawClientRequestId,
      confirmDuplicate: rawConfirmDuplicate,
      ...bodyData
    } = req.body || {};
    const clientRequestId = sanitizeClientRequestId(rawClientRequestId);
    const confirmDuplicate = rawConfirmDuplicate === true || rawConfirmDuplicate === "true";

    const hasProtocolPermission = await userHasProtocolEditPermission(req);
    const hasAufgabenPermission = await userHasAufgabenboardEditPermission(req);
    let allowTaskOverride = hasTaskOverrideRequest(req) && hasAufgabenPermission;
    let replayOnlyTaskBoard = false;
    if (!hasProtocolPermission && !allowTaskOverride && clientRequestId && hasAufgabenPermission) {
      // Wiederholung einer über das Aufgaben-Board angelegten Meldung, bei der der
      // Override-Header fehlt: nur zulassen, wenn der Eintrag bereits existiert, über das
      // Aufgaben-Board angelegt wurde UND vom selben Benutzer stammt.
      // Neu anlegen ist auf diesem Weg NICHT möglich.
      const prior = findByClientRequestId(await readAllJson({ allowStale: true }), clientRequestId);
      if (prior?.meta?.createdVia === "task-board" && isSameRequestOwner(prior, identity)) {
        allowTaskOverride = true;
        replayOnlyTaskBoard = true;
      }
    }
    if (!hasProtocolPermission && !allowTaskOverride) {
      return res.status(403).json({ ok: false, error: "EDIT_FORBIDDEN" });
    }
    const actorRoles = collectActorRoles(req);

    // Serialize read-modify-write on protocol.json
    const { nr, payload, latestEntry, existing, duplicateSuspect } = await withProtocolLock(JSON_FILE, async () => {
      const all = await readAllJson({ locked: true, appendOnly:true });

      // 1) Gleiche Anfrage nochmals (Doppelklick, erneutes Senden nach Fehler/Timeout):
      //    bereits angelegten Eintrag zurückgeben, nichts neu anlegen.
      const sameRequest = findByClientRequestId(all, clientRequestId);
      // Header-lose Wiederholung (s. o.) darf nie zu einer Neuanlage führen
      if (replayOnlyTaskBoard && sameRequest?.meta?.createdVia !== "task-board") {
        throw Object.assign(new Error("EDIT_FORBIDDEN"), { httpStatus: 403 });
      }
      if (sameRequest) {
        // Wiederholung nur durch den ursprünglichen Benutzer und nur mit dem Recht, das zur
        // GESPEICHERTEN Anlageart passt (Aufgaben-Board bzw. Protokoll) – sonst könnten über
        // bekannte clientRequestIds Folgeschritte ohne passendes Recht ausgelöst werden.
        const viaTaskBoard = sameRequest?.meta?.createdVia === "task-board";
        const permitted = viaTaskBoard ? hasAufgabenPermission : hasProtocolPermission;
        if (!isSameRequestOwner(sameRequest, identity) || !permitted) {
          throw Object.assign(new Error("EDIT_FORBIDDEN"), { httpStatus: 403 });
        }
        // Abbruch nach dem JSON-Speichern (z. B. CSV-Fehler): fehlende Anlage-Zeile in der CSV nachtragen,
        // aber nie doppelt (Prüfung über die Eintrags-ID)
        await ensureCreateRowInCsv(sameRequest, CSV_FILE);
        return { existing: structuredClone(sameRequest) };
      }

      // 2) Inhaltlich gleiche Meldung kurz zuvor erfasst: Rückfrage beim Benutzer
      if (!confirmDuplicate) {
        const dup = findContentDuplicate(all, bodyData);
        if (dup) return { duplicateSuspect: structuredClone(dup) };
      }

      const nr  = nextNr(all);
      const payload = {
        ...bodyData,
        nr,
        id: randomUUID(),
        printCount: 0,
        history: []
      };
      payload.zu = sanitizeZu(payload.zu);
      payload.businessContext = await captureBusinessContext(DATA_DIR);
      payload.betreff = String(payload.betreff ?? "").trim() || subjectFromInformation(payload.information);
      payload.anmerkungen = String(payload.anmerkungen ?? "").trim();
      // "Durch <Stabsstelle> direkt kommuniziert": nur vom Postfach-Dienst (signierter interner Aufruf),
      // aus dem Browser wird das Feld verworfen
      delete payload.directCommunication;
      if (req.einfoMailAttested === true) {
        const dc = sanitizeDirectCommunication(req.body?.directCommunication);
        if (dc) payload.directCommunication = dc;
      }
      // Always persist the creator's canonical role
      {
        const actorRole = resolveActorRole(req);
        const normalizedActorRole = canonicalRoleId(actorRole);
        const fallbackRole = (() => {
          const values = [...actorRoles];
          return values.length ? canonicalRoleId(values[0]) : null;
        })();
        // Vom Server gesetzte Herkunftsfelder nie aus dem Request übernehmen – Wiederholungen
        // vertrauen ihnen (Anlageart, Aufgabe/Board, Besitzer, Dubletten-Bestätigung)
        const {
          createdVia: _cv, originTaskId: _ot, originTaskRole: _or,
          clientRequestId: _cr, clientRequestUserId: _cu, duplicateConfirmed: _dc,
          ...clientMeta
        } = (payload.meta && typeof payload.meta === "object") ? payload.meta : {};
        payload.meta = {
          ...clientMeta,
          createdByRole: normalizedActorRole || fallbackRole || clientMeta?.createdByRole || null,
        };
        if (clientRequestId) {
          payload.meta.clientRequestId = clientRequestId;
          payload.meta.clientRequestUserId = identity.userId;
        } else {
          delete payload.meta.clientRequestId;
          delete payload.meta.clientRequestUserId;
        }
        if (confirmDuplicate) payload.meta.duplicateConfirmed = true;
      }
      if (allowTaskOverride) {
        const originTaskId = String(req.body?.taskId ?? req.body?.meta?.taskId ?? "").trim();
        const originTaskRole = canonicalRoleId(resolveActorRole(req)) || canonicalRoleId([...actorRoles][0]) || "";
        payload.meta.createdVia = "task-board";
        if (originTaskId) payload.meta.originTaskId = originTaskId;
        if (originTaskRole) payload.meta.originTaskRole = originTaskRole;
      }
      try {
        payload.otherRecipientConfirmation = sanitizeConfirmation(req.body?.otherRecipientConfirmation, {
          existing: null,
          identity,
          actorRoles,
        });
      } catch (err) {
        const status = err?.status && Number.isFinite(err.status) ? Number(err.status) : 400;
        throw Object.assign(new Error(err?.message || "CONFIRM_ERROR"), { httpStatus: status });
      }
      const userBy = identity.displayName || req?.user?.displayName || req?.user?.username || resolveUserName(req) || "";
      payload.createdBy = userBy;
      payload.printCount = sumPrintHistory(payload.history);
      payload.lastBy = userBy;
      // Task-Override: insert task-responsible role into first free massnahme
      // Use task.responsible so that syncProtocolDoneIfNeeded can match it later
      // when the task is set to "Erledigt". Falls back to creator's role if the
      // task cannot be found.
      if (allowTaskOverride) {
        const creatorRole = canonicalRoleId(resolveActorRole(req)) || canonicalRoleId([...actorRoles][0]) || "";
        let massnahmeRole = creatorRole;
        const _ovTaskId = String(req.body?.taskId ?? req.body?.meta?.taskId ?? "").trim();
        if (_ovTaskId && creatorRole) {
          try {
            const _ovBoard = await loadBoard(creatorRole);
            const _ovIdx = (_ovBoard.items || []).findIndex((x) => (x?.id ?? x?._id ?? x?.key) === _ovTaskId);
            if (_ovIdx >= 0) {
              const _ovResponsible = canonicalRoleId(_ovBoard.items[_ovIdx]?.responsible ?? "");
              if (_ovResponsible) massnahmeRole = _ovResponsible;
            }
          } catch (_e) {
            // fall back to creatorRole
          }
        }
        if (massnahmeRole) {
          const m = Array.isArray(payload.massnahmen) ? payload.massnahmen : (payload.massnahmen = []);
          const alreadyHasRole = m.some((row) => canonicalRoleId(row?.verantwortlich) === massnahmeRole);
          if (!alreadyHasRole) {
            const freeIdx = m.findIndex((row) => _norm(row?.massnahme) === "" && _norm(row?.verantwortlich) === "");
            if (freeIdx >= 0) {
              m[freeIdx] = { ...m[freeIdx], verantwortlich: massnahmeRole };
            } else {
              m.push({ massnahme: "", verantwortlich: massnahmeRole, done: false });
            }
          }
        }
      }
      ensureS2InNextFreeRow(payload);
      // The create row must contain the actually persisted, normalized state.
      payload.history.push({
        ts: Date.now(),
        action: "create",
        by: userBy,
        after: snapshotForHistory(payload)
      });
      all.push(payload);

      const latestEntry = payload.history?.[payload.history.length - 1];
      await writeAppendedJson(all);
      if (latestEntry) await appendHistoryEntriesToCsv(payload, [latestEntry], CSV_FILE);
      return { nr, payload, latestEntry };
    });

    if (existing) {
      // Idempotente Wiederholung: KEIN neuer Eintrag, aber Folgeschritte nachholen, falls der erste
      // Versuch nach dem Speichern abgebrochen ist (alle Schritte sind idempotent).
      // Art der Anlage aus dem gespeicherten Eintrag, nicht aus der Wiederholung ableiten
      // (Header für Aufgaben-Board-Anlage kann bei der Wiederholung fehlen)
      const createdViaTaskBoard = existing?.meta?.createdVia === "task-board";
      await applyPostCreateSideEffects({ req, payload: existing, allowTaskOverride: createdViaTaskBoard, actorRoles, isReplay: true });
      req.app.get("io")?.emit("protocol:changed", { nr: existing.nr, ts: Date.now() });
      return res.json({ ok: true, nr: existing.nr, id: existing.id, zu: existing.zu ?? "", duplicate: "request" });
    }
    if (duplicateSuspect) {
      return res.status(409).json({
        ok: false,
        error: "DUPLICATE_SUSPECT",
        existingNr: duplicateSuspect.nr,
        existingZeit: duplicateSuspect.zeit ?? null,
        existingDatum: duplicateSuspect.datum ?? null,
      });
    }
    await applyPostCreateSideEffects({ req, payload, allowTaskOverride, actorRoles });
        req.app.get("io")?.emit("protocol:changed", { nr, ts: Date.now() });
        res.json({ ok: true, nr, id: payload.id, zu: payload.zu ?? "" });
  } catch (e) {
    const status = e?.httpStatus && Number.isFinite(e.httpStatus) ? e.httpStatus : 500;
    res.status(status).json({ ok: false, error: e.message });
  }
});

// Update
router.put("/:nr(\\d+)", express.json(), async (req, res) => {
  try {
    const nr  = Number(req.params.nr);

    cleanupExpiredLocks();
    const identity = resolveUserIdentity(req);
    if (!identity.userId) {
      return res.status(401).json({ ok: false, error: "UNAUTHORIZED" });
    }
    const actorRoles = collectActorRoles(req);
    if (!(await userHasProtocolEditPermission(req))) {
      return res.status(403).json({ ok: false, error: "EDIT_FORBIDDEN" });
    }
    const existingLock = activeLocks.get(nr);
    if (existingLock && existingLock.userId && identity.userId && existingLock.userId !== identity.userId) {
      return res.status(423).json({
        ok: false,
        error: "LOCKED",
        lockedBy: existingLock.displayName || existingLock.username || "Unbekannt",
        lock: describeLock(existingLock),
      });
    }

    // Serialize read-modify-write on protocol.json
    const result = await withProtocolLock(JSON_FILE, async () => {
      const all = await readAllJson({ locked: true });
      const idx = all.findIndex(x => Number(x.nr) === nr);
      if (idx < 0) return { notFound: true };

      const existing = all[idx];

      if (existing.DuMeBest === true) {
        return { finalized: true };
      }

      const next = {
        ...existing,
        ...(req.body || {}),
        nr,
        id: existing.id,
        history: existing.history || []
      };
      next.zu = sanitizeZu(next.zu ?? existing.zu);
      // Die historische Ereignis- und Benutzerzuordnung darf nicht umgeschrieben werden.
      if (existing.businessContext) next.businessContext = existing.businessContext;
      else delete next.businessContext;
      if (Object.hasOwn(req.body || {}, "betreff")) next.betreff = String(next.betreff ?? "").trim() || subjectFromInformation(next.information);
      if (Object.hasOwn(req.body || {}, "anmerkungen")) next.anmerkungen = String(next.anmerkungen ?? "").trim();
      // directCommunication ist nach dem Anlegen unveränderlich (nicht aus dem Browser änderbar)
      if (existing.directCommunication) next.directCommunication = existing.directCommunication;
      else delete next.directCommunication;

      try {
        next.otherRecipientConfirmation = sanitizeConfirmation(req.body?.otherRecipientConfirmation, {
          existing: existing.otherRecipientConfirmation,
          identity,
          actorRoles,
        });
      } catch (err) {
        const status = err?.status && Number.isFinite(err.status) ? Number(err.status) : 400;
        throw Object.assign(new Error(err?.message || "CONFIRM_ERROR"), { httpStatus: status });
      }

      const existingCreator =
        existing.createdBy ??
        existing.history?.find?.((h) => h?.action === "create" && h?.by)?.by ??
        existing.lastBy ??
        null;
      next.createdBy = existingCreator;

      const userBy  = identity.displayName || req?.user?.displayName || req?.user?.username || resolveUserName(req) || "";
      ensureS2InNextFreeRow(next);
      const changes = computeDiff(existing, next);
      if (changes.length) {
        const existingConfirm = normalizeConfirmation(existing.otherRecipientConfirmation);
        const existingRole = existingConfirm.confirmed ? canonicalRoleId(existingConfirm.byRole) || existingConfirm.byRole || null : null;
        if (existingConfirm.confirmed && existingRole && !actorRoles.has(existingRole)) {
          throw Object.assign(new Error("CONFIRM_LOCKED"), { httpStatus: 403 });
        }
        // Meldestelle: Inhaltsfelder nur bis zum 1. Druck / Erledigt / Bestätigung änderbar
        const isMsActor = actorRoles.has("MS") || actorRoles.has("MELDESTELLE");
        if (isMsActor && changes.some((c) => isProtocolCoreFieldPath(c.path)) && !msCanEditCoreFields(existing)) {
          throw Object.assign(new Error("CORE_LOCKED"), { httpStatus: 409 });
        }
      }
      if (!changes.length) {
        if (identity.userId) {
          const now = Date.now();
          const lock = {
            userId: identity.userId,
            username: identity.username,
            displayName: identity.displayName,
            lockedAt: existingLock?.lockedAt || now,
            expiresAt: now + LOCK_TTL_MS,
          };
          activeLocks.set(nr, lock);
        }
        return { unchanged: true, nr, id: existing.id };
      }
      let newHistoryEntry = null;
      if (changes.length) {
        newHistoryEntry = { ts: Date.now(), action: "update", by: userBy, changes, after: snapshotForHistory(next) };
        next.history = [
          ...next.history,
          newHistoryEntry
        ];
      }
      next.printCount = sumPrintHistory(next.history);
      next.lastBy = userBy;

      all[idx] = next;
      await writeAllJson(all);

      if (identity.userId) {
        const now = Date.now();
        const lock = {
          userId: identity.userId,
          username: identity.username,
          displayName: identity.displayName,
          lockedAt: existingLock?.lockedAt || now,
          expiresAt: now + LOCK_TTL_MS,
        };
        activeLocks.set(nr, lock);
      }
      if (newHistoryEntry) await appendHistoryEntriesToCsv(next, [newHistoryEntry], CSV_FILE);
      return { next, userBy };
    });

    if (result.notFound) return res.status(404).json({ ok: false, error: "Not found" });
    if (result.finalized) return res.status(409).json({ ok: false, error: "FINALIZED" });
    if (result.unchanged) return res.json({ ok: true, nr, id: result.id, unchanged: true });
    const { next, userBy } = result;

    // Task sync outside lock – Maßnahmen → tasks (alle Meldungstypen)
    try{
      const actor = next.createdBy || userBy;
      const actorRole = resolveActorRole(req);
      const { roles, desc } = collectMeasureRoles(next);
      const type = next?.infoTyp ?? next?.TYP ?? "";
      const seen = new Set();
      const originMeta = next?.meta && typeof next.meta === "object" ? next.meta : {};
      const createdViaTaskBoard = String(originMeta.createdVia || "").trim().toLowerCase() === "task-board";
      const originTaskId = String(originMeta.originTaskId || "").trim();
      const originTaskRole = canonicalRoleId(originMeta.originTaskRole);
      const shouldSkipRoleForOriginTask = async (label) => {
        if (!createdViaTaskBoard || !originTaskId || !originTaskRole) return false;
        const roleKey = canonicalRoleId(label);
        if (!roleKey || roleKey !== originTaskRole) return false;
        const board = await loadBoard(originTaskRole);
        return !!(board?.items || []).find((x) => (x?.id ?? x?._id ?? x?.key) === originTaskId);
      };

      for (const [key, info] of roles.entries()) {
        seen.add(key);
        if (await shouldSkipRoleForOriginTask(info.label)) continue;
        await ensureTaskForRole({
          roleId: info.label,
          responsibleLabel: info.label,
          protoNr: next.nr,
          actor,
          actorRole,
          item: {
            title: info.title,
            type,
            desc,
            meta: { source: "protokoll", protoNr: next.nr }
          }
        });
      }

      if (taskType(next)) {
        const fallbackTitle = `${titleFromAnVon(next)} ${String(next?.massnahmen?.[0]?.massnahme ?? "").trim()}`.trim();
        const text = infoText(next);
        for (const roleId of rolesOf(next)) {
          const label = trimRoleLabel(roleId);
          if (!label) continue;
          const key = canonicalRoleId(label);
          if (!key || seen.has(key)) continue;
          seen.add(key);
          if (await shouldSkipRoleForOriginTask(label)) continue;
          await ensureTaskForRole({
            roleId: label,
            responsibleLabel: label,
            protoNr: next.nr,
            actor,
            actorRole,
            item: {
              title: fallbackTitle,
              type,
              desc: text,
              meta: { source: "protokoll", protoNr: next.nr }
            }
          });
        }

        if (
          isLage(next?.infoTyp || next?.TYP) &&
          isEingang(next?.uebermittlungsart) &&
          String(next?.anvon || "").trim().toUpperCase() !== "S2"
        ) {
          const titleAutoU = `${titleFromAnVon(next)} ${String(next?.massnahmen?.[0]?.massnahme ?? "").trim()}`.trim();
          if (!(await shouldSkipRoleForOriginTask("S2"))) {
            await ensureTaskForRole({
              roleId: "S2",
              responsibleLabel: "S2",
              protoNr: next.nr,
              actor,
              actorRole,
              item: {
                title: titleAutoU,
                type,
                desc: infoText(next),
                meta: { source: "protokoll", protoNr: next.nr }
              }
            });
          }
        }
      }
    } catch (e) { console.warn("[protocol->tasks PUT]", e?.message || e); }
    req.app.get("io")?.emit("protocol:changed", { nr, ts: Date.now() });
    res.json({ ok: true, nr, id: next.id, zu: next.zu ?? "" });
  } catch (e) {
    const status = e?.httpStatus && Number.isFinite(e.httpStatus) ? e.httpStatus : 500;
    res.status(status).json({ ok: false, error: e.message });
  }
});

// ==== Meldestelle: Meldung erledigen ========================================

router.post("/:nr(\\d+)/ms-done", express.json(), async (req, res) => {
  try {
    const nr = Number(req.params.nr);
    if (!Number.isFinite(nr) || nr <= 0) {
      return res.status(400).json({ ok: false, error: "INVALID_NUMBER" });
    }

    const identity = resolveUserIdentity(req);
    if (!identity.userId) {
      return res.status(401).json({ ok: false, error: "UNAUTHORIZED" });
    }

    const actorRoles = collectActorRoles(req);
    const isMeldestelle = actorRoles.has("MS") || actorRoles.has("MELDESTELLE");
    if (!isMeldestelle) {
      return res.status(403).json({ ok: false, error: "NOT_MS" });
    }

    const result = await withProtocolLock(JSON_FILE, async () => {
      const all = await readAllJson({ locked: true });
      const idx = all.findIndex((x) => Number(x.nr) === nr);
      if (idx < 0) return { notFound: true };

      const entry = all[idx];
      if (entry.DuMeBest === true) return { alreadyFinalized: true };

      entry.DuMeBest = true;
      const msDoneEntry = { ts: Date.now(), action: "ms_done", by: identity.displayName, after: snapshotForHistory(entry) };
      entry.history = [
        ...(entry.history || []),
        msDoneEntry,
      ];
      all[idx] = entry;
      await writeAllJson(all);
      await appendHistoryEntriesToCsv(entry, [msDoneEntry], CSV_FILE);
      return { ok: true };
    });

    if (result.notFound) return res.status(404).json({ ok: false, error: "NOT_FOUND" });
    if (result.alreadyFinalized) return res.status(409).json({ ok: false, error: "FINALIZED" });

    req.app.get("io")?.emit("protocol:changed", { nr, ts: Date.now() });
    return res.json({ ok: true, nr });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ==== Meldestelle: Finalisieren (Erledigt + optionale manuelle LtStb-Bestätigung) ========
const FINALIZE_INTERNAL_IDS = new Set(["EL","LTSTB","LTSTBSTV","S1","S2","S3","S4","S5","S6"]);

function finalizeHasExternalRecipients(entry) {
  const recs = Array.isArray(entry?.ergehtAn) ? entry.ergehtAn : [];
  for (const r of recs) {
    if (!FINALIZE_INTERNAL_IDS.has(String(r ?? "").trim().toUpperCase())) return true;
  }
  return !!(entry?.ergehtAnText && String(entry.ergehtAnText).trim());
}

function finalizeIsOutgoing(entry) {
  const u = entry?.uebermittlungsart || {};
  if (u.aus === true) return true;
  const richtung = typeof u.richtung === "string" ? u.richtung : "";
  return /aus/i.test(richtung);
}

router.post("/:nr(\\d+)/finalize", express.json(), async (req, res) => {
  try {
    const nr = Number(req.params.nr);
    if (!Number.isFinite(nr) || nr <= 0) {
      return res.status(400).json({ ok: false, error: "INVALID_NUMBER" });
    }

    const identity = resolveUserIdentity(req);
    if (!identity.userId) {
      return res.status(401).json({ ok: false, error: "UNAUTHORIZED" });
    }

    const actorRoles = collectActorRoles(req);
    const isMeldestelle = actorRoles.has("MS") || actorRoles.has("MELDESTELLE");
    if (!isMeldestelle) {
      return res.status(403).json({ ok: false, error: "NOT_MS" });
    }

    const manualLtStbConfirm = !!req.body?.manualLtStbConfirm;
    const now = Date.now();

    const result = await withProtocolLock(JSON_FILE, async () => {
      const all = await readAllJson({ locked: true });
      const idx = all.findIndex((x) => Number(x.nr) === nr);
      if (idx < 0) return { notFound: true };

      const entry = all[idx];
      if (entry.DuMeBest === true) return { alreadyFinalized: true };

      // Check confirmation requirement: outgoing + external recipients
      // Direkt durch eine Stabsstelle kommuniziert (E-Mail aus deren Postfach): keine LtStb-Bestätigung nötig
      const needsConfirmation = finalizeIsOutgoing(entry) && finalizeHasExternalRecipients(entry)
        && !hasDirectCommunication(entry);
      const alreadyOtherConfirmed = !!entry.otherRecipientConfirmation?.confirmed;
      const alreadyMsConfirmed = !!entry.msManualLtStbConfirmation?.confirmed;

      if (needsConfirmation && !alreadyOtherConfirmed && !alreadyMsConfirmed && !manualLtStbConfirm) {
        return { confirmRequired: true };
      }

      const newHistoryEntries = [];

      // Set msManualLtStbConfirmation if needed (manual override by MS)
      if (needsConfirmation && !alreadyOtherConfirmed && !alreadyMsConfirmed && manualLtStbConfirm) {
        entry.msManualLtStbConfirmation = {
          confirmed: true,
          by: identity.displayName,
          username: identity.username || null,
          at: now,
        };
        const confirmEntry = {
          ts: now,
          action: "ms_manual_ltstb_confirm",
          by: identity.displayName,
          after: snapshotForHistory(entry),
        };
        newHistoryEntries.push(confirmEntry);
      }

      // Set DuMeBest
      entry.DuMeBest = true;
      const doneEntry = {
        ts: now + 1,
        action: "ms_done",
        by: identity.displayName,
        after: snapshotForHistory(entry),
      };
      newHistoryEntries.push(doneEntry);

      entry.history = [...(entry.history || []), ...newHistoryEntries];
      all[idx] = entry;
      await writeAllJson(all);

      // CSV log – one call per entry for correct timestamps
      for (const histEntry of newHistoryEntries) {
        await appendHistoryEntriesToCsv(entry, [histEntry], CSV_FILE);
      }

      return { ok: true, entry };
    });

    if (result.notFound) return res.status(404).json({ ok: false, error: "NOT_FOUND" });
    if (result.alreadyFinalized) return res.status(409).json({ ok: false, error: "FINALIZED" });
    if (result.confirmRequired) return res.status(409).json({ ok: false, error: "CONFIRM_REQUIRED" });

    req.app.get("io")?.emit("protocol:changed", { nr, ts: Date.now() });
    return res.json({ ok: true, nr, item: result.entry });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ==== Stab hochfahren / Einsatz beenden ====================================

const SCENARIO_CONFIG_FILE = path.join(DATA_DIR, "scenario_config.json");

function stabRoleCheck(req) {
  const actorRoles = collectActorRoles(req);
  const isLtStb = actorRoles.has("LTSTB") || actorRoles.has("LTSTBSTV");
  if (isLtStb) return { ok: true, actorRoles };
  if (actorRoles.has("S3")) {
    const ltStbOnline = User_isAnyRoleOnline(
      ["LTSTB", "LTSTBSTV"],
      { activeWithinMs: USER_ONLINE_ROLE_ACTIVE_LIMIT_MS },
    );
    if (!ltStbOnline) return { ok: true, actorRoles };
  }
  return { ok: false, actorRoles };
}

function nowDatumZeit() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return {
    datum: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    zeit: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
}

function createSystemProtocolEntry({ information, identity, actorRole }) {
  const { datum, zeit } = nowDatumZeit();
  const userBy = identity.displayName || "SYSTEM";
  const id = randomUUID();
  const histEntry = {
    ts: Date.now(),
    action: "create",
    by: userBy,
    after: null, // filled below
  };
  const payload = {
    nr: 0, // set later
    id,
    datum,
    zeit,
    anvon: actorRole || "SYSTEM",
    information,
    infoTyp: "Information",
    uebermittlungsart: { aus: true, kanalNr: "SYS" },
    ergehtAn: [],
    zu: "",
    massnahmen: [],
    printCount: 0,
    createdBy: userBy,
    lastBy: userBy,
    history: [histEntry],
  };
  histEntry.after = snapshotForHistory(payload);
  return { payload, histEntry };
}

// Filesystem status and PostgreSQL are distinct stores. If the ETB write fails,
// restore the previous marker and surface failure; never claim a successful transition.
async function setStatusWithEtb(etb,active,actor,startedAt){
  const file=path.join(DATA_DIR,STAB_STATUS_REL);
  const previous=await fsp.readFile(file).catch(e=>{if(e.code==="ENOENT")return null;throw e;});
  await setStabStatus(DATA_DIR,active);
  try{
    return await etb.recordLifecycleLocked(active?"start":"end",actor,await captureBusinessContext(DATA_DIR),startedAt);
  }catch(err){
    try{if(previous===null)await fsp.unlink(file).catch(e=>{if(e.code!=="ENOENT")throw e;});else await writeFileAtomic(file,previous);}
    catch(rollbackError){console.error("[etb] Stabsstatus konnte nicht zurückgesetzt werden",rollbackError);throw new Error("ETB-Schreibfehler und Rücksetzen des Stabsstatus fehlgeschlagen",{cause:err});}
    throw err;
  }
}

router.post("/stab/hochfahren", express.json(), async (req, res) => {
  try {
    const identity = resolveUserIdentity(req);
    if (!identity.userId) {
      return res.status(401).json({ ok: false, error: "UNAUTHORIZED" });
    }
    const { ok: allowed, actorRoles } = stabRoleCheck(req);
    if (!allowed) {
      return res.status(403).json({ ok: false, error: "Nur LtStB/LtStbStv oder S3 (wenn LtStB nicht online) erlaubt." });
    }

    const { einsatztitel = "", ausgangslage = "", wetter = "", dienststelle } = req.body || {};

    const newScenarioId = await withScenarioLifecycleLock(DATA_DIR,async()=>{
      const etb=createEtbService({dataDir:DATA_DIR,withClient:withEinfoDbClient,withBoardLock:fn=>withBoardFiles(path.join(DATA_DIR,"board.json"),fn)});
      return resumeStabStart({
        dataDir: DATA_DIR,
        create: () => {
          const scenarioId = `scenario_${Date.now()}`;
          const config = { wetter, artDesEreignisses: ausgangslage, ausgangslage, einsatztitel, scenarioId };
          if (typeof dienststelle === "string") config.dienststelle = dienststelle.trim();
          const actorRole = resolveActorRole(req) || [...actorRoles][0] || "SYSTEM";
          const actor = { id: identity.userId, displayName: identity.displayName, roles: [actorRole] };
          const information = ausgangslage || `Stab hochgefahren (Initialsetup). scenarioId=${scenarioId}`;
          const { payload } = createSystemProtocolEntry({ information, identity, actorRole });
          return { config, actor, payload };
        },
        preflight: () => etb.preflight(),
        reset: async scenarioId => {
          await runInitialSetup({ dataDir: DATA_DIR, preserveStabStatus: true,
            lifecycleLocked: true, pendingStartId: scenarioId });
          invalidateProtocolCache();
        },
        configure: config => writeFileAtomic(SCENARIO_CONFIG_FILE, JSON.stringify(config, null, 2)),
        verify: async scenarioId => {
          const current = JSON.parse(await fsp.readFile(SCENARIO_CONFIG_FILE, "utf8"));
          if (current.scenarioId !== scenarioId) throw new Error("Ereignis-ID wurde zwischenzeitlich geändert.");
        },
        log: payload => ensureCreateRowInCsv(payload, CSV_FILE),
        activate: (actor, startedAt) => setStatusWithEtb(etb, true, actor, startedAt),
      });
    });
    res.json({ ok: true, scenarioId: newScenarioId, message: `Stab hochgefahren. scenarioId=${newScenarioId}` });
  } catch (err) {
    console.error("[protocol/stab/hochfahren]", err);
    res.status(500).json({ ok: false, error: err.message, ...(err.pendingStart ? { pendingStart: true, scenarioId: err.scenarioId } : {}) });
  }
});

router.post("/einsatz/beenden", express.json(), async (req, res) => {
  try {
    const identity = resolveUserIdentity(req);
    if (!identity.userId) {
      return res.status(401).json({ ok: false, error: "UNAUTHORIZED" });
    }
    const { ok: allowed, actorRoles } = stabRoleCheck(req);
    if (!allowed) {
      return res.status(403).json({ ok: false, error: "Nur LtStB/LtStbStv oder S3 (wenn LtStB nicht online) erlaubt." });
    }

    await withScenarioLifecycleLock(DATA_DIR,async()=>{
      const etb=createEtbService({dataDir:DATA_DIR,withClient:withEinfoDbClient,withBoardLock:fn=>withBoardFiles(path.join(DATA_DIR,"board.json"),fn)});
    if (await readPendingStabStart(DATA_DIR)) throw new Error("Stabsstart noch nicht abgeschlossen. Bitte zuerst hochfahren fortsetzen.");
    // Read current scenarioId for informational purposes
    let scenarioId = "";
    try {
      const cfg = JSON.parse(await fsp.readFile(SCENARIO_CONFIG_FILE, "utf8"));
      scenarioId = cfg.scenarioId || "";
    } catch { /* ignore */ }

    if (!scenarioId) throw new Error("Kein Einsatz für das Einsatztagebuch vorhanden");
    await etb.preflight();
    await etb.syncLocked();
    const actorRole = resolveActorRole(req) || [...actorRoles][0] || "SYSTEM";
    const info = `Einsatz beendet${scenarioId ? ` (scenarioId=${scenarioId})` : ""}`;
    const { payload, histEntry } = createSystemProtocolEntry({ information: info, identity, actorRole });

    // Nr stays 0 – must not influence regular protocol numbering
    histEntry.after = snapshotForHistory(payload);
    // Only CSV – no entry in protocol.json
    await appendHistoryEntriesToCsv(payload, [histEntry], CSV_FILE);

    await setStatusWithEtb(etb,false,{id:identity.userId,displayName:identity.displayName,roles:[actorRole]});
    });
    res.json({ ok: true });
  } catch (err) {
    console.error("[protocol/einsatz/beenden]", err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

export default router;
export function invalidateProtocolCache() { cachedJson = null; lastVersion=null; serializedSnapshot=null; compactProtocolText=null; csvStructureEnsured=false; ensureFilesPromise=null; }
