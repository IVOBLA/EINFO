import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { User_initStore, User_setupMaster, User_lockMaster, User_hasMaster, User_authenticateLoose, User_create, User_update, User_getByIdLoose, User_unlockMaster, User_recoverEmptyMaster } from "../User_store.mjs";
import express from "express";
import { User_createRouter } from "../User_auth.mjs";
import { hasBoardEditPermission } from "../utils/boardPermissions.mjs";

test("Master-Setup ist einmalig, auch bei parallelen Anfragen", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "einfo-master-"));
  await fs.mkdir(path.join(dir, "user"));
  try {
    User_initStore(dir);
    const results = await Promise.allSettled([User_setupMaster("first"), User_setupMaster("second")]);
    assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
    assert.equal(results.find(r => r.status === "rejected").reason.message, "MASTER_EXISTS");
    const names = await fs.readdir(path.join(dir, "user"));
    const before = await Promise.all(names.map(n => fs.readFile(path.join(dir, "user", n))));
    await assert.rejects(User_setupMaster("third"), /MASTER_EXISTS/);
    const after = await Promise.all(names.map(n => fs.readFile(path.join(dir, "user", n))));
    assert.deepEqual(after, before);
  } finally { User_lockMaster(); await fs.rm(dir, { recursive: true, force: true }); }
});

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

test("Master-Setup veröffentlicht erst mit vorbereitetem Administrator", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "einfo-master-admin-"));
  await fs.mkdir(path.join(dir, "user"));
  try {
    User_initStore(dir);
    await assert.rejects(User_setupMaster("master", { username: "", password: "pass" }), /MISSING/);
    assert.equal(await User_hasMaster(), false);
    await User_setupMaster("master", { username: "admin", password: "test-password" });
    User_lockMaster();
    assert.equal((await User_authenticateLoose("admin", "test-password")).role, "Admin");
  } finally { User_lockMaster(); await fs.rm(dir, { recursive: true, force: true }); }
});

test("Benutzeränderungen parallel: eindeutige IDs und konsistenter Login bei gesperrtem Master", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "einfo-user-tx-"));
  await fs.mkdir(path.join(dir, "user"));
  try {
    User_initStore(dir);
    await User_setupMaster("master", { username: "admin", password: "pass" });
    const [a,b] = await Promise.all(["a","b"].map(username => User_create({username,password:"pass",role:"S1"})));
    assert.notEqual(a.id,b.id);
    await User_update(a.id,{roles:["S2"]});
    await assert.rejects(User_update(b.id,{username:"A"}), /USERNAME_EXISTS/);
    User_lockMaster();
    assert.equal((await User_getByIdLoose(a.id)).role,"S2");
    assert.equal((await User_authenticateLoose("b","pass")).id,b.id);
  } finally { User_lockMaster(); await fs.rm(dir,{recursive:true,force:true}); }
});

test("Journal bleibt nach Index-Schreibfehler maßgeblich und wird bei Unlock nachgeholt", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "einfo-user-replay-"));
  const userDir = path.join(dir,"user");
  await fs.mkdir(userDir);
  try {
    User_initStore(dir);
    await User_setupMaster("master",{username:"admin",password:"pass"});
    const rename = fs.rename.bind(fs);
    t.mock.method(fs,"rename",async (src,dst) => {
      if(dst === path.join(userDir,"User_authIndex.json")) throw new Error("test-index-failure");
      return rename(src,dst);
    });
    const u = await User_create({username:"new",password:"pass",role:"S2"});
    User_lockMaster();
    assert.equal((await User_authenticateLoose("new","pass")).id,u.id);
    const journalFile=path.join(userDir,"User_transaction.json");
    const journal=JSON.parse(await fs.readFile(journalFile,"utf8"));
    assert.equal(journal.v,1);
    assert.deepEqual(journal.index.users.map(user=>user.username).sort(),["admin","new"]);
    assert.equal(journal.index.users.find(user=>user.username==="new").id,u.id);
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(userDir,"User_users.enc.json"),"utf8")),journal.vault);
    t.mock.restoreAll();
    await User_unlockMaster("master");
    await assert.rejects(fs.access(journalFile),{code:"ENOENT"});
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(userDir,"User_authIndex.json"),"utf8")),journal.index);
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(userDir,"User_users.enc.json"),"utf8")),journal.vault);
    User_lockMaster();
    assert.equal((await User_authenticateLoose("new","pass")).id,u.id);
  } finally { t.mock.restoreAll(); User_lockMaster(); await fs.rm(dir,{recursive:true,force:true}); }
});

