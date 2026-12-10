import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { User_createRouter,User_authMiddleware } from "../User_auth.mjs";
import { hasBoardEditPermission } from "../utils/boardPermissions.mjs";

test("Board-Rechte: V2, alte Capabilities, mehrere Rollen und defekte Konfiguration", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "einfo-policy-"));
  const file = path.join(dir, "roles.json");
  try {
    await fs.writeFile(file, JSON.stringify({ roles: [
      { id: "S2", apps: { einsatzboard: "edit" } },
      { id: "S1", apps: { einsatzboard: "view" } },
      { id: "LtStb", capabilities: ["einsatzboard:edit"] },
    ] }));
    assert.equal(await hasBoardEditPermission({ role: "S1" }, ()=>fs.readFile(file,"utf8").then(JSON.parse)), false);
    assert.equal(await hasBoardEditPermission({ role: "S1", roles: ["s2"] }, ()=>fs.readFile(file,"utf8").then(JSON.parse)), true);
    assert.equal(await hasBoardEditPermission({ role: { id: "LTSTB" } }, ()=>fs.readFile(file,"utf8").then(JSON.parse)), true);
    assert.equal(await hasBoardEditPermission({ role: "unknown" }, ()=>fs.readFile(file,"utf8").then(JSON.parse)), false);
    await fs.writeFile(file, "{");
    await assert.rejects(hasBoardEditPermission({ role: "S2" }, ()=>fs.readFile(file,"utf8").then(JSON.parse)));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});


test("Master-Unlock: HTTP 401 nur bei falschem Passwort, Datenbankfehler HTTP 503",async()=>{
  const identity={unlock:async password=>{
    if(password==="wrong")throw Object.assign(Error("MASTER_INVALID"),{code:"MASTER_INVALID",status:401});
    if(password==="offline")throw Error("DB offline");
    return true;
  }};
  const app=express();app.use("/api/user",User_createRouter({identity}));
  const server=await new Promise(resolve=>{const srv=app.listen(0,"127.0.0.1",()=>resolve(srv));});
  try{
    const unlock=password=>fetch("http://127.0.0.1:"+server.address().port+"/api/user/master/unlock",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password})});
    assert.equal((await unlock("wrong")).status,401);
    const unavailable=await unlock("offline");
    assert.equal(unavailable.status,503);
    assert.deepEqual(await unavailable.json(),{error:"MASTER_STORAGE_UNAVAILABLE"});
    assert.equal((await unlock("correct")).status,200);
  }finally{await new Promise(resolve=>server.close(resolve));}
});
test("Session middleware reads Config, never grants expired or unavailable sessions",async()=>{
  const token="a".repeat(48),now=new Date(),user={id:1,roles:["S2"],role:"S2"};
  let mode="valid";
  const identity={touchSession:async value=>{
    assert.equal(value,token);
    if(mode==="offline")throw Error("DB offline");
    if(mode==="expired")return null;
    return {user,session:{created_at:now,last_seen_at:now,expires_at:new Date(+now+60000)}};
  }};
  const middleware=User_authMiddleware({identity});
  const invoke=async()=>{
    const req={headers:{cookie:"User_sid="+token}};
    const res={statusCode:null,setHeader(){},status(n){this.statusCode=n;return this;},json(body){this.body=body;}};
    let next=false;
    await middleware(req,res,()=>{next=true;});
    return {req,res,next};
  };
  const valid=await invoke();assert.equal(valid.req.user.id,1);assert.equal(valid.next,true);
  assert.notEqual(valid.req.session.digest,token);
  mode="expired";const expired=await invoke();assert.equal(expired.req.user,null);assert.equal(expired.next,true);
  mode="offline";const offline=await invoke();assert.equal(offline.req.user,null);assert.equal(offline.res.statusCode,503);assert.equal(offline.next,false);
});

