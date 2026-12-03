import { roleApps } from "./utils/roleApps.mjs";
import { promises as fs } from "fs";
import path from "path";
import { writeFileAtomic, withJsonFileLock } from "./utils/atomicFile.mjs";
import { fileMutex } from "./utils/fileMutex.mjs";
import { createVersionedReader } from "./utils/versionedJson.mjs";
import {
  User_deriveKey, User_encryptJSON, User_decryptJSON,
  User_hmacVerifyBlob, User_hashPassword, User_verifyPassword
} from "./User_crypto.mjs";

let _master = null;
let _paths  = null;
// Private cache for encrypted data and password hashes; never share objects with callers.
const readUserJson = createVersionedReader({maxEntries:4});

export const User_isUnlocked = ()=> !!_master;

function _extractRoleId(value){
  if (!value) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "object") {
    if (typeof value.id === "string") return value.id.trim();
    if (typeof value.role === "string") return value.role.trim();
    if (typeof value.label === "string") return value.label.trim();
  }
  return "";
}
function _normalizeRoleList(input, fallback){
  const out = [];
  const add = (raw) => {
    const id = _extractRoleId(raw);
    if (id && !out.includes(id)) out.push(id);
  };
  if (Array.isArray(input)) input.forEach(add);
  else if (input !== undefined) add(input);
  if (Array.isArray(fallback)) fallback.forEach(add);
  else if (fallback !== undefined) add(fallback);
  return out;
}
function _ensureUserRoles(user, fallback){
  if (!user) return user;
  const normalized = _normalizeRoleList(user.roles?.length ? user.roles : undefined, fallback ?? user.role);
  if (normalized.length){
    user.roles = normalized;
    user.role = normalized[0];
  }else{
    const single = _extractRoleId(user.role);
    user.role = single;
    user.roles = single ? [single] : [];
  }
  return user;
}

// ---------- role helpers (object/legacy) ----------
function _normalizeRolesIn(objArray){
  if (!Array.isArray(objArray)) return [{ id: "Admin", label: "Administrator", capabilities: ["*"] }];
  const out = [];
  for (const r of objArray) {
    if (typeof r === "string") {
      out.push({ id:r, label:r, capabilities: [] });
    } else if (r && typeof r.id === "string") {
      out.push({ id: r.id, label: r.label || r.id, capabilities: Array.isArray(r.capabilities) ? r.capabilities : [], ...(r.apps && typeof r.apps === "object" ? { apps: roleApps(r) } : {}) });
    }
  }
  // ensure Admin exists
  if (!out.some(r => r.id === "Admin")) {
    out.unshift({ id: "Admin", label: "Administrator", capabilities: ["*"] });
  }
  // cap to 11 total
  return out.slice(0, 11);
}

