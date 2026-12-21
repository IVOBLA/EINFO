// Root stages this command for postgres peer authentication. No runtime
// password or raw database exception is emitted to logs or command arguments.
import pg from "pg";
import {readDatabaseBootstrap,verifyDatabaseIdentity} from "../db/registry.mjs";
import {changeBenchmarkInstallation} from "../../modules/ki-benchmark/lifecycle.mjs";
import {inspectRecovery,recoverBenchmark} from "../../modules/ki-benchmark/recovery.mjs";
import {verifyNoDatabaseSessions,verifyReleasedDatabases} from "../../modules/ki-benchmark/installerGate.mjs";
import {changeExecutionGrant,readExecutionGrant} from "../../modules/ki-benchmark/executionGrant.mjs";
import {hostChecks,sqlChecks,report} from "../../modules/ki-benchmark/preflight.mjs";
let core,config,geo;
try{
  const action=process.argv[2];
  if(!["install","remove","inspect","recover","enable","disable","preflight"].includes(action))throw Error("Ungültige Modulaktion");
  let input="";
  for await(const chunk of process.stdin){input+=chunk;if(input.length>32768)throw Error("Bootstrap zu groß");}
  const targets=readDatabaseBootstrap(JSON.parse(input),["core","config","geo"]);
  for(const role of ["core","config","geo"]){
    const t=targets[role];
    if(t.host!=="127.0.0.1"||t.port!==5432||t.sslMode!=="disabled"||t.user!=="einfo_"+role+"_runtime")throw Error("Modul unterstützt nur eindeutig lokale Installation");
  }
  const connect=async target=>{
    const db=new pg.Client({host:"/var/run/postgresql",port:5432,user:"postgres",database:target.database,connectionTimeoutMillis:5000,statement_timeout:5000});
    try{await db.connect();await verifyDatabaseIdentity(db,target);return db;}
    catch(error){await db.end().catch(()=>{});throw error;}
  };
  core=await connect(targets.core);
  config=await connect(targets.config);
  geo=await connect(targets.geo);
  const clients={core,config,geo};
  const verified=()=>verifyNoDatabaseSessions(clients);
  if(action==="preflight"){
    // Read-only measurement-window check (3.7). Facts about the running
    // server process are read by root in install.sh and passed as arguments.
    const [mainPid,benchmarkFlag,externalWriters,llmBaseUrl,installDir]=process.argv.slice(3);
    const result=report([...await hostChecks({facts:{mainPid,benchmarkFlag,externalWriters,llmBaseUrl},installDir}),...await sqlChecks(clients)]);
    process.stdout.write(JSON.stringify(result,null,2)+"\n");
    if(!result.ready)process.exitCode=2;
  }else if(action==="inspect"){
    // Read-only: recovery marker plus the execution grant and its last change.
    const execution=await readExecutionGrant(config);
    let recovery;
    try{recovery=await inspectRecovery(clients);}
    catch(error){process.stdout.write(JSON.stringify({execution})+"\n");throw error;}
    process.stdout.write(JSON.stringify({...recovery,execution})+"\n");
  }else if(action==="enable"||action==="disable"){
    const [user,host]=process.argv.slice(3);
    const enabled=action==="enable";
    if(enabled)await verifyReleasedDatabases(clients);
    const result=await changeExecutionGrant({core,config,enabled,operator:{user,host},verifyStopped:verified});
    process.stdout.write(JSON.stringify({...result,execution:await readExecutionGrant(config)})+"\n");
  }else if(action==="recover"){
    const [runId,leaseId,...approved]=process.argv.slice(3);
    const result=await recoverBenchmark({...clients,runId,leaseId,approved});
    process.stdout.write(JSON.stringify(result)+"\n");
  }else{
    await verifyReleasedDatabases(clients);
    const result=await changeBenchmarkInstallation({core,config,action,verifyStopped:verified});
    if(!await verified())throw Error("Datenbanksitzungen während Moduländerung erkannt");
    if(result.current.partial||result.current.installed!==(action==="install"))throw Error("Modulzustand nicht bestätigt");
    process.stdout.write(JSON.stringify(result.current)+"\n");
  }
}catch{
  console.error("KI-Benchmark: SQL-Lifecycle verweigert oder fehlgeschlagen. Datenbankidentität, Stillstand, Wartungsmarker, Prüfsummen, Modellbelegung und Modulstatus prüfen.");
  process.exitCode=1;
}finally{await geo?.end();await config?.end();await core?.end();}