test("maintenance diagnostics retain only pre-freeze Admin authorization without renewing a session",async()=>{
  const {createMaintenanceDiagnostics,User_requireAdmin}=await import("../User_auth.mjs");
  const {isRestoreDiagnostic}=await import("../utils/restoreGate.mjs");
  const {createHash}=await import("node:crypto");
  const token="a".repeat(48),expiredToken="b".repeat(48),otherToken="c".repeat(48),now=Date.now();
  const row=(sid,expiry)=>({token_digest:createHash("sha256").update(sid).digest("hex"),user_id:1,
    created_at:new Date(now-10000),last_seen_at:new Date(now-1000),expires_at:new Date(expiry)});
  const identity={diagnosticSessions:async()=>[row(token,now+60000),row(expiredToken,now-1)],
    touchSession:async()=>assert.fail("maintenance must not write to the DB")};
  const diagnostics=createMaintenanceDiagnostics(identity);await diagnostics.capture();
  const middleware=User_authMiddleware({identity,maintenance:()=>true,diagnosticPath:req=>isRestoreDiagnostic(req.method,req.path),diagnostics});
  async function invoke(sid,method,path){
    const req={method,path,headers:{cookie:"User_sid="+sid}};
    const res={statusCode:200,setHeader(){assert.fail("must not renew cookie");},status(n){this.statusCode=n;return this;},json(){}};
    await middleware(req,res,()=>User_requireAdmin(req,res,()=>{}));
    return {req,res};
  }
  for(const path of ["/api/user/admin/logs/download","/api/admin/backup/database/restore-target"]){
    const allowed=await invoke(token,"GET",path);
    assert.equal(allowed.res.statusCode,200);
    assert.equal(allowed.req.user.role,"Admin");
    assert.equal(allowed.req.session.expiresAt,now+60000);
    assert.equal((await invoke(expiredToken,"GET",path)).res.statusCode,401);
    assert.equal((await invoke(otherToken,"GET",path)).res.statusCode,401);
    assert.equal((await invoke(token,"POST",path)).res.statusCode,503);
  }
  assert.equal((await invoke(token,"GET","/api/user/admin/logs/download/extra")).res.statusCode,503);
  assert.equal((await invoke(token,"GET","/api/board")).res.statusCode,503);
  diagnostics.clear();
  assert.equal((await invoke(token,"GET","/api/user/admin/logs/download")).res.statusCode,401);
});

test("Auth-Middleware ist idempotent: Teil-Router setzen den internen Postfach-Benutzer nicht zurück (401 bei Mail-Antwort)",async()=>{
  let touches=0;
  const middleware=User_authMiddleware({identity:{touchSession:async()=>{touches++;return null;}}});
  const req={headers:{}},res={setHeader(){},status(){return this;},json(){}};
  await middleware(req,res,()=>{});                      // globale Middleware: keine Sitzung
  assert.equal(req.user,null);
  req.user={id:"system-mail-S2",role:"S2",roles:["S2"]};  // interner Postfach-Benutzer (server.js)
  let next=false;
  await middleware(req,res,()=>{next=true;});             // erneut eingebunden, z. B. printRoutes unter /api/protocol
  assert.equal(next,true);
  assert.equal(req.user.id,"system-mail-S2");
  assert.equal(touches,0);
  // Mit Sitzungs-Cookie wird die Sitzung nur einmal berührt
  const sid="a".repeat(48),withCookie={headers:{cookie:"User_sid="+sid}};
  await middleware(withCookie,res,()=>{});await middleware(withCookie,res,()=>{});
  assert.equal(touches,1);
});


test("Master-Status folgt Entsperrung und erneuter Sperre; nur Admin",async()=>{
  let unlocked=false,role="Admin";
  const identity={isUnlocked:()=>unlocked,unlock:async()=>{unlocked=true;},lock:()=>{unlocked=false;}};
  const app=express();app.use((req,_res,next)=>{req.user=role?{role}:null;next();});
  app.use("/api/user",User_createRouter({identity}));
  const server=await new Promise(resolve=>{const srv=app.listen(0,"127.0.0.1",()=>resolve(srv));});
  try{
    const base="http://127.0.0.1:"+server.address().port+"/api/user/master/";
    const status=async()=>await (await fetch(base+"status")).json();
    assert.deepEqual(await status(),{locked:true});
    await fetch(base+"unlock",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password:"test"})});
    assert.deepEqual(await status(),{locked:false});
    await fetch(base+"lock",{method:"POST"});
    assert.deepEqual(await status(),{locked:true});
    role="S2";assert.equal((await fetch(base+"status")).status,403);
    role=null;assert.equal((await fetch(base+"status")).status,401);
  }finally{await new Promise(resolve=>server.close(resolve));}
});