// Pfade inkl. Auth-Index -> jetzt im Unterordner "user"
export function User_initStore(dataDir){
  readUserJson.clear();
  const userDir = path.join(dataDir, "user");
  _paths = {
    master:  path.join(userDir, "User_master.json"),
    users:   path.join(userDir, "User_users.enc.json"),
    roles:   path.join(userDir, "User_roles.json"),
    fetcher: path.join(userDir, "User_fetcher.enc.json"),
    authIdx: path.join(userDir, "User_authIndex.json"),
    journal: path.join(userDir, "User_transaction.json"),
  };
  return _paths;
}
// ---------- intern: Vault & Auth-Index ----------
async function _loadVault(){
  if(!_master) throw new Error("MASTER_LOCKED");
  const key = _master.key;
  const pending = await _readJournal();
  const enc = pending ? pending.vault : await readUserJson(_paths.users);
  const v = User_decryptJSON(enc, key);
  if (!Array.isArray(v.users)) throw new Error("USER_VAULT_INVALID");
  v.users.forEach((u)=>_ensureUserRoles(u));
  if (!v.globalFetcherCreds) v.globalFetcherCreds = { username:"", password:"" };
  return v;
}
// Ein dauerhaft publiziertes Journal ist der Commit-Punkt für Vault UND Auth-Index.
async function _readJournal(){
  let raw;
  try { raw = await fs.readFile(_paths.journal, "utf8"); }
  catch(e) { if(e.code === "ENOENT") return null; throw e; }
  const j = JSON.parse(raw);
  if(j?.v !== 1 || !j.vault || typeof j.vault !== "object" || !Array.isArray(j.index?.users))
    throw new Error("USER_TRANSACTION_INVALID");
  return j;
}
function _indexFor(v){
  return { v:1, users: v.users.map(({id, username, displayName, role, roles, pass}) => ({id, username, displayName, role, roles:roles||[], pass})) };
}
async function _saveAuthIndex(idx){
  await writeFileAtomic(_paths.authIdx, JSON.stringify(idx, null, 2), "utf8", { mode: 0o600 });
}
async function _loadAuthIndex(){
  const pending = await _readJournal();
  const idx = pending ? pending.index : await readUserJson(_paths.authIdx);
  if(!Array.isArray(idx?.users)) throw new Error("USER_AUTH_INDEX_INVALID");
  idx.users.forEach(u => _ensureUserRoles(u));
  return idx;
}
async function _recoverTransaction(){
  const j = await _readJournal();
  if(!j) return;
  await writeFileAtomic(_paths.users, JSON.stringify(j.vault, null, 2), "utf8", {mode:0o600});
  await _saveAuthIndex(j.index);
  await fs.unlink(_paths.journal);
}
async function _saveUserState(v, master){
  if(!master || _master !== master) throw new Error("MASTER_LOCKED");
  const journal = {v:1, vault:User_encryptJSON(v, master.key), index:_indexFor(v)};
  await writeFileAtomic(_paths.journal, JSON.stringify(journal), "utf8", {mode:0o600});
  // Ab hier ist die Änderung committed. Leser verwenden das Journal, bis
  // beide Dateien erfolgreich materialisiert wurden; nächste Mutation wiederholt dies.
  try { await _recoverTransaction(); }
  catch(e) { console.error("[user-store] Commit gespeichert; Materialisierung ausstehend:", e.code || e.name); }
}
function _writeUsers(fn){
  return withJsonFileLock(_paths.master, async () => {
    await _recoverTransaction();
    const master = _master;
    if(!master) throw new Error("MASTER_LOCKED");
    return fn(master);
  });
}
function _readUsers(fn){
  return fileMutex.withLock("file:" + path.resolve(_paths.master), fn);
}

