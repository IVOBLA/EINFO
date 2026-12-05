import { technicalLog, technicalErrorFields } from "../utils/technicalLogger.mjs";
// Nur manueller Admin-Download; keine periodische Ausführung, kein DB-Backup im Datenverzeichnis.
import fs from "node:fs/promises";
import path from "node:path";
import { createWriteStream } from "node:fs";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { replaceDatabase, assertSupportedArchive, finishRetainedReplacement, verifyRetainedReplacement } from "./postgresRestoreSwap.js";
import { resolveTypedRestore } from "../db/restoreTargets.mjs";
import { verifyDatabaseIdentity,readDatabaseBootstrap,DATABASE_ROLES } from "../db/registry.mjs";
import {readBackupStabStatus as readStabStatus} from "./backupPressure.mjs";
import {verifyPayloadManifest,payloadValidationQueries,verifyPayloadRows} from "./restorePayloadValidation.mjs";

import {stageVerifiedSystemPackage} from "./systemPackagePreflight.mjs";
import {prepareSystemPackageFiles} from "./systemPackageFiles.mjs";

import {requestRestoreWorker} from "./restoreWorkerProtocol.mjs";
import {executable,databaseClient,databaseEnv,verifyTools,run,restoreSql,execFileAsync} from "./postgresRestoreTools.mjs";
export {postgresToolMajor,assertMatchingMajor} from "./postgresRestoreTools.mjs";

