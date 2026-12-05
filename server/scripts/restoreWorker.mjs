// Runs only behind the root-installed, application-group Unix socket.
// The postgres OS login uses peer authentication; no superuser secret is
// stored in or sent to the web process. Fixed local database names only.
import net from "node:net";
import {randomBytes,timingSafeEqual} from "node:crypto";
import {constants,realpathSync} from "node:fs";
import {setTimeout as delay} from "node:timers/promises";
import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {resolveTypedRestore} from "../db/restoreTargets.mjs";
import {readDatabaseBootstrap,verifyDatabaseIdentity} from "../db/registry.mjs";
import {replaceDatabase,finishRetainedReplacement,assertSupportedArchive} from "../services/postgresRestoreSwap.js";
import {databaseClient,databaseEnv,verifyTools,restoreSql,run,executable,execFileAsync,INACTIVE_CORE_PACKAGE_SQL} from "../services/postgresRestoreTools.mjs";
import {readPayloadManifest} from "../services/restorePayloadValidation.mjs";
import {createRestoreChannel,validateWorkerRequest} from "../services/restoreWorkerProtocol.mjs";
import {technicalLog,technicalErrorFields} from "../utils/technicalLogger.mjs";

const fail=(message,status=409)=>Object.assign(Error(message),{status});
const localOperator=cfg=>({...cfg,host:"/var/run/postgresql",sslMode:"disabled",user:"postgres",password:undefined});
const connect=(config,database)=>databaseClient(config,database,3600000);
function operatorFor(cfg,env){
  const prefix="EINFO_DB_RESTORE_"+cfg.role.toUpperCase()+"_";
  if(Object.keys(env).some(key=>key.startsWith(prefix)))return resolveTypedRestore(cfg.role,cfg.database,{...env,EINFO_DB_RESTORE_SOCKET:undefined}).operator;
  return localOperator(cfg);
}
async function withClient(cfg,database,fn){
  const client=databaseClient(cfg,database);
  let pid;
  try{await client.connect();pid=client.processID;return await fn(client);}
  finally{
    await client.end().catch(()=>{});
    if(database!=="postgres"&&Number.isInteger(pid)){
      // Wait only for this worker's own already closed validation session.
      // Foreign client connections still reject before the freeze.
      const observer=databaseClient(localOperator(cfg),"postgres");
      try{
        await observer.connect();
        const deadline=Date.now()+1500;
        for(;;){
          const r=await observer.query("SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE pid=$1 AND datname=$2) AS present",[pid,database]);
          if(!r.rows[0]?.present)break;
          if(Date.now()>=deadline)throw fail("Eigene Restore-Prüfverbindung noch aktiv");
          await delay(50);
        }
      }finally{await observer.end().catch(()=>{});}
    }
  }
}
async function checkIdle(operator,request){
  if(request.system&&request.role!=="core"){
    // In a coordinated restore, Core must already be retained and closed;
    // the coordinator will open all names only after all swaps succeed.
    await withClient(operator,"postgres",async client=>{
      const r=await client.query("SELECT datallowconn FROM pg_database WHERE datname=$1",["einfo_core"]);
      if(r.rows[0]?.datallowconn!==false)throw fail("Core ist nicht in koordinierter Restore-Wartung");
    });
  }else await withClient(operator,"einfo_core",async client=>{
    const r=await client.query("SELECT active FROM public.scenario_state WHERE singleton");
    if(r.rows.length!==1||r.rows[0].active!==false)throw fail("Aktive Stabsarbeit");
  });
}
export async function serveRestoreWorker(socket,{env=process.env,root="/var/lib/einfo-restore"}={}){
  socket.on("error",()=>{});
  socket.setTimeout(3700000,()=>socket.destroy());
  const channel=createRestoreChannel(socket);
  let dir,role,seq=0,phase="validation",retained=false;
  const event=async(event,value)=>{
    const n=++seq;
    await channel.send({event,seq:n,value});
    const ack=await channel.read();
    if(ack?.ack!==n||ack.ok!==true)throw fail("Restore-Worker-Bestätigung fehlt");
  };
  try{
    const limit=Number(env.EINFO_DB_RESTORE_MAX_BYTES||20*1024**3);
    if(!Number.isSafeInteger(limit)||limit<5)throw fail("Ungültiges Restore-Limit",503);
    const request=validateWorkerRequest(await channel.read(),limit);
    phase="worker-bootstrap";
    const targets=readDatabaseBootstrap(env);
    if(!["127.0.0.1","localhost","::1"].includes(targets.core.host)||targets.core.sslMode!=="disabled")throw fail("Nur lokaler PostgreSQL-Cluster",503);
    if(request.operation==="status"){
      phase="worker-status";
      for(const cfg of Object.values(targets))await withClient(operatorFor(cfg,env),"postgres",async client=>{
        const result=await client.query("SELECT (r.rolsuper OR (r.rolcreatedb AND pg_has_role(current_user,pg_get_userbyid(d.datdba),'USAGE'))) AS allowed, r.rolsuper FROM pg_roles r CROSS JOIN pg_database d WHERE r.rolname=current_user AND d.datname=$1",[cfg.database]);
        if(result.rows[0]?.allowed!==true||(cfg.role==="geo"&&result.rows[0]?.rolsuper!==true))throw fail("Lokaler Restore-Worker nicht autorisiert",503);
      });
      await channel.send({event:"result",value:{ready:true}});return;
    }
    role=request.role;
    const cfg=targets[role],operator=operatorFor(cfg,env);
    if(request.installationId!==cfg.installationId)throw fail("Falsche Installationsidentität",400);
    const stat=await fs.lstat(root);
    if(!stat.isDirectory()||stat.isSymbolicLink()||(stat.mode&0o077)||stat.uid!==process.getuid())throw fail("Restore-Worker-Speicher ungeschützt",507);
    if(request.operation!=="replace"){
      // Names/OIDs alone are discoverable from pg_database. Require a
      // private, unguessable capability issued only after a retained swap.
      const capabilityFile=path.join(root,"retained-"+request.replacement.previous+".json");
      const fd=await fs.open(capabilityFile,constants.O_RDONLY|constants.O_NOFOLLOW);
      let saved;
      try{
        if((await fd.stat()).size>4096)throw fail("Ungültiger Wiederaufnahmebeleg",503);
        saved=JSON.parse(await fd.readFile("utf8"));
      }finally{await fd.close();}
      if(typeof saved.capability!=="string"||!/^[a-f0-9]{64}$/.test(saved.capability)||
         !timingSafeEqual(Buffer.from(saved.capability,"hex"),Buffer.from(request.capability,"hex"))||
         saved.installationId!==cfg.installationId||saved.role!==role||
         ["target","previous","staging","targetOid","stagingOid"].some(key=>saved.replacement[key]!==request.replacement[key]))
        throw fail("Ungültiger Wiederaufnahmebeleg",409);
      phase=request.operation==="open"?"open":"cleanup";
      await finishRetainedReplacement({cfg:operator,replacement:request.replacement,connect,action:request.operation});
      if(request.operation==="discard")await fs.unlink(capabilityFile).catch(()=>{});
      await channel.send({event:"result",value:{ok:true}});return;
    }
    const disk=await fs.statfs(root);
    if([0x01021994,0x858458f6].includes(Number(disk.type)>>>0)||Number(disk.bavail)*Number(disk.bsize)<request.bytes+512*1024**2)throw fail("Restore-Worker-Speicher unzureichend",507);
    dir=await fs.mkdtemp(path.join(root,"operation-"));
    const file=path.join(dir,"database.dump");
    phase="upload";
    await channel.receiveFile(file,request.bytes,async()=>{
      const free=await fs.statfs(root);
      if(Number(free.bavail)*Number(free.bsize)<512*1024**2)throw fail("Restore-Worker-Speicher unzureichend",507);
    });
    const fd=await fs.open(file,"r");
    try{const magic=Buffer.alloc(5);await fd.read(magic,0,5,0);if(magic.toString()!=="PGDMP")throw fail("Kein Custom-Dump",400);}
    finally{await fd.close();}
    phase="validation";
    await withClient(operator,cfg.database,async client=>{await verifyDatabaseIdentity(client,cfg);await verifyTools(client,databaseEnv(operator),true);});
    const toc=(await execFileAsync(executable("pg_restore"),["--list",file],{env:databaseEnv(operator),timeout:60000,maxBuffer:64*1024**2})).stdout;
    assertSupportedArchive(toc);
    if(!/^\s*\d+;\s+\d+\s+\d+\s+TABLE DATA einfo_meta database_identity /m.test(toc))throw fail("Kein EINFO-Dump",400);
    await checkIdle(localOperator(cfg),request);
    phase="restore";
    const result=await replaceDatabase({cfg:operator,expected:cfg,file,dir,env:databaseEnv(operator),run,connect,retainPrevious:true,
      journal:value=>event("journal",value),
      restoreSql:(config,database,sql,pgEnv,freeze,validation)=>restoreSql(config,database,sql,pgEnv,freeze,
        validation+(request.system&&role==="core"?INACTIVE_CORE_PACKAGE_SQL:""),
        {role,verifyManifest:async options=>{
          let batch=[];
          for await(const row of readPayloadManifest(options)){
            batch.push(row);
            if(batch.length===256){await event("refs",batch);batch=[];}
          }
          if(batch.length)await event("refs",batch);
        }})});
    retained=true;
    const capability=randomBytes(32).toString("hex");
    const capabilityFile=path.join(root,"retained-"+result.previous+".json");
    const capFd=await fs.open(capabilityFile,"wx",0o600);
    try{await capFd.writeFile(JSON.stringify({capability,role,installationId:cfg.installationId,replacement:result}));await capFd.sync();}
    finally{await capFd.close();}
    await channel.send({event:"result",value:{...result,capability}});
  }catch(error){
    const fields=technicalErrorFields(error);
    technicalLog("restore","failed",{phase,role,...fields});
    // Journald is available even when a protected StateDirectory cannot be
    // created. Only fixed phase/role and allowlisted error metadata.
    console.error("[restore-worker]",JSON.stringify({phase,role,...fields}));
    try{await channel.send({event:"error",status:error.status||503,maintenanceRequired:retained||error.maintenanceRequired===true});}catch{}
  }finally{
    if(dir)await fs.rm(dir,{recursive:true,force:true}).catch(()=>{});
    socket.end();
  }
}
// Node resolves import.meta.url through the root-owned current symlink, but
// preserves the invoked path in argv[1]. Compare canonical entrypoints.
if(process.argv[1]&&realpathSync(process.argv[1])===fileURLToPath(import.meta.url)){
  // systemd Accept=yes supplies the connected socket on fd 0. No shell,
  // caller-controlled paths, command strings or arbitrary SQL RPC.
  const socket=new net.Socket({fd:0,readable:true,writable:true});
  await serveRestoreWorker(socket);
}
