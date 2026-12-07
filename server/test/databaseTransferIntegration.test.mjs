import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import {randomUUID,createHash} from "node:crypto";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {checkBackupPressure} from "../services/backupPressure.mjs";
import {runProtectedTransfer,runProtectedRemoteDelete,remoteBackupNames,inspectRemoteInventory,openRemoteArchive} from "../services/databaseExternal.mjs";
const exec=promisify(execFile),hash=b=>createHash("sha256").update(b).digest("hex");
test("real encrypted SSH transfer, pinned host key, remote hash, reuse and active deferral",{skip:process.env.EINFO_RUN_TRANSFER_TEST!=="1",timeout:300000},async()=>{
  assert.equal(process.env.GITHUB_ACTIONS,"true");
  const base=process.env.EINFO_TRANSFER_TEST_DIR,root=path.join(base,"data"),dir=path.join(base,"artifact"),remote=path.join(base,"remote");
  await fs.mkdir(path.join(root,"conf"),{recursive:true,mode:0o700});await fs.mkdir(dir,{mode:0o700});
  await fs.copyFile(path.join(base,"known_hosts"),path.join(root,"conf","backup_known_hosts"));
  await fs.writeFile(path.join(root,"conf","stab_status.json"),'{"active":false}');
  const data=Buffer.from("isolated CI payload "+randomUUID()),file=path.join(dir,"database.dump");
  await fs.writeFile(file,data,{mode:0o600});
  const id=randomUUID(),options={dataDir:root,directory:dir,sourceFile:file,job:{id,target:"core",manifest:{sha256:hash(data),bytes:data.length,completedAt:new Date().toISOString()}},config:{enabled:false,host:"127.0.0.1",port:22222,user:process.env.USER,keyFile:path.join(base,"id"),remoteDir:remote}};
  const {createBackupService,sanitizeConfig}=await import("../services/backupService.js");
  let savedConfig=sanitizeConfig({external:options.config});
  const configStore={get:async()=>savedConfig};
  const service=createBackupService({dataDir:root,configStore});
  assert.equal((await service.getState()).externalSetup.hostTrusted,true);
  assert.equal((await service.getState()).externalSetup.testedAt,null);
  const tested=await service.testExternal();
  assert.ok(tested.testedAt);
  assert.deepEqual(await fs.readdir(remote),[]);
  assert.equal((await createBackupService({dataDir:root,configStore}).getState()).externalSetup.testedAt,tested.testedAt);
  savedConfig=sanitizeConfig({external:{remoteDir:remote+"/different"}},savedConfig);
  assert.equal((await service.getState()).externalSetup.testedAt,null);
  for(let i=0;;i++){try{await checkBackupPressure(root);break;}catch(e){if(i>=90)throw e;await new Promise(r=>setTimeout(r,2000));}}
  assert.equal((await runProtectedTransfer(options)).ok,true);
  const name="einfo-manual-core-"+id;
  const artifact=path.join(remote,name+".dump.gpg"),manifest=JSON.parse(await fs.readFile(path.join(remote,name+".json"),"utf8"));
  assert.notDeepEqual(await fs.readFile(artifact),data);
  assert.equal(hash(await fs.readFile(artifact)),manifest.sha256);
  const {stdout}=await exec("gpg",["--batch","--decrypt",artifact],{encoding:"buffer"});
  assert.deepEqual(stdout,data);
  const inventory=await inspectRemoteInventory({dataDir:root,config:options.config});
  assert.equal(inventory.length,1);
  assert.equal(inventory[0].sha256,manifest.sha256);
  const opened=await openRemoteArchive({dataDir:root,config:options.config,name:name+".json"});
  const chunks=[];
  for await(const chunk of opened.child.stdout)chunks.push(chunk);
  assert.equal(hash(Buffer.concat(chunks)),manifest.sha256);

  assert.equal((await runProtectedTransfer(options)).reused,true);
  const plainConfig={...options.config,gpgEnabled:false};
  const noGpgEnv={...process.env,EINFO_BACKUP_GPG_RECIPIENT:""};
  assert.equal((await runProtectedTransfer({...options,config:plainConfig,env:noGpgEnv})).checksumsVerified,true);
  assert.deepEqual(await fs.readFile(path.join(remote,name+".dump")),data);
  const mixed=await inspectRemoteInventory({dataDir:root,config:plainConfig});
  assert.equal(mixed.length,2);
  assert.equal(mixed.find(entry=>entry.encrypted).sha256,manifest.sha256);
  const plain=mixed.find(entry=>!entry.encrypted);
  assert.equal(plain.sha256,hash(data));
  const plainDownload=await openRemoteArchive({dataDir:root,config:plainConfig,name:plain.name});
  const plainChunks=[];
  for await(const chunk of plainDownload.child.stdout)plainChunks.push(chunk);
  assert.deepEqual(Buffer.concat(plainChunks),data);
  await fs.writeFile(path.join(root,"conf","stab_status.json"),'{"active":true}');
  // Config wartet auf ruhigen Stab; die operative Core-Sicherung wird nicht verschoben.
  await assert.rejects(runProtectedTransfer({...options,job:{...options.job,target:"config"}}),{status:409});
  assert.equal((await runProtectedTransfer(options)).reused,true);
});

