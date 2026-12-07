import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {createHash,randomUUID} from "node:crypto";
import {execFileSync} from "node:child_process";
import {DATABASE_SCHEMA_VERSIONS} from "../db/registry.mjs";
import {recoveryBootstrapBinding} from "../db/recoveryBootstrapBinding.mjs";
import {stageDisasterRecovery} from "../services/disasterRecoveryPreflight.mjs";
import {stageVerifiedSystemPackage} from "../services/systemPackagePreflight.mjs";
const hash=b=>createHash("sha256").update(b).digest("hex");
const write=(file,data)=>fs.writeFile(file,JSON.stringify(data));
const describe=async file=>{const b=await fs.readFile(file);return {bytes:b.length,sha256:hash(b)};};
const supported=process.platform==="linux";
async function fixture(t,type="system"){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"system-preflight-"));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const stagingRoot=path.join(root,"staging"),files=path.join(root,"files"),payload=path.join(root,"payload"),file=path.join(root,"package.tar");
  for(const dir of [stagingRoot,files,payload])await fs.mkdir(dir,{mode:0o700});
  const installationId=randomUUID(),now=new Date().toISOString();
  const manifest={format:1,type,installationId,scope:"application-quiesced-maintenance",geoIncluded:type==="full",snapshotWindowStartedAt:now,snapshotWindowEndedAt:now,items:[]};
  for(const role of (type==="full"?["core","config","geo"]:["core","config"])){
    const dir=path.join(payload,role);await fs.mkdir(dir);
    const dump=path.join(dir,"database.dump");await fs.writeFile(dump,"PGDMP test fixture");
    const item={format:1,target:role,role,database:"einfo_"+role,installationId,schemaVersion:DATABASE_SCHEMA_VERSIONS[role],architectureVersion:1,kind:"manual",scope:"database-only",startedAt:now,completedAt:now,...await describe(dump)};
    await write(path.join(dir,"manifest.json"),item);manifest.items.push({type:"database",...item});
  }
  const object="files/.objects/"+randomUUID(),objectPath=path.join(files,object);
  await fs.mkdir(path.dirname(objectPath),{recursive:true});await fs.writeFile(objectPath,"Datei mit Inhalt");
  const item=await describe(objectPath);
  const fm={format:2,scope:"files-only-independent",kind:"manual",createdAt:now,fileCount:1,totalBytes:item.bytes,entries:[{path:object,size:item.bytes,sha256:item.sha256}]};
  await write(path.join(files,".esas-backup.json"),fm);
  const envelope=path.join(payload,"bootstrap.gpg");await fs.writeFile(envelope,"encrypted fixture");
  manifest.items.push({type:"encrypted-bootstrap",...await describe(envelope)});
  async function rebuild(){
    const archive=path.join(payload,"files.tar.gz");
    execFileSync("tar",["-czf",archive,"-C",files,"."]);
    manifest.items=manifest.items.filter(x=>x.type!=="files");
    manifest.items.push({type:"files",...await describe(archive)});
    await write(path.join(payload,"package-manifest.json"),manifest);
    execFileSync("tar",["-cf",file,"-C",payload,"."]);
    return {file,sha256:(await describe(file)).sha256,stagingRoot,installationId};
  }
  return {root,files,payload,manifest,fm,objectPath,rebuild,stagingRoot,installationId};
}
test("system package preflight validates both databases and file payload, repeats without touching source", {skip:!supported},async t=>{
  const f=await fixture(t),options=await f.rebuild();
  for(let i=0;i<2;i++){
    const staged=await stageVerifiedSystemPackage(options);
    assert.deepEqual(Object.keys(staged.databases),["core","config"]);
    assert.equal(staged.manifest.type,"system");
    assert.equal(await fs.readFile(path.join(staged.filesRoot,f.fm.entries[0].path),"utf8"),"Datei mit Inhalt");
    await staged.cleanup();
  }
  assert.deepEqual(await fs.readdir(f.stagingRoot),[]);
  assert.equal((await describe(options.file)).sha256,options.sha256);
});
test("preflight fails closed for a wrong outer hash, wrong installation, missing dump, or manipulated file", {skip:!supported},async t=>{
  const f=await fixture(t),options=await f.rebuild();
  await assert.rejects(stageVerifiedSystemPackage({...options,sha256:"0".repeat(64)}),{status:400});
  await assert.rejects(stageVerifiedSystemPackage({...options,installationId:randomUUID()}),{status:400});
  await fs.writeFile(f.objectPath,"tampered");
  await assert.rejects(stageVerifiedSystemPackage(await f.rebuild()),{status:400});
  await fs.writeFile(f.objectPath,"Datei mit Inhalt");
  await fs.rm(path.join(f.payload,"config","database.dump"));
  await assert.rejects(stageVerifiedSystemPackage(await f.rebuild()),{status:400});
  assert.deepEqual(await fs.readdir(f.stagingRoot),[]);
});
test("preflight refuses links, legacy file authority and an oversized archive", {skip:!supported},async t=>{
  const f=await fixture(t),options=await f.rebuild();
  await assert.rejects(stageVerifiedSystemPackage({...options,maxBytes:10}),{status:400});
  await fs.symlink(f.objectPath,path.join(f.files,"link"));
  await assert.rejects(stageVerifiedSystemPackage(await f.rebuild()),{status:400});
  await fs.rm(path.join(f.files,"link"));
  const board=path.join(f.files,"board.json");await fs.writeFile(board,"[]");
  const item=await describe(board);f.fm.entries.push({path:"board.json",size:item.bytes,sha256:item.sha256});
  f.fm.fileCount++;f.fm.totalBytes+=item.bytes;await write(path.join(f.files,".esas-backup.json"),f.fm);
  await assert.rejects(stageVerifiedSystemPackage(await f.rebuild()),{status:400});
  assert.deepEqual(await fs.readdir(f.stagingRoot),[]);
});


