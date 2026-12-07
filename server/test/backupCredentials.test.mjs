import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {execFileSync} from "node:child_process";
import express from "express";
import {createBackupCredentials,backupSshOptions} from "../services/backupCredentials.mjs";
import createAdminBackupRoutes from "../routes/adminBackupRoutes.js";

async function setup(t){
  const home=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-credentials-"));
  t.after(()=>fs.rm(home,{recursive:true,force:true}));
  const dataDir=path.join(home,"data");
  await fs.mkdir(dataDir);
  return {home,dataDir};
}

test("SSH creates a protected Ed25519 key once and exposes only public data",{skip:process.platform==="win32"},async t=>{
  const options=await setup(t),store=createBackupCredentials(options);
  assert.equal(await store.sshIdentity(),null);
  const items=await Promise.all([store.sshIdentity("",{create:true}),store.sshIdentity("",{create:true})]);
  assert.deepEqual(items[0],items[1]);
  const {keyFile,publicKey}=items[0],privateBefore=await fs.readFile(keyFile);
  assert.equal(path.dirname(keyFile),path.join(options.home,".einfo-backup-credentials"));
  assert.equal((await fs.stat(keyFile)).mode&0o777,0o600);
  assert.equal((await fs.stat(path.dirname(keyFile))).mode&0o777,0o700);
  assert.match(publicKey,/^ssh-ed25519 /);
  assert.doesNotMatch(JSON.stringify(items),/PRIVATE KEY/);
  assert.deepEqual(await store.sshIdentity(keyFile,{create:true}),items[0]);
  assert.deepEqual(await fs.readFile(keyFile),privateBefore);
  await fs.chmod(keyFile,0o644);
  await assert.rejects(store.sshIdentity(keyFile,{create:true}),{status:409});
  await fs.symlink(keyFile,path.join(options.home,"alias"));
  await assert.rejects(store.sshIdentity(path.join(options.home,"alias")),{status:409});
});

test("explicit key creation replaces a missing configured path with the managed key",async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-ssh-replacement-"));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const home=path.join(root,"home"),dataDir=path.join(root,"data");
  await fs.mkdir(home);
  await fs.mkdir(dataDir);
  const credentials=createBackupCredentials({dataDir,home});
  const old=path.join(home,"missing-ed25519");
  assert.equal(await credentials.sshIdentity(old),null);
  const replacement=await credentials.sshIdentity(old,{create:true});
  assert.equal(replacement.keyFile,path.join(home,".einfo-backup-credentials","id_ed25519"));
  assert.equal((await fs.stat(replacement.keyFile)).mode&0o777,0o600);
  assert.deepEqual(await credentials.sshIdentity(old,{create:true}),replacement);
  await assert.rejects(fs.access(old),{code:"ENOENT"});
});

test("host keys require explicit confirmation and a fresh matching scan",async t=>{
  const options=await setup(t);
  let publicKey="ssh-ed25519 "+Buffer.from("one").toString("base64"),calls=0;
  const store=createBackupCredentials({...options,run:async()=>{calls++;return {stdout:"[nas.example]:2222 "+publicKey+"\n"};}});
  const target={host:"nas.example",port:2222};
  const shown=await store.inspectHost(target);
  const pins=path.join(options.dataDir,"conf","backup_known_hosts");
  await assert.rejects(fs.access(pins),{code:"ENOENT"});
  await assert.rejects(store.confirmHost({...target,fingerprint:shown.fingerprint}),{status:400});
  assert.equal(calls,1);
  publicKey="ssh-ed25519 "+Buffer.from("two").toString("base64");
  await assert.rejects(store.confirmHost({...target,fingerprint:shown.fingerprint,confirmed:true}),{status:409});
  const fresh=await store.inspectHost(target);
  await store.confirmHost({...target,fingerprint:fresh.fingerprint,confirmed:true});
  assert.equal(await fs.readFile(pins,"utf8"),"[nas.example]:2222 "+publicKey+"\n");
  assert.equal((await fs.stat(pins)).mode&0o777,0o600);
  assert.ok(backupSshOptions("/identity",pins).includes("StrictHostKeyChecking=yes"));
  const broken=createBackupCredentials({...options,run:async()=>{throw Error("unreachable");}});
  await assert.rejects(broken.inspectHost(target),{status:502});
});

