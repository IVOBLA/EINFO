import express from "express";
import { createHash, timingSafeEqual } from "crypto";
import { protectAsyncHandlers } from "./utils/asyncRoute.mjs";
import {identityStore,User_getRoles,User_setRoles} from "./User_store.mjs";

function readCookie(req, name){
  const h = req.headers.cookie || "";
  const found = h.split(";").map(s=>s.trim()).find(p=>p.startsWith(name+"="));
  try { return found ? decodeURIComponent(found.split("=").slice(1).join("=")) : null; }
  catch { return null; }
}

const sessionDestroyListeners = new Set();

function notifySessionDestroyed(session) {
  if (!session) return;
  for (const listener of sessionDestroyListeners) {
    try {
      listener(session);
    } catch (err) {
      console.warn("[User_auth] session destroy listener error", err);
    }
  }
}

export function User_onSessionDestroyed(listener) {
  if (typeof listener !== "function") {
    return () => {};
  }
  sessionDestroyListeners.add(listener);
  return () => {
    sessionDestroyListeners.delete(listener);
  };
}

const SESSION_IDLE_TIMEOUT_MS = (() => {
  const minuteCandidates = [
    process.env.USER_SESSION_IDLE_TIMEOUT_MIN,
    process.env.USER_SESSION_IDLE_TIMEOUT_MINUTES,
    process.env.SESSION_IDLE_TIMEOUT_MIN,
    process.env.SESSION_IDLE_TIMEOUT_MINUTES,
  ];
  for (const value of minuteCandidates) {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed * 60_000;
    }
  }
  const rawMs = Number(process.env.USER_SESSION_IDLE_TIMEOUT_MS);
  if (Number.isFinite(rawMs) && rawMs > 0) {
    return rawMs;
  }
  return 15 * 60_000;
})();

const SESSION_SWEEP_INTERVAL_MS = (() => {
  const raw = Number(process.env.USER_SESSION_SWEEP_INTERVAL_MS);
  if (Number.isFinite(raw) && raw > 0) {
    return raw;
  }
  return Math.min(SESSION_IDLE_TIMEOUT_MS, 60_000);
})();

// Online-Role-Aktivitätsfenster = Session-Timeout
// Eine Rolle gilt als aktiv solange die Session gültig ist
const ONLINE_ROLE_ACTIVE_LIMIT_MS = SESSION_IDLE_TIMEOUT_MS;

const SESSION_IDLE_TIMEOUT_SECONDS = Math.max(1, Math.floor(SESSION_IDLE_TIMEOUT_MS / 1000));

function sessionExpiryInfo(session, now = Date.now()) {
  if (!session) {
    const refIso = new Date(now).toISOString();
    return {
      idleTimeoutMs: SESSION_IDLE_TIMEOUT_MS,
      idleTimeoutSeconds: SESSION_IDLE_TIMEOUT_SECONDS,
      lastSeenIso: refIso,
      expiresAtIso: new Date(now + SESSION_IDLE_TIMEOUT_MS).toISOString(),
    };
  }
  const ref = session.lastSeen ?? session.createdAt ?? now;
  return {
    idleTimeoutMs: SESSION_IDLE_TIMEOUT_MS,
    idleTimeoutSeconds: SESSION_IDLE_TIMEOUT_SECONDS,
    lastSeenIso: new Date(ref).toISOString(),
    expiresAtIso: new Date(session.expiresAt ?? ref + SESSION_IDLE_TIMEOUT_MS).toISOString(),
  };
}

const digest=token=>createHash("sha256").update(token).digest("hex");
function sessionRecord(row,user,token){
  return {userId:user.id,digest:digest(token),createdAt:new Date(row.created_at).getTime(),
    lastSeen:new Date(row.last_seen_at).getTime(),expiresAt:new Date(row.expires_at).getTime(),
    roles:extractRoleIds(user),primaryRole:extractRoleIds(user)[0]||null};
}
const cleanupInterval=setInterval(async()=>{
  try{
    for(const row of await identityStore.pruneExpiredSessions())
      notifySessionDestroyed({userId:Number(row.user_id),digest:row.token_digest});
  }catch{/* database maintenance or not yet provisioned */}
},SESSION_SWEEP_INTERVAL_MS);
cleanupInterval.unref?.();

function normalizeRoleId(raw) {
  if (!raw) return "";
  if (typeof raw === "string") return raw.trim().toUpperCase();
  if (typeof raw?.id === "string") return raw.id.trim().toUpperCase();
  if (typeof raw?.role === "string") return raw.role.trim().toUpperCase();
  return "";
}

