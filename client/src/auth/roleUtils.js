// client/src/auth/roleUtils.js
let ROLE_MAP = null;
let INIT_P;
let POLICY_REVISION=0;

function currentUser() {
  try {
    const w = typeof window !== "undefined" ? window : {};
    const ls = w.localStorage, ss = w.sessionStorage;
    const candidates = [
      () => w.__USER__,
      () => w.__APP_AUTH__?.user,
      () => ls && JSON.parse(ls.getItem("auth.user") || "null"),
      () => ls && JSON.parse(ls.getItem("user") || "null"),
      () => ss && JSON.parse(ss.getItem("auth.user") || "null"),
      () => ss && JSON.parse(ss.getItem("user") || "null"),
    ];
    for (const f of candidates) { const u = f?.(); if (u) return u; }
  } catch {}
  return null;
}

// client/src/auth/roleUtils.js
async function fetchRolesOnce() {
  if (ROLE_MAP) return ROLE_MAP;
  if (INIT_P)   return INIT_P;

  const revision=POLICY_REVISION;
  const pending=(async () => {
    async function get(url) {
      const r = await fetch(url, { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      const j = await r.json();
      return Array.isArray(j) ? j : (j.roles || []);
    }

    let roles;
    try { roles = await get("/api/user/roles"); }
    catch { return new Map(); } // no file fallback, deny until a subsequent successful fetch
    const map = new Map();
    for (const r of roles || []) {
      if (!r || !r.id) continue;
      map.set(String(r.id).toUpperCase(), {
        id: r.id,
        label: r.label || r.id,
        apps: r.apps || {},
        passiveDisplay:r.passiveDisplay===true,
      });
    }
    if(revision===POLICY_REVISION)ROLE_MAP = map;
    return map;
  })().finally(()=>{if(INIT_P===pending)INIT_P=null;});
  INIT_P=pending;
  return pending;
}

function userRoleIds(u) {
  const ids = [];
  if (!u) return ids;
  if (u.role) {
    if (typeof u.role === "string") ids.push(u.role);
    else if (typeof u.role?.id === "string") ids.push(u.role.id);
  }
  if (Array.isArray(u.roles)) {
    for (const r of u.roles) {
      if (typeof r === "string") ids.push(r);
      else if (typeof r?.id === "string") ids.push(r.id);
    }
  }
  return ids.map(s => String(s).trim().toUpperCase());
}

// Public API
export async function initRolePolicy() { await fetchRolesOnce(); }
export async function refreshRolePolicy(){
  POLICY_REVISION++; ROLE_MAP=null; INIT_P=null;
  await fetchRolesOnce();
}

export function canEditApp(appId, userLike) {
  const u = userLike ?? currentUser();
  if (!ROLE_MAP) return false; // bis initRolePolicy() lief: vorsichtshalber read-only
  const ids = userRoleIds(u);
  const key = String(appId);
  for (const id of ids) {
    const role = ROLE_MAP.get(id);
    const level = role?.apps?.[key]; // "edit" | "view"
    if (level === "edit") return true;
  }
  return false;
}

// Aufgabenboards sind rollenbezogen: Schreibrechte gelten für die ausgewählte,
// tatsächlich zugewiesene Rolle, nicht für die Summe aller Benutzerrollen.
export function canEditAppForRole(appId, roleId, userLike) {
  const id = String(roleId ?? "").trim().toUpperCase();
  if (!id || !ROLE_MAP || !userRoleIds(userLike ?? currentUser()).includes(id)) return false;
  return ROLE_MAP.get(id)?.apps?.[String(appId)] === "edit";
}

export function isReadOnlyApp(appId, userLike) {
  return !canEditApp(appId, userLike);
}

export function hasRole(roleId, userLike) {
  const target = String(roleId || "").trim().toUpperCase();
  if (!target) return false;
  const ids = userRoleIds(userLike ?? currentUser());
  return ids.includes(target);
}

export function getAllRoles() {
  if (!ROLE_MAP) return [];
  return Array.from(ROLE_MAP.entries()).map(([id, role]) => ({
    id,
    label: role?.label || role?.id || id,
    apps: role?.apps ? { ...role.apps } : {},
  }));
}

export function canEditTileContact(userLike){
  const user=userLike??currentUser();
  return Array.from(ROLE_MAP?.entries()??[]).some(([id,role])=>hasRole(id,user)&&!role.passiveDisplay&&role.apps?.kachelkontakt==="edit");
}

export function canEditPersonnel(userLike){
  const user=userLike??currentUser();
  return Array.from(ROLE_MAP?.entries()??[]).some(([id,role])=>hasRole(id,user)&&!role.passiveDisplay&&(role.apps?.personal??(id==="S1"&&["view","edit"].includes(role.apps?.einsatzboard)?"edit":"none"))==="edit");
}


// In the S6 workplace the incident dialog is contact-only, regardless of
// additional roles. Outside it, separately authorized tactical roles retain access.
export function isS6ContactOnly(userLike,workplaceId){
  const u=userLike??currentUser();
  return workplaceId==="S6" || (hasRole("S6",u)&&!userRoleIds(u).some(id=>id!=="S6"&&canEditAppForRole("einsatzboard",id,u)));
}