test("GPG imports a public encryption key and refuses even a relabeled private key",{skip:process.platform==="win32"},async t=>{
  const options=await setup(t),store=createBackupCredentials(options);
  const offline=path.join(options.home,"offline");
  await fs.mkdir(offline,{mode:0o700});
  const run=args=>execFileSync("gpg",["--no-options","--homedir",offline,"--batch",...args],{encoding:"utf8",stdio:["ignore","pipe","ignore"]});
  run(["--passphrase","","--quick-generate-key","Recovery Fixture <recovery@example.invalid>","rsa2048","encr","1d"]);
  const pub=run(["--armor","--export"]);
  const secret=run(["--passphrase","","--armor","--export-secret-keys"]);
  await assert.rejects(store.importGpg(secret),{status:400});
  await assert.rejects(store.importGpg(secret.replaceAll("PRIVATE KEY BLOCK","PUBLIC KEY BLOCK")),{status:400});
  const fingerprint=await store.importGpg(pub);
  assert.match(fingerprint,/^[A-F0-9]{40,64}$/);
  const keyring=path.join(options.home,".einfo-backup-credentials","gnupg");
  assert.deepEqual((await fs.readdir(path.join(keyring,"private-keys-v1.d")).catch(()=>[])),[]);
});

test("admin backup endpoints never expose private keys and deny non-admins",async t=>{
  const identity={publicKey:"ssh-ed25519 cHVibGlj",fingerprint:"SHA256:fixture",keyFile:"/protected/identity"};
  const app=express();app.use(express.json(),(req,_res,next)=>{
    req.user={id:1,roles:[req.get("X-Test-Role")||"Admin"]};next();
  });
  const called=[];
  app.use(createAdminBackupRoutes({service:{
    externalIdentity:async(...args)=>{called.push(args);return identity;},
  }}));
  const server=await new Promise(resolve=>{const s=app.listen(0,"127.0.0.1",()=>resolve(s));});
  t.after(()=>server.close());
  const url="http://127.0.0.1:"+server.address().port+"/external/ssh/key";
  assert.equal((await fetch(url,{method:"POST",headers:{"X-Test-Role":"S2"}})).status,403);
  assert.deepEqual((await (await fetch(url,{method:"POST"})).json()).identity,identity);
  assert.deepEqual(called,[[1,true]]);
  const download=await fetch(url+"/download");
  assert.equal(download.headers.get("cache-control"),"no-store");
  assert.equal(await download.text(),identity.publicKey+"\n");
});

test("remote inventory exposes only complete matching encrypted backups",async()=>{
  const {parseRemoteInventory,remoteInventoryDeleteNames}=await import("../services/databaseExternal.mjs");
  const id="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const name="einfo-scheduled-external-core-"+id+".json";
  const fixture={encrypted:true,bytes:44,completedAt:"2026-12-07T11:00:00Z",sha256:"1".repeat(64),private:"never returned"};
  const row=(filename,size,value)=>[filename,size,Buffer.from(JSON.stringify(value)).toString("base64")].join("\t");
  const results=parseRemoteInventory([row(name,44,fixture),row(name,43,fixture),row("../einfo-core.json",44,fixture),
    row(name,44,{...fixture,encrypted:false})].join("\n"));
  assert.equal(results.length,1);
  assert.equal(results[0].id,id);
  assert.equal(results[0].private,undefined);
  assert.deepEqual(remoteInventoryDeleteNames(name),[name.replace(".json",".dump.gpg"),name.replace(".json",".journals.tar.gpg"),name]);
  assert.throws(()=>remoteInventoryDeleteNames("../"+name),{status:400});
});

test("GPG bleibt nach einem Update aktiv und ein ausgeschalteter Modus bleibt gespeichert",async()=>{
  const {sanitizeConfig}=await import("../services/backupService.js");
  const gpgRecipient="A".repeat(40);
  const oldConfig=sanitizeConfig({external:{gpgRecipient}});
  assert.equal(oldConfig.external.gpgEnabled,true);
  const disabled=sanitizeConfig({external:{gpgEnabled:false}},oldConfig);
  const updated=sanitizeConfig({external:{keepRemote:7}},disabled);
  assert.equal(updated.external.gpgEnabled,false);
  assert.equal(updated.external.gpgRecipient,gpgRecipient);
});