test("operative Core-Sicherung überträgt ETB/Geschäftsbuch verschlüsselt mit, Manifest zuletzt, Rotation entfernt Beilagen",{skip:process.env.EINFO_RUN_TRANSFER_TEST!=="1",timeout:300000},async()=>{
  assert.equal(process.env.GITHUB_ACTIONS,"true");
  const {JOURNAL_FILES}=await import("../services/databaseBackupJobs.mjs");
  const base=process.env.EINFO_TRANSFER_TEST_DIR,root=path.join(base,"data-journals"),remote=path.join(base,"remote-journals");
  await fs.mkdir(path.join(root,"conf"),{recursive:true,mode:0o700});
  await fs.copyFile(path.join(base,"known_hosts"),path.join(root,"conf","backup_known_hosts"));
  // Aktiver Stab: die operative Sicherung samt Journalen darf trotzdem übertragen werden.
  await fs.writeFile(path.join(root,"conf","stab_status.json"),'{"active":true}');
  const config={enabled:true,host:"127.0.0.1",port:22222,user:process.env.USER,keyFile:path.join(base,"id"),remoteDir:remote};
  const make=async()=>{
    const id=randomUUID(),dir=path.join(root,"jobs",id);
    await fs.mkdir(path.join(dir,"journals"),{recursive:true,mode:0o700});
    const data=Buffer.from("core dump "+id),file=path.join(dir,"database.dump");
    await fs.writeFile(file,data,{mode:0o600});
    const files=[];
    for(const name of JOURNAL_FILES){
      const body=Buffer.from(name+" Inhalt "+id);
      await fs.writeFile(path.join(dir,"journals",name),body,{mode:0o600});
      files.push({name,bytes:body.length,sha256:hash(body)});
    }
    return {id,dir,file,data,options:{dataDir:root,directory:dir,sourceFile:file,kind:"scheduled-external",keep:1,config,
      job:{id,target:"core",manifest:{sha256:hash(data),bytes:data.length},journals:{status:"completed",files}}}};
  };
  const first=await make();
  for(let i=0;;i++){try{await checkBackupPressure(root);break;}catch(e){if(i>=90)throw e;await new Promise(r=>setTimeout(r,2000));}}
  assert.equal((await runProtectedTransfer(first.options)).ok,true);
  const name=id=>"einfo-scheduled-external-core-"+id;
  const manifest=JSON.parse(await fs.readFile(path.join(remote,name(first.id)+".json"),"utf8"));
  const encrypted=await fs.readFile(path.join(remote,name(first.id)+".journals.tar.gpg"));
  assert.equal(hash(encrypted),manifest.journals.sha256);
  assert.deepEqual(manifest.journals.files.map(f=>f.name),JOURNAL_FILES);
  const out=path.join(base,"journals-out");await fs.mkdir(out);
  const tar=path.join(out,"j.tar");
  await exec("gpg",["--batch","--output",tar,"--decrypt",path.join(remote,name(first.id)+".journals.tar.gpg")]);
  await exec("tar",["--extract","--file",tar,"--directory",out]);
  for(const f of manifest.journals.files)assert.equal(hash(await fs.readFile(path.join(out,f.name))),f.sha256);
  assert.equal((await runProtectedTransfer(first.options)).reused,true);
  // Manipulierte lokale Beilage wird nicht übertragen.
  const broken=await make();
  await fs.appendFile(path.join(broken.dir,"journals","Geschaeftsbuch.csv"),"x");
  await assert.rejects(runProtectedTransfer(broken.options));
  await assert.rejects(fs.access(path.join(remote,name(broken.id)+".json")));
  // Rotation (keep 1) entfernt Dump, Journale und Manifest der älteren Sicherung.
  const second=await make();
  assert.equal((await runProtectedTransfer({...second.options,config:{...config,gpgEnabled:false}})).ok,true);
  const left=(await fs.readdir(remote)).filter(f=>!f.endsWith(".part")).sort();
  assert.deepEqual(left,[name(second.id)+".dump",name(second.id)+".journals.tar",name(second.id)+".plain.json"].sort());
  // Externes Löschen (Anforderung 06.12.2026) über echtes SSH: alle drei Dateien weg, nichts Fremdes berührt.
  await fs.writeFile(path.join(remote,"fremd.txt"),"bleibt");
  const removed=await runProtectedRemoteDelete({dataDir:root,config,names:remoteBackupNames("core",second.id)});
  assert.deepEqual([...removed.removed].sort(),left);
  assert.deepEqual((await fs.readdir(remote)).filter(f=>!f.endsWith(".part")),["fremd.txt"]);
  assert.deepEqual((await runProtectedRemoteDelete({dataDir:root,config,names:remoteBackupNames("core",second.id)})).removed,[]);
});
