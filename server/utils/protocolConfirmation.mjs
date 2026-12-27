import {canonicalRoleId} from "./protocolTaskRules.mjs";
import {hasDirectCommunication} from "./directCommunication.mjs";
const CONFIRM_ROLES = new Set(["LTSTB", "LTSTBSTV", "S3"]);
const PRIMARY_CONFIRM_ROLES = new Set(["LTSTB", "LTSTBSTV"]);
const BACKUP_CONFIRM_ROLE = "S3";
export const defaultConfirmation = () => ({ confirmed: false, by: null, byRole: null, at: null });
export const normalizeConfirmation = (value) => {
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
/** Rollen des Benutzers, die bestätigen oder verwerfen dürfen: S3 nur, solange kein LtStb/LtStbStv angemeldet ist. */
export const availableConfirmRoles = async (actorRoles, isPrimaryOnline) => {
  const ltStbAvailable = await isPrimaryOnline([...PRIMARY_CONFIRM_ROLES]);
  return [...actorRoles]
    .filter((roleId) => CONFIRM_ROLES.has(roleId))
    .filter((roleId) => roleId !== BACKUP_CONFIRM_ROLE || !ltStbAvailable);
};
export const sanitizeProtocolConfirmation = async (input, { existing, identity, actorRoles, isPrimaryOnline }) => {
  const existingNorm = normalizeConfirmation(existing);
  const existingRole = existingNorm.confirmed ? canonicalRoleId(existingNorm.byRole) || existingNorm.byRole || null : null;
  const actorHasExistingRole = existingRole
    ? actorRoles.has(existingRole) ||
      (existingRole === BACKUP_CONFIRM_ROLE && [...actorRoles].some((roleId) => PRIMARY_CONFIRM_ROLES.has(roleId)))
    : false;
  const actorConfirmRoles = await availableConfirmRoles(actorRoles, isPrimaryOnline);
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


const FINALIZE_INTERNAL_IDS = new Set(["EL","LTSTB","LTSTBSTV","S1","S2","S3","S4","S5","S6"]);
export function finalizeHasExternalRecipients(entry) {
  const recs = Array.isArray(entry?.ergehtAn) ? entry.ergehtAn : [];
  for (const r of recs) {
    if (!FINALIZE_INTERNAL_IDS.has(String(r ?? "").trim().toUpperCase())) return true;
  }
  return !!(entry?.ergehtAnText && String(entry.ergehtAnText).trim());
}
export function finalizeIsOutgoing(entry) {
  const u = entry?.uebermittlungsart || {};
  if (u.aus === true) return true;
  return /aus/i.test(typeof u.richtung === "string" ? u.richtung : "");
}
export const needsProtocolConfirmation=entry=>finalizeIsOutgoing(entry)&&finalizeHasExternalRecipients(entry)&&!hasDirectCommunication(entry);
