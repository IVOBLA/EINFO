// Authorization shared by the SQL operational HTTP routes.
import {configRoles} from "../services/configRoles.mjs";
import {roleApps} from "../utils/roleApps.mjs";
import {canonicalRoleId,trimRoleLabel} from "../utils/protocolTaskRules.mjs";
import {User_isAnyRoleOnline} from "../User_auth.mjs";
import { publicErrorStatus, publicErrorMessage } from "../utils/publicError.mjs";

const PROTOCOL_APP_ID="protokoll", AUFGABEN_APP_ID="aufgabenboard";
const collectActorRoles = (req) => {
  const roles = new Set();
  const add = (raw) => {
    const id = canonicalRoleId(raw);
    if (id) roles.add(id);
  };
  add(req?.user?.role?.id ?? req?.user?.role);
  if (Array.isArray(req?.user?.roles)) {
    for (const r of req.user.roles) {
      if (!r) continue;
      if (typeof r === "string") add(r);
      else if (typeof r?.id === "string") add(r.id);
      else if (typeof r?.role === "string") add(r.role);
    }
  }
  return roles;
};
async function loadRolesVAny() {
  return (await configRoles.get()).map(entry=>{
    const canonicalId=canonicalRoleId(entry.id)||trimRoleLabel(entry.id).toUpperCase();
    return {id:canonicalId,apps:roleApps(entry)};
  }).filter(r=>r.id);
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

export async function userHasProtocolEditPermission(req) {
  if (await userHasAppEditPermission(req, PROTOCOL_APP_ID)) {
    return true;
  }

  // Fallback: Ist kein LtStb/LtStbStv online, darf S3 bearbeiten
  const actorRoles = collectActorRoles(req);
  if (!actorRoles.has("S3")) return false;

  const ltStbAvailable = await User_isAnyRoleOnline(
    ["LTSTB", "LTSTBSTV"]
  );

  return !ltStbAvailable;
}

export async function userHasAufgabenboardEditPermission(req) {
  return userHasAppEditPermission(req, AUFGABEN_APP_ID);
}

export async function stabRoleCheck(req) {
  const actorRoles = collectActorRoles(req);
  const isLtStb = actorRoles.has("LTSTB") || actorRoles.has("LTSTBSTV");
  if (isLtStb) return { ok: true, actorRoles };
  if (actorRoles.has("S3")) {
    const ltStbOnline = await User_isAnyRoleOnline(
      ["LTSTB", "LTSTBSTV"]
    );
    if (!ltStbOnline) return { ok: true, actorRoles };
  }
  return { ok: false, actorRoles };
}

function safeJson(res, statusCode, payload, logLabel = "aufgabenRoutes") {
  if (res.headersSent) {
    console.warn(`[${logLabel}] Antwort bereits gesendet, überspringe Fehlerantwort`, payload);
    return;
  }
  res.status(statusCode).json(payload);
}

const BAD = new Set(["", "NULL", "UNDEFINED", "NONE", "N/A"]);
const BOARD_ADMIN_ROLES = new Set(["LTSTB", "LTSTBSTV"]);
const normRole = (s) => {
  const v = String(s ?? "").trim().toUpperCase();
  const clean = v.replace(/[^A-Z0-9_-]/g, "");
  return BAD.has(clean) ? "" : clean;
};

// --- Rollen aus den Headern oder aus der Anfrage ermitteln ---
function normalizeRoleList(values = []) {
  const list = [];
  const add = (value) => {
    const norm = normRole(value);
    if (norm && !list.includes(norm)) list.push(norm);
  };
  for (const entry of values) {
    if (!entry) continue;
    if (typeof entry === "string") add(entry);
    else if (typeof entry?.id === "string") add(entry.id);
    else if (typeof entry?.role === "string") add(entry.role);
  }
  return list;
}

function requestedRoleFromReq(req) {
  return normRole(req.query?.role ?? req.body?.role ?? req.body?.userRole);
}

export function userRoleFromReq(req) {
  const u = req.user || {};
  const userRoles = normalizeRoleList([
    u.role,
    u?.role?.id,
    ...(Array.isArray(u.roles) ? u.roles : []),
  ]);
  const requested = requestedRoleFromReq(req);
  if (requested && userRoles.includes(requested)) return requested;
  if (userRoles.length) return userRoles[0];
  return ""; // Rollen ausschließlich aus der authentifizierten Sitzung
}

// Fremde Aufgabenboards lesen: LtStb und LtStbStv immer, S3 nur solange keiner von beiden angemeldet ist.
// Gilt für GET /api/aufgaben und für die Einsatzdaten des Lage-Chats.
export async function canReadForeignTaskBoards(role, { isAnyRoleOnline = User_isAnyRoleOnline } = {}) {
  return BOARD_ADMIN_ROLES.has(role) || (role === "S3" && !await isAnyRoleOnline([...BOARD_ADMIN_ROLES]));
}

export async function targetRoleOrSend(req, res) {
  const userRole = userRoleFromReq(req);
  const qRole = normRole(req.query.role ?? req.body?.role);
  const target = qRole || userRole;     // <= wenn Query „null/leer“, nimm userRole

  if (!userRole) { res.status(401).json({ error: "unauthorized (no role)" }); return null; }
  if (!target) { res.status(400).json({ error: "role missing" }); return null; }
  if (target !== userRole) {
    const canOverride = req.method === "GET" && !!qRole && await canReadForeignTaskBoards(userRole);
    if (!canOverride) { res.status(403).json({ error: "forbidden (role mismatch)" }); return null; }
  }

  return target;
}

// ========== Rechteprüfung (aufgabenboard: edit) ==========
export async function requireAufgabenEdit(req, res, selectedRole = userRoleFromReq(req)) {
  const roleId = selectedRole?.toUpperCase();
  if (!roleId) { res.status(401).json({ error: "unauthorized (no role)" }); return false; }
  try {
    const roles = (await configRoles.get()).map(toRoleObj).filter(Boolean);
    const r = roles.find(x => x.id === roleId);
    const lvl = (r?.apps?.aufgabenboard || r?.apps?.["aufgabenboard"]) || "none";
    if (String(lvl).toLowerCase() !== "edit") {
      res.status(403).json({ error: "forbidden (no edit permission for aufgabenboard)" });
      return false;
    }
    return true;
  } catch (e) {
    safeJson(res, publicErrorStatus(e), { error: "roles_read_failed", detail: publicErrorMessage(e) });
    return false;
  }
}

function toRoleObj(r) {
  if (!r) return null;
  return { id: (r.id || r.label || "").toString().toUpperCase(), apps: roleApps(r) };
}
