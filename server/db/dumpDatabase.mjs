// Runs only in a low-priority backup worker, never on the application pool.
import fs from "node:fs/promises";
import {createReadStream} from "node:fs";
import {createHash} from "node:crypto";
import {spawn,execFile} from "node:child_process";
import {promisify} from "node:util";
import path from "node:path";
import os from "node:os";
import pg from "pg";
import {verifyDatabaseIdentity} from "./registry.mjs";
import {workerDatabaseTarget} from "./backupTargets.mjs";
import {checkBackupPressure,isOperationalBackupTarget,mailBackupEpoch} from "../services/backupPressure.mjs";
import {readBackupStabStatus as readStabStatus} from "../services/backupPressure.mjs";
const exec=promisify(execFile);
const TMPFS=0x01021994,RAMFS=0x858458f6;
const limit=(env,key,fallback,min,max)=>{
  const number=Number(env[key]??fallback);
  if(!Number.isSafeInteger(number)||number<min||number>max)throw new Error("Ungültiges Backup-Limit");
  return number;
};
const tool=(name,env)=>env.EINFO_PG_BIN_DIR?path.join(path.resolve(env.EINFO_PG_BIN_DIR),name+(process.platform==="win32"?".exe":"")):name;
function toolMajor(version){return Number(/\(PostgreSQL\)\s+(\d+)/.exec(version)?.[1]);}
async function ensureSpace(dir,reserve){
  const s=await fs.statfs(dir);
  const type=Number(s.type)>>>0;
  if(type===TMPFS||type===RAMFS)throw new Error("Backups dürfen nicht auf einem RAM-Dateisystem gespeichert werden");
  if(Number(s.bavail)*Number(s.bsize)<reserve)throw new Error("Backup-Speicherreserve unterschritten");
}
export async function assertBackupIdle(dataDir){
  if((await readStabStatus(dataDir)).active!==false)
    throw Object.assign(new Error("Sicherung verschoben: Stabsbetrieb hat Vorrang"),{code:"EINFO_BACKUP_DEFERRED",status:409});
}
export async function dumpDatabase({target,kind,dataDir,directory,excludeMailPayloads=false,env=process.env}){
  const cfg=workerDatabaseTarget(target,kind,env);
  const dir=path.resolve(directory);
  const reserve=limit(env,"EINFO_BACKUP_RESERVE_BYTES",512*1024**2,64*1024**2,Number.MAX_SAFE_INTEGER);
  const maxBytes=limit(env,"EINFO_BACKUP_MAX_BYTES",20*1024**3,1024,Number.MAX_SAFE_INTEGER);
  const timeout=limit(env,"EINFO_BACKUP_TIMEOUT_MS",3600000,1000,3600000);
  const staged=path.join(dir,"database.part");
  const output=path.join(dir,"database.dump");
  const manifestFile=path.join(dir,"manifest.json");
  let epoch=null;
  let startedAt, schemaVersion, databaseBytes, stagedCreated=false, published=false, manifestCreated=false;
  let deadline=Date.now()+timeout;
  const pgEnv={...Object.fromEntries(["PATH","SystemRoot","WINDIR"].filter(k=>env[k]!==undefined).map(k=>[k,env[k]])),
    PGPASSWORD:cfg.password,PGPASSFILE:os.devNull,PGCONNECT_TIMEOUT:"5",PGSSLMODE:cfg.sslMode==="disabled"?"disable":"verify-full"};
  const guard=async()=>{
    if(Date.now()>deadline)throw new Error("Backup-Zeitlimit überschritten");
    if(process.send && !process.connected)throw new Error("Backup-Auftrag wurde unterbrochen");
    // Operative Core-Sicherung: kein Verschieben wegen Stab/Last (nur niedrige Priorität).
    if(!isOperationalBackupTarget(target)){
      await checkBackupPressure(dataDir);
      await assertBackupIdle(dataDir);
    }
    if(epoch!==null&&mailBackupEpoch(await readStabStatus(dataDir))!==epoch)
      throw Object.assign(Error("Stabsstatus während der Sicherung geändert"),{code:"EINFO_MAIL_BACKUP_RETRY"});
    await ensureSpace(dir,reserve);
    const st=await fs.stat(staged).catch(e=>e.code==="ENOENT"?null:Promise.reject(e));
    if(st&&st.size>maxBytes)throw new Error("Backup-Größenlimit überschritten");
  };
  try{
    await guard();
    const client=new pg.Client({host:cfg.host,port:cfg.port,database:cfg.database,user:cfg.user,password:cfg.password,
      ssl:cfg.sslMode==="disabled"?false:{rejectUnauthorized:true},connectionTimeoutMillis:5000,query_timeout:5000});
    try{
      await client.connect();
      schemaVersion=await verifyDatabaseIdentity(client,cfg);
      if(kind==="manual"&&!cfg.partial){
        const {rows}=await client.query("SELECT pg_database_size(current_database()) AS bytes");
        const bytes=Number(rows[0]?.bytes);
        if(Number.isSafeInteger(bytes)&&bytes>0)databaseBytes=bytes;
      }
      const load=(await client.query("SELECT sum(numbackends)::int AS n FROM pg_stat_database")).rows[0]?.n;
      if(load>Number(env.EINFO_BACKUP_MAX_DB_CONNECTIONS||80))throw Object.assign(Error("DB-Verbindungen ausgelastet"),{code:"EINFO_BACKUP_DEFERRED",status:409});
      const serverMajor=Math.floor(Number((await client.query("SHOW server_version_num")).rows[0]?.server_version_num)/10000);
      for(const command of ["pg_dump","pg_restore"]){
        const {stdout}=await exec(tool(command,env),["--version"],{env:pgEnv,maxBuffer:8192,timeout:5000});
        if(toolMajor(stdout)!==serverMajor)throw new Error("PostgreSQL-Client und Server müssen dieselbe Hauptversion haben");
      }
    }finally{await client.end();}
    for(const file of [output,manifestFile]){
      if(await fs.lstat(file).catch(e=>e.code==="ENOENT"?null:Promise.reject(e)))throw new Error("Backup-Ziel existiert bereits");
    }
    await fs.writeFile(staged,"",{flag:"wx",mode:0o600});
    stagedCreated=true;
    await guard();
    startedAt=new Date().toISOString();
    const args=["--no-password","--host",cfg.host,"--port",String(cfg.port),"--username",cfg.user,"--dbname",cfg.database,
      "--format=custom","--compress=1","--lock-wait-timeout=1000","--file",staged];
    if(cfg.partial)args.push("--table=einfo_local.web_places");
    const run=async(command,args)=>{
      const child=spawn(tool(command,env),args,{env:pgEnv,shell:false,stdio:"ignore",windowsHide:true});
      let rejected,checking=false;
      const abort=error=>{rejected=error;child.kill("SIGKILL");};
      const timer=setTimeout(()=>abort(new Error("Backup-Zeitlimit überschritten")),timeout);
      const monitor=setInterval(async()=>{
        if(checking)return;checking=true;
        try{await guard();}catch(error){abort(error);}finally{checking=false;}
      },1000);
      try{
        await new Promise((resolve,reject)=>{
          child.once("error",()=>reject(new Error("PostgreSQL-Werkzeug nicht verfügbar")));
          child.once("close",code=>rejected?reject(rejected):code===0?resolve():reject(new Error("PostgreSQL-Sicherung fehlgeschlagen")));
        });
      }finally{clearTimeout(timer);clearInterval(monitor);}
    };
    const createDump=async()=>{
      await run("pg_dump",target==="core"&&epoch===null?[
        ...args,
        "--exclude-table-data=public.mailbox_attachments",
        "--exclude-table-data=public.mail_inbox_payloads",
        "--exclude-table-data=public.mail_filed_payloads",
      ]:args);
      await guard();
      await run("pg_restore",["--list",staged]);
      const {size}=await fs.stat(staged);
      if(size<5||size>maxBytes)throw new Error("Ungültige Sicherungsgröße");
      const hash=createHash("sha256");
      let checkedAt=0;
      for await(const chunk of createReadStream(staged)){if(Date.now()-checkedAt>=1000){await guard();checkedAt=Date.now();}hash.update(chunk);}
      const manifest={format:1,target,role:cfg.role,database:cfg.database,installationId:cfg.installationId,
        schemaVersion,architectureVersion:1,kind,...(databaseBytes?{databaseBytes}:{}),scope:cfg.partial?"confirmed-webplaces-only":"database-only",
        ...(target==="core"?{mailAttachments:epoch===null?"excluded":"included",...(epoch!==null?{mailBackupEpoch:epoch}:{})}:{}),
        startedAt,completedAt:new Date().toISOString(),bytes:size,sha256:hash.digest("hex")};
      await guard();
      return manifest;
    };
    if(target==="core"&&!excludeMailPayloads)epoch=mailBackupEpoch(await readStabStatus(dataDir));
    let manifest;
    try{manifest=await createDump();}
    catch(error){
      if(error.code!=="EINFO_MAIL_BACKUP_RETRY")throw error;
      epoch=null;
      deadline=Date.now()+timeout;
      startedAt=new Date().toISOString();
      await fs.truncate(staged,0);
      manifest=await createDump();
    }
    await fs.link(staged,output);
    published=true;
    await fs.unlink(staged);
    stagedCreated=false;
    await fs.writeFile(manifestFile,JSON.stringify(manifest,null,2),{flag:"wx",mode:0o600});
    manifestCreated=true;
    return manifest;
  }catch(error){
    if(stagedCreated)await fs.rm(staged,{force:true});
    if(published)await fs.rm(output,{force:true});
    if(manifestCreated)await fs.rm(manifestFile,{force:true});
    throw error;
  }
}
