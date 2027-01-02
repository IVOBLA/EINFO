// Config identity boundary for the complete auth/session cutover.
// No user file import or runtime file fallback. Only verified Config clients
// are supplied by the caller; credentials never enter technical audit metadata.
import {randomUUID,randomBytes,createHash,timingSafeEqual} from "node:crypto";
import {User_deriveKey,User_hmacVerifyBlob,User_hashPassword,User_verifyPassword,User_encryptJSON,User_decryptJSON} from "../User_crypto.mjs";
const failure=(message,status=400)=>Object.assign(Error(message),{status,code:message});
const text=(v,max=200)=>typeof v==="string"&&v.trim()&&v.length<=max&&!v.includes("\0");
const digest=token=>createHash("sha256").update(token).digest("hex");
const safeToken=token=>typeof token==="string"&&/^[a-f0-9]{48}$/.test(token);
const validId=id=>Number.isSafeInteger(Number(id))&&Number(id)>0;
const actorId=value=>{if(validId(value))return String(value);throw failure("ACTOR_REQUIRED",401);};
function password(value){if(typeof value!=="string"||!value||Buffer.byteLength(value)>4096)throw failure("MISSING");return value;}
function name(value,label="MISSING"){if(!text(value))throw failure(label);return value.trim();}
function publicUser(row){
  if(!row)return null;
  const id=Number(row.id);
  if(!validId(id))throw failure("IDENTITY_INVALID",503);
  return {id,username:row.username,displayName:row.display_name,roles:row.roles,role:row.roles[0]||"",
    revision:Number(row.revision),createdAt:new Date(row.created_at).toISOString(),updatedAt:new Date(row.changed_at).toISOString()};
}
const userColumns=`u.id,u.username,u.display_name,u.revision,u.created_at,u.changed_at,ARRAY(SELECT role_id FROM public.user_roles WHERE user_id=u.id ORDER BY sort_order,role_id) AS roles`;
async function fetchUser(c,sql,args,{password=false}={}){
  return (await c.query(`SELECT ${userColumns}${password?",u.password_hash":""} FROM public.users u WHERE u.enabled AND ${sql}`,args)).rows[0]??null;
}
async function rolesFor(c,input){
  const values=Array.isArray(input)?input:[input];
  if(values.length===0||values.length>32||values.some(v=>!text(v)))throw failure("ROLE_REQUIRED");
  const wanted=values.map(value=>value.trim());
  const found=(await c.query(`SELECT input.position,r.id FROM unnest($1::text[]) WITH ORDINALITY AS input(name,position)
    JOIN public.roles r ON lower(r.id)=lower(input.name) ORDER BY input.position`,[wanted])).rows;
  if(found.length!==wanted.length||found.some((row,i)=>Number(row.position)!==i+1))throw failure("ROLE_UNKNOWN");
  const roles=[...new Set(found.map(row=>row.id))];
  return roles;
}
async function setRoles(c,id,roles){
  await c.query("DELETE FROM public.user_roles WHERE user_id=$1",[id]);
  await c.query(`INSERT INTO public.user_roles(user_id,role_id,sort_order) SELECT $1,role_id,(position-1)::integer
    FROM unnest($2::text[]) WITH ORDINALITY AS x(role_id,position)`,[id,roles]);
}
async function audit(c,actor,action,id){
  await c.query(`INSERT INTO public.system_audit(actor_id,action,target_role,result,correlation_id,metadata)
    VALUES($1,$2,'config','completed',$3,$4::jsonb)`,[actor,action,randomUUID(),JSON.stringify({userId:id})]);
}
async function masterRow(c){return (await c.query("SELECT salt,params,verifier FROM public.user_master WHERE singleton")).rows[0]??null;}
async function hashMatches(value,record){
  if(typeof value!=="string"||!value||Buffer.byteLength(value)>4096)return false;
  if(!record||record.algo!=="scrypt"||typeof record.salt!=="string"||typeof record.hash!=="string")throw failure("AUTH_STORE_UNAVAILABLE",503);
  return User_verifyPassword(value,record);
}
function compareVerifier(a,b){
  const x=Buffer.from(a,"utf8"),y=Buffer.from(b,"utf8");
  return x.length===y.length&&timingSafeEqual(x,y);
}
async function insertUser(c,{username,displayName,roles,pass}){
  const row=(await c.query("INSERT INTO public.users(username,display_name,password_hash) VALUES($1,$2,$3::jsonb) RETURNING id",[username,displayName,JSON.stringify(pass)])).rows[0];
  await setRoles(c,row.id,roles);
  return publicUser(await fetchUser(c,"u.id=$1",[row.id]));
}
const mapConflict=error=>{if(error.code==="23505")throw failure("USERNAME_EXISTS",409);throw error;};
export function createConfigIdentityStore({read,transaction}){
  if(typeof read!=="function"||typeof transaction!=="function")throw TypeError("Config identity database access required");
  let master=null;
  const lock=()=>{master=null;};
  const isUnlocked=()=>!!master;
  const hasMaster=()=>read(async c=>!!await masterRow(c));
  const mustMaster=()=>{if(!master)throw failure("MASTER_LOCKED",423);return master;};
  const assertUnlocked=held=>{if(master!==held)throw failure("MASTER_LOCKED",423);};
  async function setupMaster(passphrase,admin){
    password(passphrase);
    if(!admin)throw failure("MISSING");
    const username=name(admin.username),pass=await User_hashPassword(password(admin.password));
    const derived=await User_deriveKey(passphrase);
    const verifier=User_hmacVerifyBlob(derived.key);
    const user=await transaction(async c=>{
      await c.query("SELECT pg_advisory_xact_lock(71363,1001)");
      if(await masterRow(c))throw failure("MASTER_EXISTS",409);
      if((await c.query("SELECT 1 FROM public.users LIMIT 1")).rowCount)throw failure("MASTER_SETUP_EXISTING_DATA",409);
      const roles=await rolesFor(c,["Admin"]);
      await c.query("INSERT INTO public.user_master(singleton,salt,params,verifier) VALUES(true,$1,$2::jsonb,$3)",[derived.salt,JSON.stringify(derived.params),verifier]);
      const result=await insertUser(c,{username,displayName:"Administrator",roles,pass});
      await audit(c,String(result.id),"identity.setup",result.id);
      return result;
    });
    master={key:derived.key,verifier};
    return user;
  }
  async function unlock(passphrase){
    password(passphrase);
    const row=await read(masterRow);
    if(!row)throw failure("MASTER_STORAGE_UNAVAILABLE",503);
    const {key}=await User_deriveKey(passphrase,row.salt);
    if(!compareVerifier(User_hmacVerifyBlob(key),row.verifier))throw failure("MASTER_INVALID",401);
    master={key,verifier:row.verifier};
    return true;
  }
  async function recoverEmpty(passphrase,admin){
    password(passphrase);
    const username=name(admin?.username),pass=await User_hashPassword(password(admin?.password));
    return transaction(async c=>{
      await c.query("SELECT pg_advisory_xact_lock(71363,1001)");
      const row=await masterRow(c);
      if(!row)throw failure("MASTER_STORAGE_UNAVAILABLE",503);
      const {key}=await User_deriveKey(passphrase,row.salt);
      if(!compareVerifier(User_hmacVerifyBlob(key),row.verifier))throw failure("MASTER_INVALID",401);
      if((await c.query("SELECT 1 FROM public.users LIMIT 1")).rowCount)throw failure("USER_RECOVERY_NOT_EMPTY",409);
      const user=await insertUser(c,{username,displayName:"Administrator",roles:await rolesFor(c,["Admin"]),pass});
      await audit(c,String(user.id),"identity.recover-empty",user.id);
      return user;
    });
  }
  async function list(){
    mustMaster();
    return read(async c=>(await c.query(`SELECT ${userColumns} FROM public.users u WHERE u.enabled ORDER BY u.id`)).rows.map(publicUser));
  }
  async function getByName(username){
    if(!text(username))return null;
    return read(async c=>publicUser(await fetchUser(c,"lower(u.username)=lower($1)",[username.trim()])));
  }
  async function getById(id){
    if(!validId(id))return null;
    return read(async c=>publicUser(await fetchUser(c,"u.id=$1",[id])));
  }
  async function authenticate(username,value){
    if(!text(username))return null;
    return read(async c=>{
      const row=await fetchUser(c,"lower(u.username)=lower($1)",[username.trim()],{password:true});
      if(!row||!await hashMatches(value,row.password_hash))return null;
      return publicUser(row);
    });
  }
  async function create(input,actor){
    const held=mustMaster(),actorKey=actorId(actor),username=name(input?.username),displayName=name(input?.displayName||username),pass=await User_hashPassword(password(input?.password));
    try{return await transaction(async c=>{
      assertUnlocked(held);
      const roles=await rolesFor(c,input.roles??input.role);
      const result=await insertUser(c,{username,displayName,roles,pass});
      await audit(c,actorKey,"identity.create",result.id);assertUnlocked(held);
      return result;
    });}catch(e){mapConflict(e);}
  }
  async function update(id,patch,actor){
    const held=mustMaster();
    if(!validId(id)||!patch||typeof patch!=="object"||Array.isArray(patch))throw failure("MISSING");
    const pass=patch.password?await User_hashPassword(password(patch.password)):null;
    try{return await transaction(async c=>{
      const row=(await c.query("SELECT username,display_name,password_hash FROM public.users WHERE id=$1 AND enabled FOR UPDATE",[id])).rows[0];
      if(!row)throw failure("NOT_FOUND",404);
      assertUnlocked(held);
      const username=patch.username?name(patch.username):row.username,displayName=patch.displayName?name(patch.displayName):row.display_name;
      await c.query("UPDATE public.users SET username=$2,display_name=$3,password_hash=$4::jsonb,revision=revision+1,changed_at=clock_timestamp() WHERE id=$1",
        [id,username,displayName,JSON.stringify(pass??row.password_hash)]);
      if(patch.roles!==undefined||patch.role!==undefined)await setRoles(c,id,await rolesFor(c,patch.roles??patch.role));
      await c.query("UPDATE public.user_sessions SET revoked_at=clock_timestamp() WHERE user_id=$1 AND revoked_at IS NULL",[id]);
      await audit(c,actorId(actor),"identity.update",Number(id));assertUnlocked(held);
      return publicUser(await fetchUser(c,"u.id=$1",[id]));
    });}catch(e){mapConflict(e);}
  }
  async function remove(id,actor){
    const held=mustMaster();
    if(!validId(id))throw failure("MISSING");
    return transaction(async c=>{
      assertUnlocked(held);
      const row=await c.query("UPDATE public.users SET enabled=false,revision=revision+1,changed_at=clock_timestamp() WHERE id=$1 AND enabled RETURNING id",[id]);
      if(!row.rowCount)throw failure("NOT_FOUND",404);
      await c.query("DELETE FROM public.user_roles WHERE user_id=$1",[id]);
      await c.query("UPDATE public.user_sessions SET revoked_at=clock_timestamp() WHERE user_id=$1 AND revoked_at IS NULL",[id]);
      await audit(c,actorId(actor),"identity.disable",Number(id));assertUnlocked(held);
      return true;
    });
  }
  async function setFetcher({username,password:secret},actor){
    const held=mustMaster(),data={v:1,updatedAt:new Date().toISOString(),creds:{username:name(username),password:password(secret)}};
    const cipher=Buffer.from(JSON.stringify(User_encryptJSON(data,held.key)),"utf8");
    return transaction(async c=>{
      assertUnlocked(held);
      await c.query(`INSERT INTO public.encrypted_module_secrets(module,name,key_version,ciphertext) VALUES('identity','fetcher',1,$1)
        ON CONFLICT(module,name) DO UPDATE SET ciphertext=EXCLUDED.ciphertext,changed_at=clock_timestamp()`,[cipher]);
      await audit(c,actorId(actor),"identity.fetcher.update",null);assertUnlocked(held);
      return {updatedAt:data.updatedAt};
    });
  }
  async function getFetcher(){
    const held=mustMaster();
    return read(async c=>{
      const row=(await c.query("SELECT key_version,ciphertext FROM public.encrypted_module_secrets WHERE module='identity' AND name='fetcher'")).rows[0];
      if(!row)return null;
      if(row.key_version!==1)throw failure("SECRET_UNAVAILABLE",503);
      try{return User_decryptJSON(JSON.parse(row.ciphertext.toString("utf8")),held.key);}
      catch{throw failure("SECRET_UNAVAILABLE",503);}
    });
  }
  async function policy(c,lock=""){
    const row=(await c.query("SELECT idle_minutes,sweep_seconds,revision FROM public.session_policy WHERE singleton"+lock)).rows[0];
    if(!row)throw failure("SESSION_POLICY_UNAVAILABLE",503);
    return {idleMinutes:row.idle_minutes,sweepSeconds:row.sweep_seconds,revision:Number(row.revision)};
  }
  const getSessionPolicy=()=>read(c=>policy(c));
  async function saveSessionPolicy(input,actor){
    const by=actorId(actor);
    if(!Number.isInteger(input?.idleMinutes)||input.idleMinutes<1||input.idleMinutes>10080||
      !Number.isInteger(input.sweepSeconds)||input.sweepSeconds<5||input.sweepSeconds>300||
      !Number.isSafeInteger(input.revision)||input.revision<0)throw failure("Ungültige Sitzungseinstellungen",400);
    return transaction(async c=>{
      const previous=await policy(c," FOR UPDATE");
      if(previous.revision!==input.revision)throw failure("Sitzungseinstellungen wurden geändert. Bitte neu laden.",409);
      await c.query("UPDATE public.session_policy SET idle_minutes=$1,sweep_seconds=$2,revision=revision+1 WHERE singleton",[input.idleMinutes,input.sweepSeconds]);
      // Shortening takes effect immediately; neither increasing the timeout
      // nor replaying a previous policy can revive expired/revoked sessions.
      const expired=input.idleMinutes<previous.idleMinutes?(await c.query(`UPDATE public.user_sessions
        SET expires_at=LEAST(expires_at,last_seen_at+$1*interval '1 minute')
        WHERE revoked_at IS NULL AND expires_at>clock_timestamp()
        RETURNING token_digest,user_id,expires_at`,[input.idleMinutes])).rows.filter(row=>new Date(row.expires_at).getTime()<=Date.now()):[];
      await c.query(`INSERT INTO public.system_audit(actor_id,action,target_role,result,correlation_id,metadata)
        VALUES($1,'sessionPolicy.update','config','completed',$2,$3::jsonb)`,[by,randomUUID(),JSON.stringify({idleMinutes:input.idleMinutes,sweepSeconds:input.sweepSeconds,revision:previous.revision+1})]);
      return {policy:await policy(c),expired};
    });
  }
  function ttl(value){if(!Number.isSafeInteger(value)||value<1000||value>86400000*7)throw failure("SESSION_TTL_INVALID");return value;}
  async function createSession(user,ttlMs){
    if(!validId(user?.id)||!Number.isSafeInteger(user.revision))throw failure("AUTH_INVALID",401);
    const token=randomBytes(24).toString("hex");
    const session=await transaction(async c=>{
      const timeout=ttl(ttlMs??(await policy(c," FOR SHARE")).idleMinutes*60000);
      // Prüfen und Zählen in einer Anweisung: Ein vorheriges FOR SHARE könnte bei zwei gleichzeitigen Anmeldungen blockieren.
      const result=await c.query("UPDATE public.users SET login_count=login_count+1 WHERE id=$1 AND enabled AND revision=$2",[user.id,user.revision]);
      if(!result.rowCount)throw failure("AUTH_INVALID",401);
      return (await c.query(`INSERT INTO public.user_sessions(token_digest,user_id,auth_revision,expires_at)
        VALUES($1,$2,$3,clock_timestamp()+$4*interval '1 millisecond') RETURNING created_at,last_seen_at,expires_at`,
        [digest(token),user.id,user.revision,timeout])).rows[0];
    });
    return {token,session,user};
  }
  async function loginCounts(){
    return read(async c=>(await c.query(`SELECT ${userColumns},u.login_count FROM public.users u WHERE u.enabled AND u.login_count>0`)).rows
      .map(row=>({username:row.username,displayName:row.display_name,roles:row.roles,count:Number(row.login_count)})));
  }
  async function resetLoginCounts(actor){
    return transaction(async c=>{
      await c.query("UPDATE public.users SET login_count=0 WHERE login_count>0");
      await audit(c,actorId(actor),"identity.login-count.reset",null);
    });
  }
  async function touchSession(token,ttlMs){
    if(!safeToken(token))return null;
    return transaction(async c=>{
      const timeout=ttl(ttlMs??(await policy(c," FOR SHARE")).idleMinutes*60000);
      const value=(await c.query("SELECT user_id FROM public.user_sessions WHERE token_digest=$1",[digest(token)])).rows[0];
      if(!value)return null;
      // Match user-update lock order: user before session.
      const user=await fetchUser(c,"u.id=$1 FOR SHARE OF u",[value.user_id]);
      if(!user)return null;
      const session=(await c.query(`UPDATE public.user_sessions SET last_seen_at=clock_timestamp(),
        expires_at=clock_timestamp()+$3*interval '1 millisecond'
        WHERE token_digest=$1 AND auth_revision=$2 AND revoked_at IS NULL AND expires_at>clock_timestamp()
        RETURNING user_id,created_at,last_seen_at,expires_at`,[digest(token),user.revision,timeout])).rows[0];
      return session?{session,user:publicUser(user)}:null;
    });
  }
  async function readSession(token){
    if(!safeToken(token))return null;
    return read(async c=>{
      const row=(await c.query(`SELECT ${userColumns},s.user_id,s.auth_revision,
        s.created_at AS session_created_at,s.last_seen_at,s.expires_at
        FROM public.user_sessions s JOIN public.users u ON u.id=s.user_id AND u.enabled AND u.revision=s.auth_revision
        WHERE s.token_digest=$1 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()`,[digest(token)])).rows[0];
      if(!row)return null;
      return {session:{user_id:row.user_id,auth_revision:row.auth_revision,created_at:row.session_created_at,last_seen_at:row.last_seen_at,expires_at:row.expires_at},user:publicUser(row)};
    });
  }
  // Capture only currently valid Admin sessions after the application has
  // drained writers, before the Config pool is suspended. No raw tokens.
  async function diagnosticSessions(){
    return read(async c=>(await c.query(`SELECT s.token_digest,s.user_id,s.created_at,s.last_seen_at,s.expires_at
      FROM public.user_sessions s JOIN public.users u ON u.id=s.user_id AND u.enabled AND u.revision=s.auth_revision
      WHERE s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
      AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id=u.id AND lower(r.role_id)='admin')`)).rows);
  }
  async function pruneExpiredSessions(){
    return transaction(async c=>{
      const expired=(await c.query(`UPDATE public.user_sessions SET revoked_at=clock_timestamp()
        WHERE revoked_at IS NULL AND expires_at<=clock_timestamp()
        RETURNING token_digest,user_id`)).rows;
      // Old tokens are no longer useful; user IDs and security events remain.
      await c.query("DELETE FROM public.user_sessions WHERE revoked_at<clock_timestamp()-interval '1 day'");
      return expired;
    });
  }
  async function revokeSession(token){
    if(!safeToken(token))return false;
    return transaction(async c=>!!(await c.query("UPDATE public.user_sessions SET revoked_at=clock_timestamp() WHERE token_digest=$1 AND revoked_at IS NULL",[digest(token)])).rowCount);
  }
  // Reine Anzeige-Rollen (Lagekarte am Beamer) zählen nur, wenn withDisplays gesetzt ist.
  async function onlineRoles(activeWithinMs,{withDisplays=true}={}){
    return read(async c=>{
      const within=ttl(activeWithinMs??(await policy(c)).idleMinutes*60000);
      return (await c.query(`SELECT DISTINCT r.role_id FROM public.user_sessions s
      JOIN public.users u ON u.id=s.user_id AND u.enabled AND u.revision=s.auth_revision
      JOIN public.user_roles r ON r.user_id=u.id
      WHERE s.revoked_at IS NULL AND s.expires_at>clock_timestamp() AND s.last_seen_at>clock_timestamp()-$1*interval '1 millisecond'
        AND ($2::boolean OR NOT EXISTS(SELECT 1 FROM public.roles d WHERE d.id=r.role_id AND d.passive_display))
      ORDER BY r.role_id`,[within,withDisplays])).rows.map(r=>r.role_id);
    });
  }
  async function revokeAll(){
    return transaction(async c=>(await c.query("UPDATE public.user_sessions SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL RETURNING token_digest,user_id")).rows);
  }
  return Object.freeze({hasMaster,isUnlocked,lock,setupMaster,unlock,recoverEmpty,list,getByName,getById,authenticate,create,update,remove,setFetcher,getFetcher,createSession,loginCounts,resetLoginCounts,touchSession,readSession,getSessionPolicy,saveSessionPolicy,diagnosticSessions,pruneExpiredSessions,revokeSession,onlineRoles,revokeAll});
}