// ---------- Master / Setup ----------
async function existingSetupFile(file){
  try { await fs.lstat(file); return true; }
  catch(e){if(e.code==="ENOENT")return false;throw e;}
}
export async function User_setupMaster(password, admin = null){
  return withJsonFileLock(_paths.master, async () => {
  if (await User_hasMaster()) throw new Error("MASTER_EXISTS");
  // Ein Journal ohne Master gehört nicht zu einem regulären Setup: nicht überschreiben.
  if (await _readJournal()) throw new Error("USER_TRANSACTION_WITHOUT_MASTER");
  // Existing secret files may belong to a prior installation with a lost master marker.
  for(const file of [_paths.users,_paths.authIdx,_paths.fetcher]){
    if(await existingSetupFile(file))throw Object.assign(new Error("MASTER_SETUP_EXISTING_DATA"),{status:409});
  }
  const keepRoles=await existingSetupFile(_paths.roles);
  if(keepRoles){
    const existing=JSON.parse(await fs.readFile(_paths.roles,"utf8"));
    if(!Array.isArray(existing)&&!Array.isArray(existing?.roles))throw Object.assign(new Error("MASTER_SETUP_INVALID_ROLES"),{status:409});
  }
  const {key, salt, params} = await User_deriveKey(password);
  const verify = User_hmacVerifyBlob(key);
  // Admin vor jeglicher Veröffentlichung vorbereiten; Master-Datei ist Commit-Marker.
  const empty = { v:1, users:[], nextId:1, globalFetcherCreds:{ username:"", password:"" } };
  if (admin) {
    if (typeof admin.username !== "string" || !admin.username.trim() || typeof admin.password !== "string" || !admin.password) throw new Error("MISSING");
    const now = new Date().toISOString();
    empty.users.push({ id: empty.nextId++, username: admin.username, displayName: "Administrator", role: "Admin", roles: ["Admin"], pass: await User_hashPassword(admin.password), createdAt: now, updatedAt: now });
  }
  await writeFileAtomic(_paths.users, JSON.stringify(User_encryptJSON(empty, key), null, 2), "utf8", { mode: 0o600 });

  // Standard-Rollen (Objektformat)
  const roles = [
    { id: "Admin", label: "Administrator", capabilities: ["*"] },
    { id: "Disponent", label: "Disponent", capabilities: ["einsatz:read"] },
    { id: "Mitarbeiter1", label: "Mitarbeiter1", capabilities: ["einsatz:read"] },
    { id: "Mitarbeiter2", label: "Mitarbeiter2", capabilities: ["einsatz:read"] },
    { id: "Mitarbeiter3", label: "Mitarbeiter3", capabilities: ["einsatz:read"] },
    { id: "Mitarbeiter4", label: "Mitarbeiter4", capabilities: ["einsatz:read"] },
    { id: "Mitarbeiter5", label: "Mitarbeiter5", capabilities: ["einsatz:read"] },
    { id: "Mitarbeiter6", label: "Mitarbeiter6", capabilities: ["einsatz:read"] },
    { id: "Mitarbeiter7", label: "Mitarbeiter7", capabilities: ["einsatz:read"] },
    { id: "Mitarbeiter8", label: "Mitarbeiter8", capabilities: ["einsatz:read"] },
    { id: "Mitarbeiter9", label: "Mitarbeiter9", capabilities: ["einsatz:read"] }
  ];
  if(!keepRoles)await writeFileAtomic(_paths.roles, JSON.stringify({v:1, roles}, null, 2), "utf8", { mode: 0o600 });

  await _saveAuthIndex({ v:1, users:empty.users.map(({id, username, displayName, role, roles, pass}) => ({id, username, displayName, role, roles, pass})) });
  await writeFileAtomic(_paths.master, JSON.stringify({v:1, salt, params, verify}, null, 2), "utf8", { mode: 0o600 });
  _master = { key, saltB64:salt, params };
  return true;
  });
}