function extractRoleIds(userLike) {
  const out = new Set();
  if (!userLike) return [];
  const collect = (value) => {
    const id = normalizeRoleId(value);
    if (id) out.add(id);
  };
  collect(userLike?.role);
  if (Array.isArray(userLike?.roles)) {
    for (const entry of userLike.roles) collect(entry);
  }
  return [...out];
}
function userHasRole(userLike, roleId) {
  const target = normalizeRoleId(roleId);
  if (!target) return false;
  if (normalizeRoleId(userLike?.role) === target) return true;
  if (Array.isArray(userLike?.roles)) {
    for (const entry of userLike.roles) {
      if (normalizeRoleId(entry) === target) return true;
    }
  }
  return false;
}

export async function User_readSession(token){
  const result=await identityStore.readSession(token);
  return result?{...result,session:sessionRecord(result.session,result.user,token)}:null;
}
// In-memory, read-only authorization for exact maintenance diagnostics.
// Never authorize application requests, extend sessions, or trust a restored DB.
export function createMaintenanceDiagnostics(identity=identityStore){
  let sessions=new Map();
  return {
    async capture(){
      sessions=new Map((await identity.diagnosticSessions()).map(row=>[row.token_digest,row]));
    },
    clear(){sessions.clear();},
    read(token){
      const row=sessions.get(digest(token));
      if(!row||new Date(row.expires_at).getTime()<=Date.now())return null;
      return {session:row,user:{id:Number(row.user_id),role:"Admin",roles:["Admin"]}};
    }
  };
}
export function User_authMiddleware(options = {}){
  const secureCookies=options.secureCookies??(String(process.env.KANBAN_COOKIE_SECURE||"")==="1");
  const identity=options.identity??identityStore;
  return async(req,res,next)=>{
    const sid=readCookie(req,"User_sid");
    req.session=null;req.sessionId=null;req.sessionInfo=null;req.user=null;
    if(!sid||!(/^[a-f0-9]{48}$/.test(sid)))return next();
    const maintenance=!!options.maintenance?.();
    if(maintenance && !options.diagnosticPath?.(req)) {
      if(!res)throw Error("MAINTENANCE");
      return res.status(503).json({error:"MAINTENANCE"});
    }
    try{
      const hit=maintenance ? options.diagnostics?.read(sid) : await identity.touchSession(sid,SESSION_IDLE_TIMEOUT_MS);
      if(!hit)return next();
      const session=sessionRecord(hit.session,hit.user,sid);
      req.user=hit.user;req.session=session;req.sessionId=sid;req.sessionInfo=sessionExpiryInfo(session);
      if(!maintenance&&res&&typeof res.setHeader==="function"&&!res.headersSent)
        setSessionCookie(res,sid,{secure:secureCookies,maxAgeSeconds:SESSION_IDLE_TIMEOUT_SECONDS});
      return next();
    }catch(err){
      if(!res)throw err;
      return res.status(503).json({error:"AUTH_STORE_UNAVAILABLE"});
    }
  };
}
function setSessionCookie(res, sid, { secure=false, maxAgeSeconds=null } = {}){
  const flags = [
    `HttpOnly`,
    `Path=/`,
    `SameSite=Lax`,
    secure ? `Secure` : null,
    Number.isFinite(maxAgeSeconds) ? `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}` : null,
  ].filter(Boolean).join("; ");
  res.setHeader("Set-Cookie", `User_sid=${encodeURIComponent(sid)}; ${flags}`);
}


export function User_requireAuth(req,res,next){
  if(!req.user) return res.status(401).json({error:"UNAUTHORIZED"}); next();
}
export function User_requireAdmin(req,res,next){
  if(!req.user) return res.status(401).json({error:"UNAUTHORIZED"});
  if(!userHasRole(req.user, "Admin")) return res.status(403).json({error:"FORBIDDEN"}); next();
}