const validateFiles=(role,dataDir)=>({role,verifyManifest:options=>verifyPayloadManifest({...options,dataDir})});
let busy = false;
async function replaceAuthorized({authorized,file,dir,connect,journal,dataDir,system=false}){
  const {cfg,operator,managed}=authorized,role=cfg.role;
  if(managed){
    const st=await fs.lstat(file);
    if(!st.isFile()||st.isSymbolicLink())throw Object.assign(Error("Ungültiger lokaler Dump"),{status:400});
    return requestRestoreWorker({request:{operation:"replace",role,target:cfg.database,installationId:cfg.installationId,bytes:st.size,system},
      file,journal,verifyRows:rows=>verifyPayloadRows({dataDir,role,rows})});
  }
  return replaceDatabase({cfg:operator,expected:cfg,file,dir,env:databaseEnv(operator),run,connect,retainPrevious:true,journal,
    restoreSql:(config,database,sql,pgEnv,freeze,validation)=>restoreSql(config,database,sql,pgEnv,freeze,
      validation+(system&&role==="core"?"\nDO $ BEGIN IF NOT EXISTS (SELECT 1 FROM public.scenario_state WHERE singleton AND NOT active) THEN RAISE EXCEPTION 'Active package'; END IF; END $;\n":""),
      validateFiles(role,dataDir))});
}
async function finishAuthorized(authorized,replacement,connect,action){
  const {cfg,operator,managed}=authorized;
  if(managed){
    const {capability,...identity}=replacement;
    return requestRestoreWorker({request:{operation:action,role:cfg.role,target:cfg.database,installationId:cfg.installationId,replacement:identity,capability}});
  }
  return finishRetainedReplacement({cfg:operator,replacement,connect,action});
}
// The upload and format checks happen before entering maintenance. A restore
// is allowed only on explicitly confirmed idle Stab, and checks again after drain.
export async function restoreDatabaseUpload(stream, { contentLength, role, target, trusted = false, quiesce, journal, dataDir, env=process.env } = {}) {
  if (busy || quiesce?.active) throw Object.assign(new Error("Eine Datenbankoperation läuft bereits"), {status:409});
  if (trusted !== true) throw Object.assign(new Error("Vertrauenswürdige Herkunft des Dumps muss bestätigt werden"), {status:400});
  if (!dataDir || !quiesce) throw Object.assign(new Error("Restore-Wartung nicht eingerichtet"),{status:503});
  const authorized=resolveTypedRestore(role,target,env);
  const {cfg,operator}=authorized;
  const checkIdle=async()=>{
    if((await readStabStatus(dataDir)).active!==false)
      throw Object.assign(new Error("Rücksicherung nur außerhalb aktiver Stabsarbeit"),{status:409});
  };
  // Reserve the shared restore slot before the first asynchronous check.
  busy = true;
  const started=Date.now();
  let phase="start", completed=false, failed=false;
  const step=(next,fields={})=>{phase=next;technicalLog("restore",next,{role,target,...fields});};
  step("start",{bytes:contentLength});
  let entered = false, maintenance = false, dir, client;
  try {
    await checkIdle();
    const limit = Number(env.EINFO_DB_RESTORE_MAX_BYTES || 20 * 1024 ** 3);
    if (!Number.isSafeInteger(limit) || limit < 1) throw new Error("Ungültiges Restore-Uploadlimit");
    if (contentLength != null && (!Number.isSafeInteger(contentLength) || contentLength < 1 || contentLength > limit))
      throw Object.assign(new Error("Ungültige oder zu große Dump-Datei"), {status:413});
    const root=path.join(path.resolve(dataDir),"backups","restore-staging");
    await fs.mkdir(root,{recursive:true,mode:0o700});
    const stat=await fs.lstat(root);
    if(!stat.isDirectory()||stat.isSymbolicLink()||(stat.mode&0o077))throw new Error("Restore-Verzeichnis ungeschützt");
    const space=async(required=512*1024**2)=>{
      const st=await fs.statfs(root),type=Number(st.type)>>>0;
      if([0x01021994,0x858458f6].includes(type)||Number(st.bavail)*Number(st.bsize)<required)
        throw Object.assign(new Error("Restore benötigt persistenten freien Speicherplatz"),{status:507});
    };
    await space((contentLength||0)+512*1024**2);
    dir=await fs.mkdtemp(path.join(root,"restore-"));
    await fs.chmod(dir,0o700);
    const file=path.join(dir,"database.dump");
    let bytes=0, checked=0;
    step("upload");
    await pipeline(stream,new Transform({transform(chunk,_enc,cb){
      bytes+=chunk.length;
      if(bytes>limit)return cb(Object.assign(new Error("Dump zu groß"),{status:413}));
      if(bytes-checked>=16*1024**2){checked=bytes;space().then(()=>cb(null,chunk),cb);}
      else cb(null,chunk);
    }}),createWriteStream(file,{flags:"wx",mode:0o600}));
    if (!bytes || (contentLength != null && bytes !== contentLength)) throw Object.assign(new Error("Dump leer oder unvollständig"),{status:400});
    step("format",{bytes});
    const handle=await fs.open(file,"r");
    try{
      const signature=Buffer.alloc(5);
      await handle.read(signature,0,5,0);
      if(signature.toString()!=="PGDMP")throw Object.assign(new Error("Nur PostgreSQL-Custom-Dumps zulässig"),{status:400});
    }finally{await handle.close();}
    step("tools");
    const pgEnv=databaseEnv(cfg);
    client=databaseClient(cfg,cfg.database);
    await client.connect();
    await verifyDatabaseIdentity(client,cfg);
    await verifyTools(client,pgEnv,true);
    await client.end();client=null;
    step("archive");
    let toc;
    try{toc=(await execFileAsync(executable("pg_restore"),["--list",file],{env:pgEnv,timeout:60000,maxBuffer:64*1024**2,windowsHide:true})).stdout;}
    catch{throw Object.assign(new Error("Dump-Inhaltsverzeichnis ungültig oder zu groß"),{status:400});}
    assertSupportedArchive(toc);
    if(!/^\s*\d+;\s+\d+\s+\d+\s+TABLE DATA einfo_meta database_identity /m.test(toc))
      throw Object.assign(new Error("Kein vollständiger EINFO-Datenbankdump"),{status:400});
    if(typeof journal!=="function")throw Object.assign(new Error("Dauerhaftes Restore-Journal nicht eingerichtet"),{status:503});
    step("maintenance");
    await checkIdle();
    await quiesce.enter();entered=true;
    await checkIdle();
    await space();
    step("operator");
    let lastRecord;
    const save = async record=>{if(record){lastRecord=record;step(record.phase);}await journal(record);};
    const connect=(config,database)=>databaseClient(config,database,3600000);
    const replacement=await replaceAuthorized({authorized,file,dir,connect,journal:save,dataDir:path.resolve(dataDir)});
    // Keep the original closed database until the new database and the
    // application-specific recovery steps have been verified successfully.
    try{
      await verifyRetainedReplacement({cfg:operator||cfg,replacement,connect,
        finish:({action})=>finishAuthorized(authorized,replacement,connect,action),
        record:phase=>save({...lastRecord,phase}),
        verify:async()=>{
          for(const currentRole of DATABASE_ROLES){
            const check=readDatabaseBootstrap(env,[currentRole])[currentRole];
            client=databaseClient(check,check.database);await client.connect();await verifyDatabaseIdentity(client,check);
            await client.end();client=null;
          }
          await quiesce.verify?.(role);
        }});
      // A restart must remain fail-closed until pool/cache/timer recovery
      // succeeds, not merely until the SQL swap has succeeded.
      await quiesce.leave(()=>journal(null));entered=false;
    }catch{
      throw Object.assign(new Error("Rücksicherung durchgeführt; Wiederanlaufprüfung oder Abschluss fehlgeschlagen. Wartung bleibt aktiv."),{status:503,maintenanceRequired:true});
    }
    completed=true;
    return {ok:true,target,role,activationRequired:false};
  }catch(e){
    failed=true;maintenance=!!e.maintenanceRequired;
    technicalLog("restore",maintenance?"recovery-required":"failed",{phase,role,target,durationMs:Date.now()-started,...technicalErrorFields(e)});
    if(e.status)throw e;
    throw Object.assign(new Error("PostgreSQL-Rücksicherung fehlgeschlagen. Dump, Werkzeuge und Verbindung prüfen."),{status:500});
  }finally{
    try{
      try{if(client)await client.end().catch(()=>{});if(dir&&!maintenance)await fs.rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
      finally{try{if(entered&&!maintenance)await quiesce.leave();}finally{busy=maintenance;}}
    }catch(e){technicalLog("restore","failed",{phase:"cleanup",...technicalErrorFields(e)});throw e;}
    if(completed&&!failed)technicalLog("restore","completed",{role,target,durationMs:Date.now()-started});
  }
}


export function systemRestoreRoles(type){
  if(type==="system")return ["core","config"];
  if(type==="full")return ["core","config","geo"];
  throw Object.assign(Error("System- oder Vollpaket erforderlich"),{status:400});
}

// A coordinated system restore is a single maintenance operation. Unlike
// the independent typed restore, it retains all included original DBs (closed) and
// previous mutable file bytes until the joint verification has succeeded.
export async function restoreSystemPackageUpload(stream,{contentLength,sha256,trusted=false,quiesce,journal,dataDir,env=process.env}={}){
  const fail=(message,status=409)=>Object.assign(Error(message),{status});
  if(busy||quiesce?.active)throw fail("Eine Datenbankoperation läuft bereits");
  if(trusted!==true||typeof sha256!=="string"||!/^[a-f0-9]{64}$/.test(sha256))throw fail("Vertrauensbestätigung und unabhängige SHA-256 erforderlich",400);
  if(!dataDir||!quiesce||typeof journal!=="function")throw fail("Koordinierte Restore-Wartung nicht eingerichtet",503);
  const limit=Number(env.EINFO_DB_RESTORE_MAX_BYTES||20*1024**3);
  if(!Number.isSafeInteger(limit)||limit<1||contentLength!=null&&(!Number.isSafeInteger(contentLength)||contentLength<1||contentLength>limit))throw fail("Ungültige oder zu große Paketdatei",413);
  const idle=async()=>{if((await readStabStatus(dataDir)).active!==false)throw fail("Rücksicherung nur außerhalb aktiver Stabsarbeit");};
  const base=path.resolve(dataDir),root=path.join(base,"backups","restore-staging");
  busy=true;
  let dir,staged,entered=false,marker=false,unsafe=false;
  let record, failedRole;
  let failurePhase="upload";
  const save=async phase=>{record.phase=phase;failurePhase=phase;await journal(structuredClone(record));};
  const connect=(config,database)=>databaseClient(config,database,3600000);
  try{
    await idle();
    const targets=readDatabaseBootstrap(env);
    await fs.mkdir(root,{recursive:true,mode:0o700});
    const rootStat=await fs.lstat(root);
    if(!rootStat.isDirectory()||rootStat.isSymbolicLink()||(rootStat.mode&0o077))throw fail("Geschützter Restore-Speicher fehlt",507);
    const space=async(required=512*1024**2)=>{
      const disk=await fs.statfs(root);
      if([0x01021994,0x858458f6].includes(Number(disk.type)>>>0)||Number(disk.bavail)*Number(disk.bsize)<required)throw fail("Geschützter persistenter Restore-Speicher fehlt",507);
    };
    await space((contentLength||0)+512*1024**2);
    dir=await fs.mkdtemp(path.join(root,"system-"));
    const file=path.join(dir,"upload.tar");
    let bytes=0,checked=0;
    await pipeline(stream,new Transform({transform(chunk,_enc,cb){
      bytes+=chunk.length;
      if(bytes>limit)return cb(fail("Systempaket zu groß",413));
      if(bytes-checked>=16*1024**2){checked=bytes;space().then(()=>cb(null,chunk),cb);}
      else cb(null,chunk);
    }}),createWriteStream(file,{flags:"wx",mode:0o600}));
    if(!bytes||(contentLength!=null&&bytes!==contentLength))throw fail("Systempaket leer oder unvollständig",400);
    staged=await stageVerifiedSystemPackage({file,sha256,stagingRoot:dir,installationId:targets.core.installationId});
    const roles=systemRestoreRoles(staged.manifest.type);
    failurePhase="validation";
    const authorized=Object.fromEntries(roles.map(role=>[role,resolveTypedRestore(role,targets[role].database,env)]));
    // Validate every included dump archive and tool before entering maintenance.
    for(const role of roles){
      failedRole=role;
      const {cfg}=authorized[role],client=databaseClient(cfg,cfg.database);
      try{await client.connect();await verifyDatabaseIdentity(client,cfg);await verifyTools(client,databaseEnv(cfg),true);}
      finally{await client.end().catch(()=>{});}
      const toc=(await execFileAsync(executable("pg_restore"),["--list",staged.databases[role]],{env:databaseEnv(cfg),timeout:60000,maxBuffer:64*1024**2})).stdout;
      assertSupportedArchive(toc);
      if(!/^\s*\d+;\s+\d+\s+\d+\s+TABLE DATA einfo_meta database_identity /m.test(toc))throw fail("Kein vollständiger EINFO-Datenbankdump",400);
    }
    failedRole=undefined;
    failurePhase="maintenance";
    await idle();
    await quiesce.enter();entered=true;
    await idle();
    const workDir=path.join(dir,"file-work");
    const files=await prepareSystemPackageFiles({dataDir:base,filesRoot:staged.filesRoot,workDir});
    record={format:1,kind:"system-package",installationId:targets.core.installationId,sha256,workDir,roles:{},opened:[],discarded:[]};
    marker=true;await save("prepared");
    // From here on every failure is fail-closed, including a crash between
    // filesystem and SQL operations. The last recorded OIDs and original
    // file copies are preserved for an operator. Never clear/restart blindly.
    const replacements={};
    for(const role of roles){
      failedRole=role;
      const roleDir=path.join(dir,role);
      await fs.mkdir(roleDir,{mode:0o700});
      replacements[role]=await replaceAuthorized({authorized:authorized[role],file:staged.databases[role],dir:roleDir,connect,system:true,dataDir:staged.filesRoot,
        journal:async value=>{record.roles[role]=value;await save("swap-"+role);}});
    }
    failedRole=undefined;
    await save("file-publication");
    await files.publish();
    for(const role of roles){
      failedRole=role;
      await save("open-"+role);
      await finishAuthorized(authorized[role],replacements[role],connect,"open");
      record.opened.push(role);await save("opened-"+role);
    }
    failurePhase="verification";
    for(const role of DATABASE_ROLES){
      failedRole=role;
      const cfg=targets[role],client=databaseClient(cfg,cfg.database);
      try{
        await client.connect();await verifyDatabaseIdentity(client,cfg);
        if(roles.includes(role))for(const query of payloadValidationQueries(role)){
          const result=await client.query(query+" LIMIT 1000001");
          if(result.rowCount>1000000)throw fail("Dateireferenz-Manifest zu groß",503);
          await verifyPayloadRows({dataDir:base,role,rows:result.rows});
        }
      }finally{await client.end().catch(()=>{});}
    }
    failedRole=undefined;
    await save("verified");
    await quiesce.verify?.("config");
    for(const role of roles){
      failedRole=role;
      await save("discard-"+role);
      await finishAuthorized(authorized[role],replacements[role],connect,"discard");
      record.discarded.push(role);await save("discarded-"+role);
    }
    failedRole=undefined;
    failurePhase="resume";
    await quiesce.leave(async()=>{await journal(null);marker=false;});entered=false;
    return {ok:true,target:"einfo_system",role:"system",restoredRoles:roles,restoredFiles:files.count,activationRequired:false,reauthRequired:true};
  }catch(error){
    unsafe=marker||!!error.maintenanceRequired;
    // Only fixed phase and role identifiers, never journal paths or SQL.
    technicalLog("restore","failed",{phase:failurePhase.replace(/-(core|config|geo)$/,""),role:failedRole||"system",...technicalErrorFields(error),maintenanceRequired:unsafe});
    if(unsafe)throw Object.assign(Error("Systempaket-Rücksicherung unterbrochen. Wartung bleibt aktiv; bisherige Daten und Wiederaufnahmeprotokoll prüfen."),{status:503,maintenanceRequired:true});
    if(error.status)throw error;
    throw fail("Systempaket-Rücksicherung fehlgeschlagen; Paket, Speicherplatz und Restore-Operator prüfen",400);
  }finally{
    try{
      if(!unsafe){
        if(dir)await fs.rm(dir,{recursive:true,force:true}).catch(()=>{});
        if(entered)await quiesce.leave();
      }
    }finally{busy=unsafe;}
  }
}