test("full package includes and validates Geo alongside Core and Config", {skip:!supported},async t=>{
  const {systemRestoreRoles}=await import("../services/manualDatabaseBackup.js");
  const f=await fixture(t,"full"),options=await f.rebuild();
  const staged=await stageVerifiedSystemPackage(options);
  assert.deepEqual(Object.keys(staged.databases),systemRestoreRoles(staged.manifest.type));
  assert.deepEqual(systemRestoreRoles("system"),["core","config"]);
  assert.throws(()=>systemRestoreRoles("operational"),{status:400});
  await staged.cleanup();
  await fs.rm(path.join(f.payload,"geo","database.dump"));
  await assert.rejects(stageVerifiedSystemPackage(await f.rebuild()),{status:400});
});

test("full package explicitly marked without bootstrap can be staged for an existing installation", {skip:!supported},async t=>{
  const f=await fixture(t,"full");
  await fs.rm(path.join(f.payload,"bootstrap.gpg"));
  f.manifest.items=f.manifest.items.filter(item=>item.type!=="encrypted-bootstrap");
  await assert.rejects(stageVerifiedSystemPackage(await f.rebuild()),{status:400});
  f.manifest.bootstrapIncluded=false;
  const staged=await stageVerifiedSystemPackage(await f.rebuild());
  assert.equal(staged.bootstrap,null);
  assert.deepEqual(Object.keys(staged.databases),["core","config","geo"]);
  await staged.cleanup();
  f.manifest.bootstrapIncluded=true;
  await assert.rejects(stageVerifiedSystemPackage(await f.rebuild()),{status:400});
});

test("disaster recovery preflight requires a matching, protected and complete bootstrap", {skip:!supported},async t=>{
  const f=await fixture(t,"full");
  f.manifest.software={version:"ESASV1.0",gitCommit:"a".repeat(40)};
  const bootstrapFile=path.join(f.root,"bootstrap.json");
  const bootstrapOwner=process.getuid();
  const bootstrap={
    EINFO_DB_INSTALLATION_ID:f.installationId,EINFO_DB_HOST:"127.0.0.1",
    EINFO_DB_PORT:"5432",EINFO_DB_SSL_MODE:"disabled",EINFO_DB_CONFIG_SECRET_KEY:"f".repeat(64),
  };
  const roles={
    CORE:"core_runtime",CONFIG:"config_runtime",GEO:"geo_runtime",
    CHATBOT_CONFIG:"config_chatbot",CHATBOT_GEO:"geo_chatbot",IMPORT:"geo_importer",
    BACKUP_CORE:"core_backup",BACKUP_CONFIG:"config_backup",BACKUP_GEO:"geo_backup",
  };
  Object.entries(roles).forEach(([name,role],index)=>{
    bootstrap[`EINFO_DB_${name}_USER`]=`einfo_${role}`;
    bootstrap[`EINFO_DB_${name}_PASSWORD`]=String(index).repeat(64);
  });
  f.manifest.bootstrapBinding=recoveryBootstrapBinding(bootstrap);
  const recovery={...await f.rebuild(),bootstrapFile,bootstrapOwner};
  await assert.rejects(stageDisasterRecovery(recovery),/Bootstrap ungültig/);
  await fs.writeFile(bootstrapFile,JSON.stringify(bootstrap),{mode:0o600});
  const staged=await stageDisasterRecovery(recovery);
  assert.equal(staged.bootstrap.EINFO_DB_CONFIG_SECRET_KEY,bootstrap.EINFO_DB_CONFIG_SECRET_KEY);
  assert.deepEqual(staged.manifest.software,f.manifest.software);
  await staged.cleanup();
  await fs.chmod(bootstrapFile,0o644);
  await assert.rejects(stageDisasterRecovery(recovery),/Bootstrap ungültig/);
  await fs.chmod(bootstrapFile,0o600);
  await write(bootstrapFile,{...bootstrap,EINFO_DB_CONFIG_SECRET_KEY:undefined});
  await assert.rejects(stageDisasterRecovery(recovery),/Bootstrap ungültig/);
  await write(bootstrapFile,{...bootstrap,EINFO_DB_CONFIG_SECRET_KEY:"e".repeat(64)});
  await assert.rejects(stageDisasterRecovery(recovery),/stimmt nicht mit dem Vollpaket überein/);
  await write(bootstrapFile,{...bootstrap,EINFO_DB_INSTALLATION_ID:randomUUID()});
  await assert.rejects(stageDisasterRecovery(recovery),{status:400});
});