export async function User_unlockMaster(password){
  if (typeof password !== "string" || !password) throw Object.assign(new Error("MASTER_INVALID"), {code:"MASTER_INVALID"});
  try {
    return await withJsonFileLock(_paths.master, async () => {
      const meta = JSON.parse(await fs.readFile(_paths.master,"utf8"));
      if (typeof meta?.salt !== "string" || !meta.salt || typeof meta.verify !== "string" || !meta.verify)
        throw new Error("MASTER_METADATA_INVALID");
      const { key } = await User_deriveKey(password, meta.salt);
      if (User_hmacVerifyBlob(key) !== meta.verify) throw Object.assign(new Error("MASTER_INVALID"), {code:"MASTER_INVALID"});
      _master = { key, saltB64:meta.salt, params:meta.params };
      try {
        await _recoverTransaction();
        await _saveAuthIndex(_indexFor(await _loadVault()));
        return true;
      } catch(e) { _master = null; throw e; }
    });
  } catch(e) {
    if (e?.code === "MASTER_INVALID") throw e;
    throw Object.assign(new Error("MASTER_STORAGE_UNAVAILABLE", {cause:e}), {code:"MASTER_STORAGE_UNAVAILABLE",status:503});
  }
}
// Nur ausdrücklich freigegebene Wiederherstellung eines nachweislich leeren Alt-Vaults.
export async function User_recoverEmptyMaster(password, admin) {
  return withJsonFileLock(_paths.master, async () => {
    if (typeof password !== "string" || !password ||
        typeof admin?.username !== "string" || !admin.username.trim() ||
        typeof admin?.password !== "string" || !admin.password)
      throw Object.assign(new Error("MISSING"),{status:400});
    const meta=JSON.parse(await fs.readFile(_paths.master,"utf8"));
    const {key}=await User_deriveKey(password,meta.salt);
    if(User_hmacVerifyBlob(key)!==meta.verify) throw Object.assign(new Error("MASTER_INVALID"),{status:401,code:"MASTER_INVALID"});
    if(await _readJournal()) throw Object.assign(new Error("USER_TRANSACTION_PENDING"),{status:409});
    const v=User_decryptJSON(JSON.parse(await fs.readFile(_paths.users,"utf8")),key);
    if(!Array.isArray(v.users)||v.users.length!==0||!Number.isSafeInteger(v.nextId)||v.nextId<1)
      throw Object.assign(new Error("USER_RECOVERY_NOT_EMPTY"),{status:409});
    let index;
    try{index=JSON.parse(await fs.readFile(_paths.authIdx,"utf8"));}
    catch(e){if(e.code!=="ENOENT")throw e;}
    if(index && (!Array.isArray(index.users)||index.users.length))
      throw Object.assign(new Error("USER_RECOVERY_NOT_EMPTY"),{status:409});
    const now=new Date().toISOString();
    v.users.push({id:v.nextId++,username:admin.username.trim(),displayName:"Administrator",role:"Admin",roles:["Admin"],
      pass:await User_hashPassword(admin.password),createdAt:now,updatedAt:now});
    const previous=_master;
    const master={key,saltB64:meta.salt,params:meta.params};
    _master=master;
    try { await _saveUserState(v,master); }
    finally { if(_master===master)_master=previous; }
    return true;
  });
}
export function User_lockMaster(){ _master = null; readUserJson.clear(); }

// ---------- Rollen ----------
export async function User_getRoles(){
  try{
    const j = await readUserJson(_paths.roles);
    const arr = Array.isArray(j) ? j : (Array.isArray(j.roles) ? j.roles : []);
    return _normalizeRolesIn(arr);
  }catch{
    return _normalizeRolesIn(["Admin"]);
  }
}
export async function User_setRoles(roles){
  const norm = _normalizeRolesIn(roles);
  await writeFileAtomic(_paths.roles, JSON.stringify({ v:1, roles: norm }, null, 2), "utf8", { mode: 0o600 });
  return norm;
}

