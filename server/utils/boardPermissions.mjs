import { roleApps } from "./roleApps.mjs";
import { readVersionedJson } from "./versionedJson.mjs";
const idOf = value => String(typeof value === "string" ? value : value?.id ?? value?.role ?? "").trim().toUpperCase();
export async function hasBoardEditPermission(user, rolesFile) {
  const ids = new Set([user?.role, ...(Array.isArray(user?.roles) ? user.roles : [])].map(idOf).filter(Boolean));
  if (!ids.size) return false;
  const raw = await readVersionedJson(rolesFile);
  const roles = Array.isArray(raw) ? raw : raw?.roles;
  if (!Array.isArray(roles)) throw new Error("Ungültige Rollenrichtlinie");
  return roles.some(role => {
    if (!ids.has(idOf(role))) return false;
    return roleApps(role).einsatzboard === "edit";
  });
}
