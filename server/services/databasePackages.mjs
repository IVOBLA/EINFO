// A cross-database package is never a simultaneous snapshot merely because
// each pg_dump is MVCC-consistent. Manual packages require a separately
// confirmed, idle maintenance window.
import pg from "pg";
import fs from "node:fs/promises";
import path from "node:path";
import {randomUUID} from "node:crypto";
import {execFile} from "node:child_process";
import {fileURLToPath} from "node:url";
import {promisify} from "node:util";
import {recoveryBootstrapBinding} from "../db/recoveryBootstrapBinding.mjs";
import {backupDatabaseTarget} from "../db/backupTargets.mjs";
import {launchDatabaseDump} from "./databaseBackupJobs.mjs";
import {stageFileBackup,requireIdle} from "./fileBackupProcess.mjs";
import {payloadValidationQueries,verifyPayloadRows} from "./restorePayloadValidation.mjs";
import {writeFileAtomic} from "../utils/atomicFile.mjs";
const run=promisify(execFile);
const repoRoot=fileURLToPath(new URL("../../",import.meta.url));
async function softwareVersion(){
  // Standalone builds (without Git metadata) can still make a restorable package.
  const hasGit=await fs.lstat(path.join(repoRoot,".git")).then(()=>true,error=>{
    if(error.code==="ENOENT")return false;
    throw error;
  });
  if(!hasGit)return undefined;
  const git=async args=>(await run("git",args,{cwd:repoRoot,timeout:5000,maxBuffer:8192})).stdout.trim();
  const gitCommit=await git(["rev-parse","HEAD"]);
  const version=await git(["describe","--tags","--always","--match","ESASV*","--match","ELIS_*",gitCommit]);
  return {version,gitCommit};
}
const TYPES=Object.freeze({operational:["core"],system:["core","config"],full:["core","config","geo"]});
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fail=(message,status=409)=>Object.assign(new Error(message),{status});
async function background(command,args){
  const linux=process.platform==="linux";
  return run(linux?"ionice":command,linux?["-c","3","nice","-n","15",command,...args]:args,{timeout:3600000,maxBuffer:8192,
    env:Object.fromEntries(["PATH","HOME","SystemRoot","WINDIR"].filter(k=>process.env[k]).map(k=>[k,process.env[k]]))});
}
const checksum=async file=>(await background("sha256sum",["--",file])).stdout.split(/\s+/)[0];
async function assertNoWriters(cfg){
  const db=new pg.Client({host:cfg.host,port:cfg.port,database:cfg.database,user:cfg.user,password:cfg.password,ssl:cfg.sslMode==="disabled"?false:{rejectUnauthorized:true},connectionTimeoutMillis:5000,query_timeout:5000});
  try{await db.connect();const r=await db.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname IN ('einfo_core','einfo_config','einfo_geo') AND backend_type='client backend' AND pid<>pg_backend_pid()");
    if(r.rows[0]?.n!==0)throw fail("Paket verschoben: externe Datenbankverbindungen vorhanden");
  }finally{await db.end();}
}
export async function verifyPackageReferences(cfg,fileStage){
  const queries=payloadValidationQueries(cfg.target);
  if(!queries.length)return;
  const db=new pg.Client({host:cfg.host,port:cfg.port,database:cfg.database,user:cfg.user,password:cfg.password,ssl:cfg.sslMode==="disabled"?false:{rejectUnauthorized:true},connectionTimeoutMillis:5000,query_timeout:30000});
  try{
    await db.connect();
    await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    for(const query of queries){
      const result=await db.query(query+" LIMIT 1000001");
      if(result.rowCount>1000000)throw fail("Dateireferenz-Manifest zu groß",503);
      await verifyPayloadRows({dataDir:fileStage,role:cfg.target,rows:result.rows});
    }
    await db.query("COMMIT");
  }finally{await db.end();}
}
export function createDatabasePackages({dataDir,reserve,quiesce,env=process.env,runDump=launchDatabaseDump,audit}){
  const DATA=path.resolve(dataDir),root=path.join(DATA,"backups","packages"),active=new Set(),transfers=new Set();
  const dir=id=>{if(!ID.test(id||""))throw fail("Ungültige Paket-ID",400);return path.join(root,id);};
  async function ensureRoot(checkSpace=false){
    await fs.mkdir(root,{recursive:true,mode:0o700});
    const st=await fs.lstat(root),disk=await fs.statfs(root);
    if(st.isSymbolicLink()||!st.isDirectory()||(st.mode&0o077)||[0x01021994,0x858458f6].includes(Number(disk.type)>>>0)||(checkSpace&&Number(disk.bavail)*Number(disk.bsize)<512*1024**2))
      throw Object.assign(fail("Geschützter persistenter Paketspeicher fehlt",503),{reason:"package-storage"});
  }
  const save=(id,obj)=>writeFileAtomic(path.join(dir(id),"job.json"),JSON.stringify(obj,null,2),"utf8",{mode:0o600});
  async function read(id){
    const value=JSON.parse(await fs.readFile(path.join(dir(id),"job.json"),"utf8"));
    if(value.id!==id)throw fail("Paketidentität ungültig");
    if(value.status==="running"&&!active.has(id))return {...value,status:"interrupted"};
    if(value.external?.status==="running"&&!transfers.has(id))return {...value,external:{...value.external,status:"interrupted"}};
    return value;
  }
  async function list(){await ensureRoot();return (await Promise.all((await fs.readdir(root)).filter(n=>ID.test(n)).map(n=>read(n).catch(()=>null)))).filter(Boolean).sort((a,b)=>b.startedAt.localeCompare(a.startedAt));}
  async function protectedEnvelope(){
    const envelope=env.EINFO_BACKUP_BOOTSTRAP_ENVELOPE;
    const st=typeof envelope==="string"&&path.isAbsolute(envelope)?await fs.lstat(envelope).catch(()=>null):null;
    const safe=st?.isFile()&&!st.isSymbolicLink()&&!(st.mode&0o027)&&(process.platform!=="linux"||st.uid===0);
    return safe&&await fs.access(envelope).then(()=>true,()=>false)?envelope:null;
  }
  async function prerequisites(){
    const bootstrapReady=Boolean(await protectedEnvelope());
    return {maintenanceAvailable:!!quiesce&&!quiesce.active,bootstrapReady:!!bootstrapReady,
      inactiveStaff:await requireIdle(DATA).then(()=>true,()=>false)};
  }
  async function remove(id){
    const release=reserve();
    try{
      const job=await read(id);
      if(job.status==="running"||job.external?.status==="running")throw fail("Paketauftrag läuft");
      await fs.rm(dir(id),{recursive:true});
    }finally{release();}
  }
  async function start(type,confirmed,actor="scheduler",confirmWithoutBootstrap=false){
    if(!Object.hasOwn(TYPES,type)||confirmed!==true)throw fail("Pakettyp und Wartungsbestätigung erforderlich",400);
    if(!quiesce||quiesce.active)throw fail("Wartungskoordination nicht verfügbar");
    await requireIdle(DATA);
    const envelope=type==="operational"?null:await protectedEnvelope();
    if(!envelope&&type!=="operational"&&!(type==="full"&&confirmWithoutBootstrap===true))
      throw Object.assign(fail("Geschützter verschlüsselter Bootstrap fehlt",503),{reason:"bootstrap-missing"});
    const configs=TYPES[type].map(target=>backupDatabaseTarget(target,"manual",env));
    const software=await softwareVersion();
    const bootstrapBinding=type==="full"?recoveryBootstrapBinding(env):undefined;
    await ensureRoot(true);
    const release=reserve(),id=randomUUID();
    const job={id,type,status:"running",startedAt:new Date().toISOString()};
    try{
      await fs.mkdir(dir(id),{mode:0o700});
      active.add(id);await save(id,job);
      await audit?.event({id,action:"package",target:"system",actor,result:"start"});
      void (async()=>{
        let entered=false,part=path.join(dir(id),"package.part"),staging=path.join(dir(id),"payload");
        let final;
        try{
          await requireIdle(DATA);
          await quiesce.enter();entered=true;
          await requireIdle(DATA);
          await assertNoWriters(configs[0]);
          const at=new Date().toISOString();
          await fs.mkdir(staging,{mode:0o700});
          const items=[];
          for(const cfg of configs){
            const targetDir=path.join(staging,cfg.target);await fs.mkdir(targetDir,{mode:0o700});
            const manifest=await runDump({cfg,dataDir:DATA,dir:targetDir});items.push({type:"database",...manifest});
          }
          const fileStage=path.join(dir(id),"file-stage"),fileArchive=path.join(staging,"files.tar.gz");
          await fs.mkdir(fileStage,{mode:0o700});
          await stageFileBackup({dataDir:DATA,stage:fileStage,part:fileArchive,kind:"manual"});
          // No application writer can run during the maintenance window.
          // Verify the exact staged bytes against the SQL references, not
          // merely against the source directory or the tar file's own hash.
          for(const cfg of configs)await verifyPackageReferences(cfg,fileStage);
          items.push({type:"files",bytes:(await fs.stat(fileArchive)).size,sha256:await checksum(fileArchive)});
          if(envelope){
            const target=path.join(staging,"bootstrap.gpg");
            await fs.copyFile(envelope,target);await fs.chmod(target,0o600);
            items.push({type:"encrypted-bootstrap",bytes:(await fs.stat(target)).size,sha256:await checksum(target)});
          }
          await requireIdle(DATA);
          await assertNoWriters(configs[0]);
          const manifest={format:1,type,installationId:configs[0].installationId,
            scope:"application-quiesced-maintenance",snapshotWindowStartedAt:at,snapshotWindowEndedAt:new Date().toISOString(),
            geoIncluded:type==="full",bootstrapIncluded:Boolean(envelope),bootstrapBinding,software,items,warning:"Keine DB-übergreifende Transaktion; Anwendungsstand im bestätigten Wartungsfenster."};
          await fs.writeFile(path.join(staging,"package-manifest.json"),JSON.stringify(manifest,null,2),{mode:0o600});
          await background("tar",["-cf",part,"-C",staging,"."]);await fs.chmod(part,0o600);
          await background("tar",["-tf",part]);
          const bytes=(await fs.stat(part)).size,sha256=await checksum(part);
          await fs.rename(part,path.join(dir(id),"package.tar"));
          final={...job,status:"completed",bytes,sha256,manifest};
        }catch(error){
          final={...job,status:error.status===409?"deferred":"failed"};
        }finally{
          await fs.rm(part,{force:true}).catch(()=>{});await fs.rm(staging,{recursive:true,force:true}).catch(()=>{});
          await fs.rm(path.join(dir(id),"file-stage"),{recursive:true,force:true}).catch(()=>{});
          // A completed package is observable only after the application's
          // pools and maintenance gate have been restored, not merely after tar.
          try{
            if(entered)await quiesce.leave();
            if(quiesce.active)throw fail("Wartungsfreigabe fehlgeschlagen",503);
          }catch{final={...job,status:"failed"};}
          try{
            await save(id,{...final,completedAt:new Date().toISOString()});
            await audit?.event({id,action:"package",target:"system",actor,result:final.status});
          }finally{active.delete(id);release();}
        }
      })().catch(()=>{});
      return job;
    }catch(error){release();active.delete(id);throw error;}
  }
  async function openDownload(id){
    await requireIdle(DATA);
    const job=await read(id),file=path.join(dir(id),"package.tar");
    if(job.status!=="completed"||(await fs.stat(file)).size!==job.bytes||await checksum(file)!==job.sha256)
      throw fail("Paket nicht vollständig oder Prüfsumme ungültig");
    return {file,name:"einfo-"+job.type+"-"+id+".tar",sha256:job.sha256};
  }
  async function externalState(id,external){const item=await read(id);if(item.status!=="completed")throw fail("Paket nicht vollständig");if(external.status==="running")transfers.add(id);else transfers.delete(id);await save(id,{...item,external});}
  return {start,list,read,openDownload,externalState,prerequisites,remove};
}
