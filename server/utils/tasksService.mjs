// server/utils/tasksService.mjs
import fsp from "fs/promises";
import path from "node:path";
import { appendCsvRow } from "../auditLog.mjs";
import { getDefaultDueOffsetMinutes } from "./defaultDueOffset.mjs";
import { AUFG_HEADERS, buildAufgabenLog, ensureAufgabenLogFile } from "./aufgabenLog.mjs";
import { DATA_ROOT } from "./pdfPaths.mjs";
import { withJsonFileLock, writeFileAtomic } from "./atomicFile.mjs";
import { normalizeTaskBoard } from "./taskBoardFormat.mjs";
import { readVersionedJson, invalidateVersionedJson } from "./versionedJson.mjs";
import { parseCsvRecords } from "./protocolCsv.mjs";



const DATA_DIR   = DATA_ROOT; // => <repo>/server/data oder konfigurierter Pfad
const AUFG_PREFIX = "Aufg";
const DEFAULT_DUE_OFFSET_MINUTES = getDefaultDueOffsetMinutes();

function normalizeBoardId(roleId){
  const raw = String(roleId ?? "").trim().toUpperCase();
  const norm = raw.replace(/[^A-Z0-9_-]/g, "");
  if (!norm) throw new Error("roleId missing");
  return norm;
}

function canonicalRoleKey(value){
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const match = raw.match(/\b(S[1-6]|EL|LTSTB)\b/i);
  if (match) return match[1].toUpperCase();
  return raw.replace(/\s+/g, "").toUpperCase();
}

/**
 * Serialisiert Laden -> Ändern -> Speichern eines Aufgaben-Boards (pro Board-Datei),
 * im Prozess UND prozessübergreifend (Chatbot-Worker/Simulation schreiben dieselben Dateien).
 * Ohne Sperre können zwei gleichzeitige Änderungen am selben Board denselben alten
 * Stand laden; die später gespeicherte überschreibt dann die andere (verlorene Karte).
 * Alle Schreiber von Aufg_board_*.json müssen diese Sperre verwenden.
 */
export function withAufgBoardLock(roleId, fn){
  return withJsonFileLock(boardPath(roleId), fn);
}

export function boardPath(roleId){
  return path.join(DATA_DIR, `${AUFG_PREFIX}_board_${normalizeBoardId(roleId)}.json`);
}
function logPath(roleId){
  return path.join(DATA_DIR, `${AUFG_PREFIX}_log_${normalizeBoardId(roleId)}.csv`);
}
async function ensureDir(){ await fsp.mkdir(DATA_DIR,{recursive:true}); }
export async function loadBoard(roleId){
  await ensureDir();
  try {
    return normalizeTaskBoard(await readVersionedJson(boardPath(roleId)));
  } catch (e) {
    if (e?.code === "ENOENT") return { items: [] };
    throw e;
  }
}
export async function saveBoard(roleId, board){
  await ensureDir();
  const file = boardPath(roleId);
  await writeFileAtomic(file, JSON.stringify(normalizeTaskBoard(board), null, 2), "utf8");
  invalidateVersionedJson(file);
}

function normalizeDueAt(v){
  if (v == null || v === "") return null;
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

const AUFG_LOG_ACTION_COL = AUFG_HEADERS.indexOf("Aktion");
const AUFG_LOG_ID_COL = AUFG_HEADERS.indexOf("ID");

/**
 * Trägt die "Angelegt"-Zeile einer Karte im Aufgaben-Log nach, falls sie fehlt
 * (Prüfung über Aktion UND ID). Nie doppelt. Liefert true, wenn nachgetragen wurde.
 */
export async function ensureCreateRowInAufgLog(logFile, card, { role = "", user = "" } = {}){
  if (!logFile || !card?.id) return false;
  let content = "";
  try { content = await fsp.readFile(logFile, "utf8"); }
  catch (err) { if (err?.code !== "ENOENT") throw err; }
  const id = String(card.id);
  if (content.includes(id)) {
    const has = parseCsvRecords(content).some(
      (rec) => rec[AUFG_LOG_ID_COL] === id && rec[AUFG_LOG_ACTION_COL] === "Angelegt"
    );
    if (has) return false;
  }
  await ensureAufgabenLogFile(logFile);
  await appendCsvRow(
    logFile,
    AUFG_HEADERS,
    buildAufgabenLog({ role, action: "create", item: card, toStatus: card.status, user }),
    null
  );
  return true;
}

export async function ensureTaskForRole({
  roleId,
  protoNr,
  item,
  actor,
  actorRole,
  responsibleLabel,
  repairAuditLog = false,
}){
  const responsible = String(responsibleLabel ?? roleId ?? "").trim();
  if (!responsible) return null;
  const boardId = normalizeBoardId(roleId ?? responsible);
  const roleKey = canonicalRoleKey(responsible);
  const logRole = String(responsibleLabel ?? roleId ?? boardId).trim() || boardId;
  const actorRoleValue = typeof actorRole === "string" ? actorRole.trim() : "";

  // Prüfen + Anlegen atomar je Board (sonst bei gleichzeitigen Aufrufen doppelte bzw. verlorene Karten)
  return withAufgBoardLock(boardId, async () => {
  // idempotent: existiert bereits Karte mit derselben Protokoll-Nr + Rolle?
  const board = await loadBoard(boardId);
  const existing = (board.items || []).find((it) => {
    const sameProto = String(it?.meta?.protoNr || "") === String(protoNr || "");
    const sameRole = canonicalRoleKey(it?.responsible) === roleKey;
    return sameProto && sameRole;
  });
  if (existing) {
    // Wiederholung nach Abbruch: Karte gespeichert, aber "Angelegt"-Zeile im Aufgaben-Log fehlt
    if (repairAuditLog) {
      await ensureCreateRowInAufgLog(logPath(boardId), existing, {
        role: actorRoleValue || logRole,
        user: (typeof actor === "string" ? actor.trim() : "") || existing.createdBy || "",
      });
    }
    return null;
  }

  const defaultDueAt = new Date(Date.now() + DEFAULT_DUE_OFFSET_MINUTES * 60 * 1000);
  const dueAt = normalizeDueAt(item?.dueAt) ?? defaultDueAt.toISOString();

  const creator = typeof actor === "string" ? actor.trim() : actor ? String(actor).trim() : "";

  const card = {
    id: `p-${Date.now()}-${Math.random().toString(36).slice(2,6)}`,
    title: item.title || "Aufgabe",
    type: item.type || "",
    responsible,
    desc: item.desc || "",
    status: "Neu",
    kind: "task",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    dueAt,
    originProtocolNr: protoNr ?? null,
    meta: { ...(item.meta||{}), protoNr },
    createdBy: creator || null
  };
  board.items = [card, ...(board.items||[])];
  await saveBoard(boardId, board);
  const logFile = logPath(boardId);
  await ensureAufgabenLogFile(logFile);
  await appendCsvRow(
    logFile,
    AUFG_HEADERS,
    buildAufgabenLog({
      role: actorRoleValue || logRole,
      action: "create",
      item: card,
      toStatus: card.status,
      user: creator || actor || "",
    }),
    null
  );
  return card;
  });
}
