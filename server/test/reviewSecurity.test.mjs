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
