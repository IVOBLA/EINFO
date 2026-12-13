import { roleApps } from "./roleApps.mjs";
import {configRoles} from "../services/configRoles.mjs";
const idOf = value => String(typeof value === "string" ? value : value?.id ?? value?.role ?? "").trim().toUpperCase();
export async function hasBoardEditPermission(user, getRoles=configRoles.get) {
  const ids = new Set([user?.role, ...(Array.isArray(user?.roles) ? user.roles : [])].map(idOf).filter(Boolean));
  if (!ids.size) return false;
  const raw = await getRoles();
  const roles = Array.isArray(raw) ? raw : raw?.roles;
  if (!Array.isArray(roles)) throw new Error("Ungültige Rollenrichtlinie");
  return roles.some(role => {
    if (!ids.has(idOf(role))) return false;
    return roleApps(role).einsatzboard === "edit";
  });
}

// S1's existing special personnel right is configurable independently of
// the tactical board. Legacy S1 roles keep their personnel right unless
// explicitly restricted; no unknown/passive role receives it.
export async function hasPersonnelEditPermission(user,getRoles=configRoles.get){
  const ids=new Set([user?.role,...(Array.isArray(user?.roles)?user.roles:[])].map(idOf));
  if(!ids.has("S1"))return false;
  const raw=await getRoles(),roles=Array.isArray(raw)?raw:raw?.roles;
  const role=roles?.find(r=>idOf(r)==="S1"&&!r.passiveDisplay);
  const apps=roleApps(role);
  return !!role&&["view","edit"].includes(apps.einsatzboard)&&(apps.personal??"edit")==="edit";
}
