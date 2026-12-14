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

// Personnel permission is independent of the tactical board. Legacy S1
// retains its default; explicit grants apply to other non-passive roles.
export async function hasPersonnelEditPermission(user,getRoles=configRoles.get){
  const ids=new Set([user?.role,...(Array.isArray(user?.roles)?user.roles:[])].map(idOf));
  const raw=await getRoles(),roles=Array.isArray(raw)?raw:raw?.roles;
  return Array.isArray(roles)&&roles.some(role=>{
    if(!ids.has(idOf(role))||role.passiveDisplay)return false;
    const apps=roleApps(role);
    return (apps.personal??(idOf(role)==="S1"&&["view","edit"].includes(apps.einsatzboard)?"edit":"none"))==="edit";
  });
}

export async function hasPersonnelViewPermission(user,getRoles=configRoles.get){
  const ids=new Set([user?.role,...(Array.isArray(user?.roles)?user.roles:[])].map(idOf));
  const raw=await getRoles(),roles=Array.isArray(raw)?raw:raw?.roles;
  return Array.isArray(roles)&&roles.some(role=>ids.has(idOf(role))&&["einsatzboard","personal"].some(app=>["view","edit"].includes(roleApps(role)[app])));
}

// Independent, explicit contact-only permission. Passive display roles never write.
export async function hasTileContactEditPermission(user,getRoles=configRoles.get){
  const ids=new Set([user?.role,...(Array.isArray(user?.roles)?user.roles:[])].map(idOf).filter(Boolean));
  if(!ids.size)return false;
  const raw=await getRoles(),roles=Array.isArray(raw)?raw:raw?.roles;
  if(!Array.isArray(roles))throw new Error("Ungültige Rollenrichtlinie");
  return roles.some(role=>ids.has(idOf(role))&&!role.passiveDisplay&&roleApps(role).kachelkontakt==="edit");
}


// S6 may maintain contact details, but not initiate incident print/mail or
// upload invitations. Independently assigned tactical roles retain their rights.
export async function hasIncidentActionPermission(user,getRoles=configRoles.get){
  const ids=[user?.role,...(Array.isArray(user?.roles)?user.roles:[])].map(idOf).filter(Boolean);
  if(!ids.includes("S6"))return true;
  return hasBoardEditPermission({roles:ids.filter(id=>id!=="S6")},getRoles);
}
export async function requireIncidentActionPermission(req,res,next){
  try{
    if(await hasIncidentActionPermission(req.user))return next();
    return res.status(403).json({ok:false,error:"Nur Kontaktbearbeitung zulässig"});
  }catch{return res.status(503).json({ok:false,error:"Rollenrichtlinie nicht verfügbar"});}
}