test("Master-Unlock: HTTP 401 nur bei falschem Passwort, Speicherfehler HTTP 503", async t => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-unlock-"));
  await fs.mkdir(path.join(dir,"user"));
  const app=express();
  app.use("/api/user",User_createRouter({dataDir:dir}));
  const server=await new Promise(resolve=>{const srv=app.listen(0,"127.0.0.1",()=>resolve(srv));});
  try {
    await User_setupMaster("master",{username:"admin",password:"pass"});
    User_lockMaster();
    const unlock=password=>fetch("http://127.0.0.1:"+server.address().port+"/api/user/master/unlock",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password})});
    assert.equal((await unlock("wrong")).status,401);
    const rename=fs.rename.bind(fs);
    t.mock.method(fs,"rename",async(src,dst)=>{
      if(dst===path.join(dir,"user","User_authIndex.json"))throw Object.assign(new Error("test"),{code:"ENOSPC"});
      return rename(src,dst);
    });
    const unavailable=await unlock("master");
    assert.equal(unavailable.status,503);
    assert.deepEqual(await unavailable.json(),{error:"MASTER_STORAGE_UNAVAILABLE"});
    t.mock.restoreAll();
    assert.equal((await unlock("master")).status,200);
  } finally {
    t.mock.restoreAll(); User_lockMaster();
    await new Promise(resolve=>server.close(resolve));
    await fs.rm(dir,{recursive:true,force:true});
  }
});

test("Alt-Master-Recovery nur bei korrektem Schlüssel und nachweislich leerem Vault",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-recovery-"));
  await fs.mkdir(path.join(dir,"user"));
  try{
    User_initStore(dir);
    await User_setupMaster("master");
    User_lockMaster();
    const admin={username:"admin",password:"pass"};
    await assert.rejects(User_recoverEmptyMaster("wrong",admin),{code:"MASTER_INVALID"});
    await User_recoverEmptyMaster("master",admin);
    assert.equal((await User_authenticateLoose("admin","pass")).role,"Admin");
    await assert.rejects(User_recoverEmptyMaster("master",admin),{status:409});
  }finally{User_lockMaster();await fs.rm(dir,{recursive:true,force:true});}
});

test("Fehlender Master-Marker darf bestehende Benutzerdateien nicht überschreiben",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-master-existing-"));
  const userDir=path.join(dir,"user");
  await fs.mkdir(userDir);
  try{
    User_initStore(dir);
    await User_setupMaster("old",{username:"admin",password:"pass"});
    User_lockMaster();
    await fs.unlink(path.join(userDir,"User_master.json"));
    const names=await fs.readdir(userDir);
    const before=await Promise.all(names.map(n=>fs.readFile(path.join(userDir,n))));
    await assert.rejects(User_setupMaster("new",{username:"new",password:"pass"}),{message:"MASTER_SETUP_EXISTING_DATA",status:409});
    assert.equal(await User_hasMaster(),false);
    assert.deepEqual(await Promise.all(names.map(n=>fs.readFile(path.join(userDir,n)))),before);
  }finally{User_lockMaster();await fs.rm(dir,{recursive:true,force:true});}
});
test("Initialsetup behält vorhandene Rollen V2 bytegenau",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-master-roles-"));
  const userDir=path.join(dir,"user");
  await fs.mkdir(userDir);
  const roles=path.join(userDir,"User_roles.json");
  const original=JSON.stringify({v:2,roles:[{id:"Admin",label:"Admin",apps:{}},{id:"S2",label:"Lage",apps:{einsatzboard:"edit"}}]});
  try{
    await fs.writeFile(roles,original);
    User_initStore(dir);
    await User_setupMaster("master",{username:"admin",password:"pass"});
    assert.equal(await fs.readFile(roles,"utf8"),original);
  }finally{User_lockMaster();await fs.rm(dir,{recursive:true,force:true});}
});