// ---------- Users (im Vault) ----------
export async function User_list(){
  const v = await _loadVault();
  return v.users.map(u=>({ id:u.id, username:u.username, displayName:u.displayName, role:u.role, roles:u.roles||[], createdAt:u.createdAt, updatedAt:u.updatedAt }));
}
export async function User_getByName(username){
  const v = await _loadVault();
  return v.users.find(u=>u.username.toLowerCase()===String(username).toLowerCase())||null;
}
export async function User_getById(id){
  const v = await _loadVault();
  return v.users.find(u=>u.id===Number(id))||null;
}
export async function User_create({username, password, displayName, role, roles}){
  return _writeUsers(async master => {
  const v = await _loadVault();
  if(v.users.some(u=>u.username.toLowerCase()===String(username).toLowerCase())) throw new Error("USERNAME_EXISTS");
  const pass = await User_hashPassword(password);
  const normalizedRoles = _normalizeRoleList(Array.isArray(roles) ? roles : undefined, role);
  if (!normalizedRoles.length) throw new Error("ROLE_REQUIRED");
  const user = { id:v.nextId++, username, displayName:displayName||username, role: normalizedRoles[0], roles: normalizedRoles, pass, createdAt:new Date().toISOString(), updatedAt:new Date().toISOString() };
  v.users.push(user);
  await _saveUserState(v, master);

  return { id:user.id, username:user.username, displayName:user.displayName, role:user.role, roles:user.roles||[] };
  });
}
export async function User_update(id, patch){
  return _writeUsers(async master => {
  const v = await _loadVault();
  const u = v.users.find(x=>x.id===Number(id));
  if(!u) throw new Error("NOT_FOUND");
  if(patch.username){
    if(v.users.some(x=>x.id!==u.id && x.username.toLowerCase()===String(patch.username).toLowerCase())) throw new Error("USERNAME_EXISTS");
    u.username = patch.username;
  }
  if(patch.displayName) u.displayName = patch.displayName;
  if(patch.roles!==undefined){
    const normalizedRoles = _normalizeRoleList(patch.roles, patch.role);
    if(!normalizedRoles.length) throw new Error("ROLE_REQUIRED");
    u.roles = normalizedRoles;
    u.role = normalizedRoles[0];
  }else if(patch.role){
    const normalizedRoles = _normalizeRoleList(patch.role);
    if(!normalizedRoles.length) throw new Error("ROLE_REQUIRED");
    u.roles = normalizedRoles;
    u.role = normalizedRoles[0];
  }
  if(patch.password){ u.pass = await User_hashPassword(patch.password); }
  u.updatedAt = new Date().toISOString();
  await _saveUserState(v, master);
  return { id:u.id, username:u.username, displayName:u.displayName, role:u.role, roles:u.roles||[] };
  });
}
export async function User_remove(id){
  return _writeUsers(async master => {
  const v = await _loadVault();
  const n = v.users.length;
  v.users = v.users.filter(x=>x.id!==Number(id));
  if(v.users.length===n) throw new Error("NOT_FOUND");
  await _saveUserState(v, master);
  return true;
  });
}
export async function User_authenticate(username, password){
  const u = await User_getByName(username);
  if(!u) return null;
  const ok = await User_verifyPassword(password, u.pass);
  return ok ? u : null;
}

// ---------- Login ohne Master (Auth-Index) ----------
export async function User_authenticateLoose(username, password){
  return _readUsers(async () => {
  if (!(await User_hasMaster())) return null;
  if(_master) return await User_authenticate(username, password);
  const idx = await _loadAuthIndex();
  const iu = idx.users.find(u=>u.username.toLowerCase()===String(username).toLowerCase());
  if(!iu) return null;
  const ok = await User_verifyPassword(password, iu.pass);
  return ok ? { id:iu.id, username:iu.username, displayName:iu.displayName, role:iu.role, roles:iu.roles||[] } : null;
  });
}
export async function User_getByIdLoose(id){
  return _readUsers(async () => {
  if (!(await User_hasMaster())) return null;
  if(_master) return await User_getById(id);
  const idx = await _loadAuthIndex();
  const iu = idx.users.find(u=>u.id===Number(id));
  return iu ? { id:iu.id, username:iu.username, displayName:iu.displayName, role:iu.role, roles:iu.roles||[] } : null;
  });
}

// ---------- Globale Fetcher-Creds (separate Datei, Master-pflichtig) ----------
export async function User_setGlobalFetcher({ username, password }){
  if(!_master) throw new Error("MASTER_LOCKED");
  if(!username || !password) throw new Error("MISSING");
  const obj = { v:1, updatedAt:new Date().toISOString(), creds:{ username, password } };
  const enc = User_encryptJSON(obj, _master.key);
  await writeFileAtomic(_paths.fetcher, JSON.stringify(enc, null, 2), "utf8", { mode: 0o600 });
  return { updatedAt: obj.updatedAt };
}
export async function User_getGlobalFetcher(){
  if(!_master) throw new Error("MASTER_LOCKED");
  try{
    const enc = await readUserJson(_paths.fetcher);
    return User_decryptJSON(enc, _master.key);
  }catch{ return null; }
}
export async function User_hasGlobalFetcher(){
  const it = await User_getGlobalFetcher().catch(()=>null);
  return !!(it?.creds?.username && it?.creds?.password);
}

// ---------- Meta ----------
export async function User_hasMaster(){
  if(!_paths) throw new Error("NOT_INIT");
  try{ await fs.access(_paths.master); return true; }
  catch(e){ if (e?.code === "ENOENT") return false; throw e; }
}
