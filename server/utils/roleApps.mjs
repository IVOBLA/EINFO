import {canonicalRoleId} from "./protocolTaskRules.mjs";

// Explicit apps (including an empty map) take precedence over legacy capabilities.
// Only the historical Admin wildcard implies edit on the three established apps.
export const POLICY_APPS = ["einsatzboard", "aufgabenboard", "protokoll"];
const levels = new Set(["none", "view", "edit"]);
export function roleApps(role) {
  if (role?.apps && typeof role.apps === "object" && !Array.isArray(role.apps)) {
    return Object.fromEntries(Object.entries(role.apps).map(([key,level])=>[key,key==="kachelkontakt"&&level==="view"?"none":level]).filter(([key, level]) =>
      /^[a-z0-9_-]+$/.test(key) && levels.has(level)));
  }
  const apps = Object.create(null);
  const capabilities = Array.isArray(role?.capabilities) ? role.capabilities : [];
  if (String(role?.id ?? role?.label).toUpperCase() === "ADMIN" && capabilities.includes("*")) {
    for (const app of POLICY_APPS) apps[app] = "edit";
  }
  for (const cap of capabilities) {
    const match = String(cap).trim().match(/^([a-z0-9_-]+)[:.](none|view|edit)$/i);
    if (!match) continue;
    const [, key, value] = match;
    const app = key.toLowerCase(), level = app==="kachelkontakt"&&value.toLowerCase()==="view"?"none":value.toLowerCase();
    if (apps[app] !== "edit" || level === "edit") apps[app] = level;
  }
  return { ...apps };
}

// The same eligibility rule is used by the Admin GUI and the authoritative server.
const STAFF_ROLE_IDS=new Set(["ADMIN","LTSTB","LTSTBSTV","S1","S2","S3","S4","S5","S6","EL","MS"]);
export function passiveDisplayBlockReason(role) {
  const id=String(role?.id??role?.label??"").trim();
  if(STAFF_ROLE_IDS.has(canonicalRoleId(id)))return "Stabsrollen und Admin können keine Anzeige-Rollen sein.";
  if(Object.values(roleApps(role)).some(level=>level==="edit"))return "Anzeige-Rollen dürfen keine Schreibrechte haben.";
  return "";
}

// Shared standard for explicit Admin reset/new role, never overwrites saved policies.
export function skkmRights(id){
  const role=String(id).toUpperCase();
  return {personal:[role==="S1"?"edit":"none","41"],kachelkontakt:[role==="S6"?"edit":"none","46"],
    ...(role==="S3"?{einsatzboard:["edit","43"],aufgabenboard:["edit","43"],protokoll:["edit","43"],protokolle:["edit","43"]}
    :role==="S2"?{einsatzboard:["edit","42"],aufgabenboard:["edit","42"],protokoll:["edit","42"]}
    :role==="S6"?{einsatzboard:["view","42"],aufgabenboard:["edit","46"],protokoll:["edit","46"],protokolle:["none","46"]}:{})};
}