export function User_createRouter({secureCookies=false,identity=identityStore}={}){
  const requireUnlocked=(_req,res,next)=>identity.isUnlocked()?next():res.status(423).json({error:"MASTER_LOCKED"});
  const r = protectAsyncHandlers(express.Router());
  r.use(express.json({ limit:"1mb" }));

  // --- Master-Zustand (für UI) ---
  r.get("/master/state", async (_req,res)=>{
    try{ res.json({ hasMaster: await identity.hasMaster() }); }
    catch{ res.status(503).json({error:"MASTER_STORAGE_UNAVAILABLE"}); }
  });

  // --- Master initial/entsperren ---
  r.post("/master/setup", async (req,res)=>{
    try{
      const { password, adminUser="admin", adminPass } = req.body||{};
      if(!password || !adminPass) return res.status(400).json({error:"MISSING"});
      await identity.setupMaster(password, { username: adminUser, password: adminPass });
      res.json({ ok:true });
    }catch(e){
      if(e.message==="MASTER_EXISTS" || e.message==="USER_TRANSACTION_WITHOUT_MASTER" || e.status===409)
        return res.status(409).json({error:e.message});
      if(e.message==="MISSING")return res.status(400).json({error:"MISSING"});
      console.error("[User_auth] Master-Setup:",e.code||e.name);
      res.status(503).json({error:"MASTER_STORAGE_UNAVAILABLE"});
    }
  });
  r.post("/master/recover-empty", async (req,res)=>{
    if(process.env.EINFO_ALLOW_EMPTY_MASTER_RECOVERY!=="1") return res.status(403).json({error:"RECOVERY_DISABLED"});
    if(req.body?.confirm!==true) return res.status(400).json({error:"CONFIRM_REQUIRED"});
    try {
      await identity.recoverEmpty(req.body.password,{username:req.body.adminUser,password:req.body.adminPass});
      await identity.revokeAll();
      res.json({ok:true});
    } catch(e){
      const status=[400,401,409].includes(e.status)?e.status:503;
      res.status(status).json({error:status===503?"MASTER_STORAGE_UNAVAILABLE":e.message});
    }
  });
  r.post("/master/unlock", async (req,res)=>{
    try{ await identity.unlock(req.body?.password); res.json({ok:true}); }
    catch(e){
      if(e?.code === "MASTER_INVALID") return res.status(401).json({error:"MASTER_INVALID"});
      console.error("[User_auth] Master-Datenspeicher:", e?.cause?.code || e?.cause?.name || e?.code);
      res.status(503).json({error:"MASTER_STORAGE_UNAVAILABLE"});
    }
  });
  r.post("/master/lock", User_requireAdmin, (_req,res)=>{ identity.lock(); res.json({ok:true}); });

  // --- Auth (ohne Master möglich) ---
  r.post("/login", async (req,res)=>{
    const { username, password } = req.body||{};
    let u;
    try { u = await identity.authenticate(username, password); }
    catch (e) { console.error("[User_auth] Login-Datenspeicher:", e.code || e.name); return res.status(503).json({error:"AUTH_STORE_UNAVAILABLE"}); }
    if(!u) return res.status(401).json({error:"INVALID_CREDENTIALS"});
    let issued;
    try{issued=await identity.createSession(u,SESSION_IDLE_TIMEOUT_MS);}
    catch(e){return res.status(e.status===401?401:503).json({error:e.status===401?"INVALID_CREDENTIALS":"AUTH_STORE_UNAVAILABLE"});}
    const sid=issued.token,session=sessionRecord(issued.session,u,sid),now=Date.now();
    setSessionCookie(res,sid,{secure:secureCookies,maxAgeSeconds:SESSION_IDLE_TIMEOUT_SECONDS});
    res.json({
      id: u.id,
      username: u.username,
      role: u.role,
      roles: u.roles || [],
      displayName: u.displayName,
      session: sessionExpiryInfo(session, now),
    });
  });
  r.get("/me", (req,res)=>{
    if(!req.user) return res.status(401).json({error:"UNAUTHORIZED"});
    const { id, username, role, roles, displayName } = req.user;
    const session = req.session;
    res.json({
      id,
      username,
      role,
      roles: Array.isArray(roles) ? roles : [],
      displayName,
      session: sessionExpiryInfo(session),
    });
  });
  r.post("/logout",async(req,res)=>{
    const sid=readCookie(req,"User_sid");
    if(sid){
      try{
        const hit=await identity.readSession(sid);
        await identity.revokeSession(sid);
        if(hit)notifySessionDestroyed({userId:hit.user.id,digest:digest(sid)});
      }catch{return res.status(503).json({error:"AUTH_STORE_UNAVAILABLE"});}
    }
    setSessionCookie(res,"",{secure:secureCookies,maxAgeSeconds:0});
    res.json({ok:true});
  });

  // Middleware: Allow chatbot-worker or authenticated users
  const allowChatbotWorkerOrAuth = (req, res, next) => {
    // Allow if request is from chatbot-worker (internal service)
    const expected = process.env.EINFO_INTERNAL_SERVICE_TOKEN;
    const provided = req.get('x-einfo-service-token');
    if (expected && provided && Buffer.byteLength(provided) === Buffer.byteLength(expected) &&
        timingSafeEqual(Buffer.from(provided), Buffer.from(expected))) {
      return next();
    }
    // Otherwise require authentication
    return User_requireAuth(req, res, next);
  };

  r.get("/online-roles", allowChatbotWorkerOrAuth, async (_req, res) => {
    res.set("Cache-Control", "no-store");
    res.json({ roles: (await identity.onlineRoles(ONLINE_ROLE_ACTIVE_LIMIT_MS)).map(normalizeRoleId) });
  });

  // --- Rollen & Benutzer (Admin + Master erforderlich) ---
  r.get("/roles", requireUnlocked, User_requireAdmin, async (_req,res)=> {try{res.json({roles:await User_getRoles()});}catch(e){res.status(e.status||503).json({error:e.message});}});
  r.put("/roles", requireUnlocked, User_requireAdmin, async (req,res)=>{
    try{ res.json({ roles: await User_setRoles(req.body?.roles,req.user?.id) }); }
    catch(e){ res.status(e.status||503).json({error:e.message}); }
  });

  r.get("/users", requireUnlocked, User_requireAdmin, async (_req,res)=> res.json({ users: await identity.list() }));
  r.post("/users", requireUnlocked, User_requireAdmin, async (req,res)=>{
    try{
      const { username, password, displayName, role, roles } = req.body||{};
      if(!username || !password) return res.status(400).json({error:"MISSING"});
      if(!role && (!Array.isArray(roles) || roles.length===0)) return res.status(400).json({error:"ROLE_REQUIRED"});
      const user = await identity.create({username,password,displayName,role,roles},req.user.id);
      res.json({ user });
    }catch(e){ res.status(e.status||503).json({error:e.message}); }
  });
  r.patch("/users/:id", requireUnlocked, User_requireAdmin, async (req,res)=>{
    try{ const user = await identity.update(req.params.id,req.body||{},req.user.id); notifySessionDestroyed({userId:user.id}); res.json({ user }); }
    catch(e){ res.status(e.status||503).json({error:e.message}); }
  });
  r.delete("/users/:id", requireUnlocked, User_requireAdmin, async (req,res)=>{
    try{ await identity.remove(req.params.id,req.user.id); notifySessionDestroyed({userId:Number(req.params.id)}); res.json({ ok:true }); }
    catch(e){ res.status(e.status||503).json({error:e.message}); }
  });

  // --- Globale Fetcher-Creds (Admin + Master erforderlich) ---
  r.get("/fetcher", requireUnlocked, User_requireAdmin, async (_req,res)=>{
    const it = await identity.getFetcher();
    res.json({
      has: !!(it?.creds?.username && it?.creds?.password),
      updatedAt: it?.updatedAt || null
    });
  });
  r.put("/fetcher", requireUnlocked, User_requireAdmin, async (req,res)=>{
    try{
      const { username, password } = req.body||{};
      const out = await identity.setFetcher({username,password},req.user.id);
      res.json({ ok:true, updatedAt: out.updatedAt });
    }catch(e){ res.status(e.status||503).json({ error:e.status?e.message:"AUTH_STORE_UNAVAILABLE" }); }
  });

  return r;
}

export async function User_onlineRoleIds(options={}){
  const within=Number.isFinite(options.activeWithinMs)&&options.activeWithinMs>0?options.activeWithinMs:ONLINE_ROLE_ACTIVE_LIMIT_MS;
  return (await identityStore.onlineRoles(within)).map(normalizeRoleId);
}
export async function User_isAnyRoleOnline(roleIds=[],options={}){
  if(!Array.isArray(roleIds)||!roleIds.length)return false;
  const target=new Set(roleIds.map(normalizeRoleId));
  // Database errors must propagate, never grant an S3 fallback because the leader is unreadable.
  return (await User_onlineRoleIds(options)).some(id=>target.has(normalizeRoleId(id)));
}

export const USER_ONLINE_ROLE_ACTIVE_LIMIT_MS = ONLINE_ROLE_ACTIVE_LIMIT_MS;
export const User_hasRole = userHasRole;

/** Nach Rücksicherung des Benutzerbestands: keine Sitzung des alten Stands weiterverwenden. */
export async function User_invalidateAllSessions(){
  for(const row of await identityStore.revokeAll())
    notifySessionDestroyed({userId:Number(row.user_id),digest:row.token_digest});
}
