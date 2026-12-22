import {createOperationalEtbPublisher} from "../services/operationalEtbRepository.mjs";
import {createOperationalScenarios} from "../services/operationalScenarios.mjs";
import {createEtbService} from "../utils/einsatztagebuch.mjs";
// Disposable CI PostgreSQL only. Exercise server.js, not a test Express router.
import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID,createHash} from "node:crypto";
import {fork,spawn,execFileSync} from "node:child_process";
import {once} from "node:events";
import net from "node:net";
import {createServer as createHttpServer} from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {provisionDatabaseArchitecture} from "../db/provision.mjs";
import {DATABASE_ROLES,databaseName,createDatabaseRegistry,readDatabaseBootstrap} from "../db/registry.mjs";
import {createOperationalSimulationProbe} from "../services/operationalSimulationProbe.mjs";
import {FICTIONAL_BASE} from "../../modules/ki-benchmark/fictionalBase.mjs";
import {changeBenchmarkInstallation,inspectBenchmarkInstallation} from "../../modules/ki-benchmark/lifecycle.mjs";
import {createBenchmarkRepository} from "../../modules/ki-benchmark/repository.mjs";
import {createConfiguredRunPlanner} from "../../modules/ki-benchmark/runPlanning.mjs";
import {createBenchmarkManager} from "../../modules/ki-benchmark/manager.mjs";
import {checkExercise} from "../../modules/ki-benchmark/test/support/exerciseIntegration.mjs";
import {compareRun} from "../../modules/ki-benchmark/runComparison.mjs";
import {createBenchmarkProcessAdapter} from "../../modules/ki-benchmark/processAdapter.mjs";
import {createCoreSequenceProvider} from "../../modules/ki-benchmark/promptAdapter.mjs";
import {createExclusiveMaintenanceRepository} from "../services/exclusiveMaintenanceRepository.mjs";
import {createExclusiveMaintenance} from "../utils/exclusiveMaintenance.mjs";
import {createRestoreGate} from "../utils/restoreGate.mjs";
import {inspectRecovery,recoverBenchmark} from "../../modules/ki-benchmark/recovery.mjs";
import {verifyNoDatabaseSessions} from "../../modules/ki-benchmark/installerGate.mjs";
import {changeExecutionGrant,readExecutionGrant} from "../../modules/ki-benchmark/executionGrant.mjs";
import {sqlChecks} from "../../modules/ki-benchmark/preflight.mjs";
import {scopeHeader} from "../routes/operationalHttp.mjs";
import {stageVerifiedSystemPackage} from "../services/systemPackagePreflight.mjs";
import {restoredSchemaValidation} from "../db/restoreValidation.mjs";
import {payloadValidationQueries,verifyPayloadRows} from "../services/restorePayloadValidation.mjs";

// Exercise independent, unprivileged sessions. The second session does not
// share the first process's restore gate or maintenance state.
async function checkCoreWriteBarrier(first,second,owner){
  const guard=createExclusiveMaintenanceRepository({transaction:first.coreTransaction});
  const request={id:randomUUID(),leaseId:randomUUID(),actor:"ci",purpose:"ki-benchmark"};
  const write="UPDATE public.scenario_state SET changed_at=changed_at WHERE singleton";
  const original=async()=> (await owner.query("SELECT changed_at::text AS stamp FROM public.scenario_state WHERE singleton")).rows[0].stamp;
  const before=await original();
  await second.coreRollbackTransaction(async client=>{
    assert.equal((await client.query(write)).rowCount,1);
    // Admission cannot overtake an earlier writer, even in another process.
    await assert.rejects(guard.acquire(request),{code:"55P03"});
    assert.equal(await guard.read(),null);
  });
  await assert.rejects(second.coreTransaction(async client=>{
    await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    assert.equal((await client.query("SELECT active FROM public.scenario_state WHERE singleton")).rows[0].active,false);
    await guard.acquire(request);
    await client.query(write);
  }),{code:"40001"});
  assert.equal((await guard.read()).leaseId,request.leaseId);
  await assert.rejects(second.coreTransaction(client=>client.query(write)),{code:"55P03"});
  await assert.rejects(second.coreTransaction(client=>client.query("DELETE FROM public.protocol_actions WHERE false")),{code:"55P03"});
  await assert.rejects(second.coreTransaction(client=>client.query("UPDATE ai_memory.knowledge SET content=content WHERE false")),{code:"55P03"});
  await assert.rejects(second.coreTransaction(client=>client.query("UPDATE einfo_meta.maintenance_gate SET lease_id=NULL")),{code:"42501"});
  await assert.rejects(first.coreTransaction(async client=>{
    assert.equal(await guard.lockProbe(client,request.id,randomUUID()),false);
    assert.equal(await guard.lockMarker(client,request.id,request.leaseId),true);
    await client.query(write);
  }),{code:"55P03"});
  // Even a programming error using a committing transaction for a probe
  // cannot persist a change. The independent writer stays excluded.
  await assert.rejects(first.coreTransaction(async client=>{
    assert.equal(await guard.lockProbe(client,request.id,request.leaseId),true);
    assert.equal((await client.query("UPDATE public.scenario_state SET changed_at=changed_at+interval '1 day' WHERE singleton")).rowCount,1);
    await assert.rejects(second.coreTransaction(other=>other.query(write)),{code:"55P03"});
  }),{code:"23514",message:/zurückgerollt/});
  assert.equal(await original(),before);
  await first.coreRollbackTransaction(async client=>{
    assert.equal(await guard.lockProbe(client,request.id,request.leaseId),true);
    assert.equal((await client.query(write)).rowCount,1);
  });
  await assert.rejects(second.coreTransaction(client=>client.query(write)),{code:"55P03"});
  await guard.release(request.id,request.leaseId);
  await second.coreRollbackTransaction(async client=>assert.equal((await client.query(write)).rowCount,1));
  assert.equal(await original(),before);
}

async function checkOfflineRecovery({core,config,geo,connect}){
  const runId=randomUUID(),leaseId=randomUUID();
  let busy=true,queries=0;
  const server=createHttpServer((req,res)=>{
    queries++;
    if(req.url!=="/api/ps"||req.method!=="GET"){res.writeHead(400);res.end();return;}
    res.setHeader("Content-Type","application/json");
    res.end(JSON.stringify({models:busy?[{name:"ci",digest:"ci"}]:[]}));
  });
  await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
  const url="http://127.0.0.1:"+server.address().port;
  const serverFingerprint=createHash("sha256").update(url).digest("hex");
  const args={core,config,geo,runId,leaseId,approved:[url]};
  try{
    await core.query("INSERT INTO public.ki_benchmark_runs(id,status,plan,catalog_version,created_by) VALUES($1,'running',$2::jsonb,'ci','ci')",
      [runId,JSON.stringify([{model:{serverFingerprint}}])]);
    await core.query("INSERT INTO public.exclusive_maintenance(operation_id,lease_id,purpose,actor_id) VALUES($1,$2,'ki-benchmark','ci')",[runId,leaseId]);
    for(const db of [config,geo])
      assert.equal((await db.query("SELECT einfo_meta.switch_maintenance_lease($1,true) AS ok",[leaseId])).rows[0].ok,true);
    const check=async()=>{
      assert.deepEqual(await inspectRecovery(args),{runId,leaseId,status:"running",nextIndex:0,total:1,serverFingerprints:[serverFingerprint]});
    };
    await check();
    await assert.rejects(recoverBenchmark({...args,leaseId:randomUUID()}),/generation/);
    const other=await connect("einfo_geo");
    try{await assert.rejects(recoverBenchmark(args),/SQL-Sitzung/);}
    finally{await other.end();}
    const deadline=Date.now()+5000;
    while(!await verifyNoDatabaseSessions(args)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,25));
    await assert.rejects(recoverBenchmark({...args,approved:[]}),/Server nicht bestätigt/);
    assert.equal(queries,0);
    await assert.rejects(recoverBenchmark(args),/Modell/);
    assert.equal(queries,1);
    busy=false;
    // Simulate out-of-band corruption in this disposable database only.
    const original=(await core.query("SELECT changed_at::text AS stamp FROM public.scenario_state WHERE singleton")).rows[0].stamp;
    async function setStamp(value){
      await core.query("BEGIN");
      try{
        await core.query("ALTER TABLE public.scenario_state DISABLE TRIGGER guard_operational_write");
        await core.query("UPDATE public.scenario_state SET changed_at=$1::timestamptz WHERE singleton",[value]);
        await core.query("ALTER TABLE public.scenario_state ENABLE TRIGGER guard_operational_write");
        await core.query("COMMIT");
      }catch(error){await core.query("ROLLBACK");throw error;}
    }
    await setStamp("2001-01-01T00:00:00Z");
    await assert.rejects(core.query("DELETE FROM public.exclusive_maintenance WHERE operation_id=$1",[runId]),/Datenstand/);
    await assert.rejects(recoverBenchmark(args),/Integrität/);
    await check();
    assert.equal(queries,1);
    await setStamp(original);
    // A previous attempt already released Geo, with a matching proof.
    assert.equal((await geo.query("SELECT einfo_meta.switch_maintenance_lease($1,false) AS ok",[leaseId])).rows[0].ok,true);
    assert.deepEqual(await recoverBenchmark(args),{runId,status:"aborted",recovered:true,nextIndex:0});
    assert.equal(queries,2);
    assert.deepEqual(await inspectRecovery(args),{marker:null});
    await assert.rejects(recoverBenchmark(args),/generation/);
    assert.equal((await core.query("SELECT status FROM public.ki_benchmark_runs WHERE id=$1",[runId])).rows[0].status,"aborted");
    assert.equal((await core.query("SELECT failure_code FROM public.ki_benchmark_runs WHERE id=$1",[runId])).rows[0].failure_code,"INTERRUPTED");
    for(const db of [core,config,geo]){
      const {rows}=await db.query("SELECT verified_lease::text AS verified,lease_id,baseline FROM einfo_meta.maintenance_gate WHERE singleton");
      assert.deepEqual(rows,[{verified:leaseId,lease_id:null,baseline:null}]);
    }
  }finally{
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
  }
}

// Kill a real Core process in the middle of a fenced mutation. This checks
// database rollback and restart handling, not a production recovery policy.
async function checkProbeCrash(env,repo,independent){
  const readStamp=()=>independent.coreTransaction(async c=>
    (await c.query("SELECT changed_at::text AS changed FROM public.scenario_state WHERE singleton")).rows[0].changed);
  const before=await readStamp(),id=randomUUID();
  const runtime=Object.fromEntries(Object.entries(env).filter(([key])=>
    /^EINFO_DB_(HOST|PORT|INSTALLATION_ID|(CORE|CONFIG|GEO)_(USER|PASSWORD))$/.test(key)));
  const child=fork(fileURLToPath(new URL("../test-support/maintenanceProbeCrash.mjs",import.meta.url)),[id],{
    env:{...runtime,EINFO_DB_INTEGRATION:"1"},execArgv:[],stdio:["ignore","ignore","inherit","ipc"]
  });
  const closed=once(child,"close");
  let timer;
  try{
    const [msg]=await Promise.race([
      once(child,"message"),
      closed.then(()=>{throw Error("Prüfprozess vor Schreibprobe beendet");}),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("Zeitlimit der Schreibprobe")),15000);})
    ]);
    assert.ok(Number.isInteger(msg.pid));
    assert.notEqual(msg.changed,before);
    assert.equal(await readStamp(),before);
    const marker=await repo.read();
    assert.equal(marker.id,id);
    await repo.checkPeers(marker.leaseId);
    assert.equal(child.kill("SIGKILL"),true);
    assert.deepEqual(await closed,[null,"SIGKILL"]);
    const alive=()=>independent.coreTransaction(async c=>
      (await c.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE pid=$1) AS active",[msg.pid])).rows[0].active);
    const deadline=Date.now()+5000;
    while(await alive()&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,25));
    assert.equal(await alive(),false);
    assert.equal(await readStamp(),before);
    assert.equal((await repo.read()).leaseId,marker.leaseId);
    await repo.checkPeers(marker.leaseId);
    const writes=[
      [independent.coreTransaction,"UPDATE public.scenario_state SET active=false WHERE false"],
      [independent.configTransaction,"DELETE FROM public.user_sessions WHERE false"],
      [independent.geoTransaction,"UPDATE einfo_local.web_places SET name=name WHERE false"]
    ];
    for(const [tx,sql] of writes)await assert.rejects(tx(c=>c.query(sql)),{code:"55P03"});
    const restarted=createExclusiveMaintenance({gate:createRestoreGate(),repository:repo,
      checkPreconditions:async()=>assert.fail(),verifyRecovery:async({marker:current,actor})=>{
        if(actor!=="ci"||current.leaseId!==marker.leaseId||await alive()||await readStamp()!==before)
          throw Error("Wiederherstellung ungeprüft");
        await repo.checkPeers(current.leaseId);
      }});
    assert.equal(await restarted.restore(),true);
    await assert.rejects(restarted.recover({actor:"unknown"}),/ungeprüft/);
    assert.equal((await repo.read()).leaseId,marker.leaseId);
    await restarted.recover({actor:"ci"});
    assert.equal(await repo.read(),null);
    await repo.checkPeers(null);
    for(const [tx,sql] of writes)await tx(c=>c.query(sql));
    assert.equal(await readStamp(),before);
  }finally{
    clearTimeout(timer);
    if(child.exitCode===null&&child.signalCode===null)child.kill("SIGKILL");
    await closed;
  }
}

async function checkPeerBarriers(registry,independent){
  const {coreTransaction:transaction,configTransaction,geoTransaction}=registry;
  const repo=createExclusiveMaintenanceRepository({transaction,configTransaction,geoTransaction});
  const gate=createRestoreGate();
  let checks=0;
  const guard=createExclusiveMaintenance({gate,repository:repo,checkPreconditions:async()=>{checks++;},
    verifyRecovery:async()=>assert.fail("no recovery expected")});
  const request={id:randomUUID(),actor:"ci",purpose:"ki-benchmark"};
  const configWrite=client=>client.query("DELETE FROM public.user_sessions WHERE false");
  const geoWrite=client=>client.query("UPDATE einfo_local.web_places SET name=name WHERE false");
  // An uncommitted second-DB writer must undo the first reservations too.
  for(const [tx,write] of [[independent.configTransaction,configWrite],[independent.geoTransaction,geoWrite]]){
    await tx(async client=>{
      await write(client);
      await assert.rejects(guard.acquire(request),{code:"55P03"});
      assert.equal(gate.active,false);
      assert.equal(await repo.read(),null);
      await repo.checkPeers(null);
    });
  }
  checks=0;
  const lease=await guard.acquire(request);
  assert.equal(checks,2);
  await lease.assertExclusive();
  await assert.rejects(independent.configTransaction(configWrite),{code:"55P03"});
  await assert.rejects(independent.geoTransaction(geoWrite),{code:"55P03"});
  for(const tx of [independent.configTransaction,independent.geoTransaction]){
    await assert.rejects(tx(client=>client.query("UPDATE einfo_meta.maintenance_gate SET lease_id=NULL")),{code:"42501"});
    await tx(async client=>{
      assert.equal((await client.query("SELECT einfo_meta.switch_maintenance_lease($1,false) AS released",[randomUUID()])).rows[0].released,false);
    });
  }
  await lease.assertExclusive();
  await lease.release();
  await repo.checkPeers(null);
  await independent.configTransaction(configWrite);
  await independent.geoTransaction(geoWrite);
  // Lose the Config connection after Geo was released. The Core DELETE
  // must roll back. Restart recovery can finish only the exact generation.
  let failConfig=false,verified=false;
  const unreliable=createExclusiveMaintenanceRepository({transaction,geoTransaction,
    configTransaction:fn=>{if(failConfig)throw Error("ci-config-offline");return configTransaction(fn);}});
  const worker=createExclusiveMaintenance({gate:createRestoreGate(),repository:unreliable,
    checkPreconditions:async()=>{},verifyRecovery:async()=>assert.fail("old process")});
  const old=await worker.acquire(request);
  const marker=await repo.read();
  failConfig=true;
  await assert.rejects(old.release(),/ci-config-offline/);
  assert.equal((await repo.read()).leaseId,marker.leaseId);
  await assert.rejects(independent.configTransaction(configWrite),{code:"55P03"});
  await assert.rejects(independent.coreTransaction(c=>c.query("UPDATE public.scenario_state SET active=false WHERE false")),{code:"55P03"});
  const restarted=createExclusiveMaintenance({gate:createRestoreGate(),repository:repo,
    checkPreconditions:async()=>{},verifyRecovery:async()=>{if(!verified)throw Error("unverified");}});
  assert.equal(await restarted.restore(),true);
  await assert.rejects(restarted.recover({actor:"ci"}),/unverified/);
  assert.equal((await repo.read()).leaseId,marker.leaseId);
  verified=true;
  await restarted.recover({actor:"ci"});
  assert.equal(await repo.read(),null);
  await repo.checkPeers(null);
  // Neither orphan can prove a Core generation. Only the test that
  // created it knows the ID and may remove it after the refusal.
  for(const tx of [independent.configTransaction,independent.geoTransaction]){
    const id=randomUUID();
    const change=enable=>tx(c=>c.query("SELECT einfo_meta.switch_maintenance_lease($1,$2) AS changed",[id,enable]));
    assert.equal((await change(true)).rows[0].changed,true);
    await assert.rejects(restarted.restore(),/stimmt nicht/);
    await assert.rejects(restarted.recover({actor:"ci"}),/Keine Wiederherstellung/);
    assert.equal((await change(false)).rows[0].changed,true);
    assert.equal(await restarted.restore(),false);
  }
  return repo;
}

test("normal server startup uses one SQL Core authority and rejects legacy paths",{
  skip:process.env.EINFO_DB_INTEGRATION!=="1",timeout:process.env.EINFO_CI_FULL_PACKAGE==="1"?480000:300000
},async()=>{
  assert.equal(process.env.PGHOST,"127.0.0.1");
  assert.equal(process.env.PGUSER,"einfo_ci");
  assert.equal(process.env.PGDATABASE,"einfo_ci");
  const {default:pg}=await import("pg");
  const cfg={host:"127.0.0.1",port:Number(process.env.PGPORT||5432),user:"einfo_ci",password:process.env.PGPASSWORD};
  const connect=async database=>{const client=new pg.Client({...cfg,database});await client.connect();return client;};
  const admin=await connect("einfo_ci");
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-core-server-"));
  let env,child,logs="";
  try{
    env=await provisionDatabaseArchitecture({admin,connectOwner:connect,host:cfg.host,port:cfg.port});
    // Independent clients can choose the same application name as the server.
    // Only the registry's own pool connections may pass the admission snapshot.
    const sessionRegistry=createDatabaseRegistry({Pool:pg.Pool,loadTargets:()=>readDatabaseBootstrap(env)});
    try{
      async function waitForIdle(){
        const deadline=Date.now()+5000;
        while(!await sessionRegistry.noForeignSessions()){
          if(Date.now()>deadline)assert.fail("Fremde SQL-Sitzungen nach Testende");
          await new Promise(resolve=>setTimeout(resolve,30));
        }
      }
      await waitForIdle();
      for(const role of DATABASE_ROLES){
        const peer=await connect(databaseName(role));
        try{
          await peer.query("SELECT set_config('application_name',$1,false)",["einfo-"+role]);
          assert.equal(await sessionRegistry.noForeignSessions(),false,role);
        }finally{await peer.end();}
        await waitForIdle();
      }
    }finally{await sessionRegistry.pauseAndDrain();}
    // Optional SQL lifecycle on the disposable original Core/Config databases,
    // before normal application startup. No optional tables are needed by Core.
    const lifecycleCore=await connect("einfo_core"),lifecycleConfig=await connect("einfo_config");
    try{
      const deps={core:lifecycleCore,config:lifecycleConfig,verifyStopped:()=>verifyNoDatabaseSessions({core:lifecycleCore,config:lifecycleConfig})};
      const otherConnection=await connect("einfo_core");
      try{
        assert.equal(await deps.verifyStopped(),false);
        await assert.rejects(changeBenchmarkInstallation({...deps,action:"install"}),/nicht bestätigt/);
      }finally{await otherConnection.end();}
      assert.equal(await deps.verifyStopped(),true);
      assert.deepEqual(await inspectBenchmarkInstallation(deps),{installed:false,partial:false});
      for(const revision of ["001","002"])
        await lifecycleCore.query(await fs.readFile(new URL("../../modules/ki-benchmark/migrations/core-"+revision+".sql",import.meta.url),"utf8"));
      assert.equal((await lifecycleCore.query("SELECT version FROM ki_benchmark_core_version")).rows[0].version,2);
      for(let attempt=0;attempt<2;attempt++){
        const installed=await changeBenchmarkInstallation({...deps,action:"install"});
        assert.equal((await lifecycleCore.query("SELECT version FROM ki_benchmark_core_version")).rows[0].version,5);
        assert.deepEqual(installed.current,{installed:true,partial:false});
      }
      // Offline execution grant (install.sh enable/disable): stop-checked
      // enable, always-possible disable, each logged with user and host.
      const operator={user:"ci-admin",host:"ci-host"};
      const grantPeer=await connect("einfo_core");
      try{
        await assert.rejects(changeExecutionGrant({...deps,enabled:true,operator}),/Stillstand/);
        assert.equal((await changeExecutionGrant({...deps,enabled:false,operator})).enabled,false);
      }finally{await grantPeer.end();}
      while(!await deps.verifyStopped())await new Promise(resolve=>setTimeout(resolve,25));
      assert.deepEqual(await changeExecutionGrant({...deps,enabled:true,operator}),{installed:true,enabled:true,previous:false,changed:true,logged:true});
      const granted=await readExecutionGrant(lifecycleConfig);
      assert.equal(granted.enabled,true);
      assert.deepEqual({...granted.lastChange,changedAt:undefined},{enabled:true,changedAt:undefined,user:"ci-admin",host:"ci-host",tool:"install.sh",esasUser:null});
      await changeExecutionGrant({...deps,enabled:false,operator});
      assert.deepEqual((await lifecycleConfig.query("SELECT enabled,previous,system_user_name FROM public.ki_benchmark_execution_log ORDER BY id")).rows,
        [{enabled:false,previous:false,system_user_name:"ci-admin"},{enabled:true,previous:false,system_user_name:"ci-admin"},{enabled:false,previous:true,system_user_name:"ci-admin"}]);
      // Real runtime credentials, not the privileged installation account.
      const benchmarkRegistry=createDatabaseRegistry({Pool:pg.Pool,loadTargets:()=>readDatabaseBootstrap(env)});
      try{
        const repo=createBenchmarkRepository(benchmarkRegistry);
        assert.equal(await repo.isInstalled(),true);
        assert.equal((await repo.settings()).enabled,false);
        const runId=randomUUID(),caseId=randomUUID();
        await repo.insertCustomCase({id:caseId,definition:{version:"ci",task:"chat"}});
        assert.equal((await repo.listCustomCases())[0].id,caseId);
        await repo.setCustomCaseEnabled({id:caseId,expectedVersion:"ci",enabled:false});
        assert.equal((await repo.loadCustomCase(caseId)).enabled,false);
        // Meldezettel import (Folge-PR 3.4): atomic revisions with runtime rights.
        const scanCase=(id,imageSha256,version)=>({id,definition:{version,task:"scan",review:{imageSha256}}});
        const [scanA,scanB,scanC]=[randomUUID(),randomUUID(),randomUUID()];
        await repo.importCustomCases({insert:[scanCase(scanA,"a","v1")],replace:[]});
        await assert.rejects(repo.importCustomCases({insert:[scanCase(scanB,"b","v1"),scanCase(scanC,"a","v2")],replace:[]}),/gleichzeitig geändert/);
        assert.equal(await repo.loadCustomCase(scanB),null);
        await assert.rejects(repo.importCustomCases({insert:[scanCase(scanC,"a","v2")],replace:[{id:scanA,expectedVersion:"falsch"}]}),/geändert oder deaktiviert/);
        await repo.importCustomCases({insert:[scanCase(scanC,"a","v2")],replace:[{id:scanA,expectedVersion:"v1"}]});
        assert.equal((await repo.loadCustomCase(scanA)).enabled,false);
        await repo.setCustomCaseEnabled({id:scanC,expectedVersion:"v2",enabled:false});
        await repo.create({id:runId,plan:[{index:0,textMode:"scan",fixture:{task:"scan"}},{index:1}],catalogVersion:"ci",actor:"ci"});
        const runGuardRepo=createExclusiveMaintenanceRepository({transaction:benchmarkRegistry.coreTransaction});
        const runGuard=createExclusiveMaintenance({gate:createRestoreGate(),repository:runGuardRepo,
          checkPreconditions:async()=>{},verifyRecovery:async()=>assert.fail("unexpected recovery")});
        const runRequest={id:runId,purpose:"ki-benchmark",actor:"ci"};
        const oldRunLease=await runGuard.acquire(runRequest);
        await assert.rejects(async()=>repo.start(runId),/Wartungsverriegelung/);
        await repo.start(runId,oldRunLease);
        await repo.checkpoint(runId,0,{caseId:"ci",evaluation:{qualityPassed:false}},oldRunLease);
        await repo.finish(runId,"paused",oldRunLease);
        assert.equal((await repo.listRuns())[0].id,runId);
        assert.deepEqual((({scan,textRun})=>({scan,textRun}))((await repo.listRuns())[0]),{scan:true,textRun:"scan/scan"});
        assert.equal((await repo.runSummary(runId)).status,"paused");
        assert.equal((await repo.results(runId))[0].result.caseId,"ci");
        await oldRunLease.assertExclusive();
        // Simulate an independently verified release after the old runner's
        // point-in-time proof, then reacquire the same paused run below.
        const oldRunMarker=await runGuardRepo.read();
        await runGuardRepo.release(runId,oldRunMarker.leaseId);
        const privileges=await benchmarkRegistry.withCoreDbClient(async client=>(await client.query(
          "SELECT current_user AS actor,has_table_privilege(current_user,'public.ki_benchmark_runs','DELETE') AS may_delete,has_table_privilege(current_user,'public.ki_benchmark_runs','TRUNCATE') AS may_truncate")).rows[0]);
        assert.deepEqual(privileges,{actor:"einfo_core_runtime",may_delete:false,may_truncate:false});
        // Core revision 4: single runs are deleted only through the function.
        const [doneId,retryId]=[randomUUID(),randomUUID()];
        await repo.create({id:doneId,plan:[{index:0,fixture:{id:"f",task:"chat",version:"alt"},textMode:"quick",model:{name:"m"}}],catalogVersion:"alt",actor:"ci"});
        await repo.create({id:retryId,plan:[{index:0,retryOf:doneId}],catalogVersion:"alt",actor:"ci"});
        await lifecycleCore.query("UPDATE public.ki_benchmark_runs SET status='completed',next_index=1 WHERE id=$1",[doneId]);
        await lifecycleCore.query("INSERT INTO public.ki_benchmark_results(run_id,case_index,result) VALUES($1,0,'{}')",[doneId]);
        await lifecycleCore.query("INSERT INTO public.ki_benchmark_reviews(run_id,case_index,revision,actor_id,facts_valid,context_valid,note) VALUES($1,0,1,'ci',true,true,'fiktiv')",[doneId]);
        assert.deepEqual((({kind,outdated,model,moreModels})=>({kind,outdated,model,moreModels}))((await repo.listRuns()).find(r=>r.id===doneId)),
          {kind:"chat/quick",outdated:true,model:"m",moreModels:false});
        assert.equal(await repo.canDeleteRuns(),true);
        await assert.rejects(repo.deleteRun({id:doneId,actor:"ci-admin"}),/Fehlerwiederholung benötigt/);
        await repo.deleteRun({id:retryId,actor:"ci-admin"});
        assert.deepEqual(await repo.deleteRun({id:doneId,actor:"ci-admin"}),{deleted:true,id:doneId});
        await assert.rejects(repo.deleteRun({id:doneId,actor:"ci-admin"}),{status:404});
        await assert.rejects(repo.create({id:randomUUID(),plan:[{index:0,retryOf:doneId}],catalogVersion:"alt",actor:"ci"}),/inzwischen gelöscht/);
        // Deletion waits for a retry that is just being stored, then refuses.
        const sourceId=randomUUID(),pendingId=randomUUID();
        await repo.create({id:sourceId,plan:[{index:0}],catalogVersion:"alt",actor:"ci"});
        let inserted,commit;
        const ready=new Promise(resolve=>{inserted=resolve;}),hold=new Promise(resolve=>{commit=resolve;});
        const slow=createBenchmarkRepository({coreTransaction:work=>benchmarkRegistry.coreTransaction(async client=>{const r=await work(client);inserted();await hold;return r;})});
        const creating=slow.create({id:pendingId,plan:[{index:0,retryOf:sourceId}],catalogVersion:"alt",actor:"ci"});
        await Promise.race([ready,creating]);
        const deleting=assert.rejects(repo.deleteRun({id:sourceId,actor:"ci-admin"}),/Fehlerwiederholung benötigt/);
        await new Promise(resolve=>setTimeout(resolve,200));
        commit();await creating;await deleting;
        await repo.deleteRun({id:pendingId,actor:"ci-admin"});
        await repo.deleteRun({id:sourceId,actor:"ci-admin"});
        for(const table of ["results","reviews"])
          assert.equal((await lifecycleCore.query("SELECT count(*)::int AS n FROM public.ki_benchmark_"+table+" WHERE run_id=$1",[doneId])).rows[0].n,0);
        assert.deepEqual((await lifecycleConfig.query("SELECT actor_id,metadata->>'runId' AS run FROM public.system_audit WHERE action='kiBenchmark.deleteRun' ORDER BY recorded_at")).rows,
          [retryId,doneId,pendingId,sourceId].map(run=>({actor_id:"ci-admin",run})));
        for(const status of ["running","recovery"]){
          await lifecycleCore.query("UPDATE public.ki_benchmark_runs SET status=$2 WHERE id=$1",[runId,status]);
          await assert.rejects(repo.deleteRun({id:runId,actor:"ci-admin"}),/Laufender/);
        }
        await lifecycleCore.query("UPDATE public.ki_benchmark_runs SET status='paused' WHERE id=$1",[runId]);
        assert.equal((await lifecycleCore.query("SELECT has_function_privilege('public','public.ki_benchmark_delete_run(uuid)','EXECUTE') AS p")).rows[0].p,false);
        const configPrivileges=await benchmarkRegistry.withConfigDbClient(async client=>(await client.query(
          "SELECT current_user AS actor,has_table_privilege(current_user,'public.ki_benchmark_settings','UPDATE') AS may_enable,has_table_privilege(current_user,'public.ki_benchmark_custom_cases','DELETE') AS may_delete")).rows[0]);
        assert.deepEqual(configPrivileges,{actor:"einfo_config_runtime",may_enable:false,may_delete:false});
        // The runtime reads the grant log but can never write or forge it.
        assert.deepEqual((await repo.executionStatus()).lastChange?.enabled,false);
        await assert.rejects(benchmarkRegistry.configTransaction(c=>c.query(
          "INSERT INTO public.ki_benchmark_execution_log(enabled,previous,system_user_name,host_name) VALUES(true,false,'x','y')")),{code:"42501"});
        // A runtime administrator controls module access, never the separate
        // execution privilege. Disabling must also fence stale case writes.
        await assert.rejects(benchmarkRegistry.configTransaction(c=>c.query(
          "UPDATE public.ki_benchmark_settings SET enabled=true WHERE singleton")),{code:"42501"});
        assert.equal((await repo.settings()).configurable,true);
        await repo.setModuleDisabled({actor:"ci-admin",disabled:true});
        assert.equal((await repo.settings()).disabled,true);
        await assert.rejects(repo.insertCustomCase({id:randomUUID(),definition:{}}),/deaktiviert/);
        await assert.rejects(repo.setModuleDisabled({actor:"ci-admin",disabled:true}),/bereits geändert/);
        await repo.setModuleDisabled({actor:"ci-admin",disabled:false});
        // Config revision 3: the admin panel changes the grant only through the
        // logging function. Tool and ESAS user are set by the function itself.
        assert.equal((await lifecycleConfig.query("SELECT version FROM public.ki_benchmark_config_version")).rows[0].version,3);
        assert.equal((await repo.executionStatus()).adminPanel,true);
        assert.deepEqual(await repo.setExecutionGrant({enabled:true,esasUser:"Einsatzleiter Müller",systemUser:"bfkdo",host:"nuc"}),
          {enabled:true,previous:false,changed:true});
        assert.equal((await repo.settings()).enabled,true);
        assert.deepEqual({...(await repo.executionStatus()).lastChange,changedAt:undefined},
          {enabled:true,changedAt:undefined,user:"bfkdo",host:"nuc",tool:"adminpanel",esasUser:"Einsatzleiter Müller"});
        await repo.setExecutionGrant({enabled:false,esasUser:"Einsatzleiter Müller",systemUser:"bfkdo",host:"nuc"});
        assert.equal((await repo.settings()).enabled,false);
        await assert.rejects(repo.setExecutionGrant({enabled:true,esasUser:"x\u0007",systemUser:"bfkdo",host:"nuc"}),/Ungültige/);
        await assert.rejects(benchmarkRegistry.configTransaction(c=>c.query(
          "SELECT * FROM public.ki_benchmark_set_execution(true,'x','in valid','nuc')")),{code:"23514"});
        assert.equal((await repo.settings()).enabled,false);
        assert.deepEqual((await lifecycleConfig.query(`SELECT tool,esas_user FROM public.ki_benchmark_execution_log ORDER BY id DESC LIMIT 2`)).rows,
          [{tool:"adminpanel",esas_user:"Einsatzleiter Müller"},{tool:"adminpanel",esas_user:"Einsatzleiter Müller"}]);
        // Still no direct write right, and no execute right for other roles.
        await assert.rejects(benchmarkRegistry.configTransaction(c=>c.query(
          "UPDATE public.ki_benchmark_settings SET enabled=true WHERE singleton")),{code:"42501"});
        assert.equal((await lifecycleConfig.query(
          "SELECT has_function_privilege('public','public.ki_benchmark_set_execution(boolean,text,text,text)','EXECUTE') AS public_execute")).rows[0].public_execute,false);
        assert.equal((await repo.settings()).enabled,false);
        assert.equal((await repo.settings()).settings.moduleChangedBy,"ci-admin");
        // Distinct verified runtime pools share the durable maintenance row.
        // A resumed operation must not authorize its old generation to delete it.
        const otherRegistry=createDatabaseRegistry({Pool:pg.Pool,loadTargets:()=>readDatabaseBootstrap(env)});
        let coordinated;
        try{
          coordinated=await checkPeerBarriers(benchmarkRegistry,otherRegistry);
          await checkProbeCrash(env,coordinated,otherRegistry);
          const geoClient=prefix=>new pg.Client({...cfg,database:"einfo_geo",
            user:env["EINFO_DB_"+prefix+"_USER"],password:env["EINFO_DB_"+prefix+"_PASSWORD"]});
          const bot=geoClient("CHATBOT_GEO"),importer=geoClient("IMPORT");
          const peerRequest={id:randomUUID(),actor:"ci",purpose:"ki-benchmark",leaseId:randomUUID()};
          try{
            await bot.connect();
            await coordinated.acquire(peerRequest);
            await assert.rejects(bot.query("SELECT einfo_local.confirm_web_place('CI','Test','','','','','Test',46.7,14.1,'','','','ci')"),{code:"55P03"});
            // Direct imports cannot bypass shell/psql preflight via a fresh
            // connection. An existing importer separately blocks admission.
            const denied=geoClient("IMPORT");
            try{await assert.rejects(denied.connect(),{code:"42501"});}
            finally{await denied.end();}
            await coordinated.release(peerRequest.id,peerRequest.leaseId);
            await importer.connect();
            assert.equal((await importer.query("SELECT einfo_meta.maintenance_idle() AS idle")).rows[0].idle,true);
            await assert.rejects(coordinated.acquire({...peerRequest,leaseId:randomUUID()}),/Geo-Import/);
            assert.equal(await coordinated.read(),null);
            await coordinated.checkPeers(null);
          }finally{await bot.end();await importer.end();}
          await checkCoreWriteBarrier(benchmarkRegistry,otherRegistry,lifecycleCore);
          const previous=createExclusiveMaintenanceRepository({transaction:benchmarkRegistry.coreTransaction});
          const resumed=createExclusiveMaintenanceRepository({transaction:otherRegistry.coreTransaction});
          const newRunGuard=createExclusiveMaintenance({gate:createRestoreGate(),repository:resumed,
            checkPreconditions:async()=>{},verifyRecovery:async()=>assert.fail("unexpected recovery")});
          const newRunLease=await newRunGuard.acquire(runRequest);
          let lockedCommits=0;
          const resumedRepo=createBenchmarkRepository({...otherRegistry,coreTransaction:fn=>otherRegistry.coreTransaction(async client=>{
            const result=await fn(client);
            // After the mutation, before COMMIT, an independent database
            // session must still be unable to release the durable marker.
            await lifecycleCore.query("SET lock_timeout='150ms'");
            try{
              await assert.rejects(lifecycleCore.query("DELETE FROM public.exclusive_maintenance WHERE operation_id=$1",[runId]),{code:"55P03"});
              lockedCommits++;
            }finally{await lifecycleCore.query("RESET lock_timeout");}
            return result;
          })});
          await resumedRepo.start(runId,newRunLease);
          // The old worker had the correct resumable ID and index; only the
          // generation fence now prevents it from mutating the new run.
          await assert.rejects(repo.checkpoint(runId,1,{caseId:"stale"},oldRunLease),/Betriebsverriegelung verloren/);
          await assert.rejects(repo.finish(runId,"failed",oldRunLease),/Betriebsverriegelung verloren/);
          await assert.rejects(repo.markRecovery(runId,"stale worker",oldRunLease),/Betriebsverriegelung verloren/);
          assert.equal(runGuard.status().recoveryRequired,true);
          assert.equal((await repo.runSummary(runId)).status,"running");
          assert.equal((await repo.runSummary(runId)).nextIndex,1);
          await resumedRepo.checkpoint(runId,1,{caseId:"resumed"},newRunLease);
          await resumedRepo.finish(runId,"completed",newRunLease);
          assert.equal(lockedCommits,3);
          assert.equal((await repo.runSummary(runId)).status,"completed");
          assert.deepEqual((await repo.results(runId)).map(row=>row.result.caseId),["ci","resumed"]);
          await newRunLease.release();
          const request={id:randomUUID(),purpose:"ki-benchmark",actor:"ci"};
          const oldId=randomUUID(),newId=randomUUID();
          assert.equal((await previous.acquire({...request,leaseId:oldId})).leaseId,oldId);
          await assert.rejects(resumed.acquire({...request,leaseId:newId}),{status:409});
          await previous.release(request.id,oldId);
          assert.equal((await resumed.acquire({...request,leaseId:newId})).leaseId,newId);
          await assert.rejects(previous.release(request.id,oldId),{status:409});
          assert.equal((await previous.read()).leaseId,newId);
          assert.equal((await resumed.read()).id,request.id);
          await resumed.release(request.id,newId);
          assert.equal(await previous.read(),null);
        }finally{await otherRegistry.pauseAndDrain();}
        // Full queued-plan/manager/real child-process/runner lifecycle against
        // real runtime repositories. An isolated HTTP Ollama fixture is not a
        // model-quality measurement; no operational records are written.
        await lifecycleConfig.query("UPDATE public.ki_benchmark_settings SET enabled=true WHERE singleton");
        const gate=createRestoreGate();
        const modelName="ci-model:latest",modelDigest="a".repeat(64),version="ci-mock";
        let loaded=false,generations=0,unloads=0,gatedGenerations=0;
        const modelServer=createHttpServer(async(req,res)=>{
          try{
            const chunks=[];
            for await(const chunk of req)chunks.push(chunk);
            const body=chunks.length?JSON.parse(Buffer.concat(chunks).toString()):null;
            const respond=data=>{res.setHeader("Content-Type","application/json");res.end(JSON.stringify(data));};
            switch(req.url){
              case "/api/version":return respond({version});
              case "/api/tags":return respond({models:[{name:modelName,digest:modelDigest}]});
              case "/api/show":return respond({capabilities:["completion"]});
              case "/api/ps":return respond({models:loaded?[{name:modelName,digest:modelDigest,size:100,size_vram:50}]:[]});
              case "/api/chat":
                if(!gate.active||body?.model!==modelName)throw Error("Ungesicherter Modellaufruf");
                if(body.keep_alive===0){unloads++;loaded=false;return respond({done:true});}
                assert.equal(body.think,false,"Referenz ohne Denkmodus muss ihn explizit deaktivieren");
                const marker=await coordinated.read();
                if(!marker?.leaseId)throw Error("Fehlender Core-Marker");
                await coordinated.checkPeers(marker.leaseId);
                generations++;gatedGenerations++;loaded=true;
                return respond({message:{content:"Synthetische CI-Antwort"},done:true,eval_count:10,eval_duration:500000000});
              default:res.statusCode=404;res.end();
            }
          }catch(error){res.statusCode=500;res.end(String(error.message));}
        });
        try{
          await new Promise((resolve,reject)=>{modelServer.once("error",reject);modelServer.listen(0,"127.0.0.1",resolve);});
          const localBaseUrl="http://127.0.0.1:"+modelServer.address().port;
          const actor="ci-admin",authorize=async value=>value===actor;
          const planner=createConfiguredRunPlanner({repository:repo,authorize,executionTasks:["chat"],
            loadConfiguration:async()=>({tasks:{chat:{model:"ci-model",server:"local",timeout:10000}}}),localBaseUrl});
          const maintenance=createExclusiveMaintenance({gate,repository:coordinated,
            checkPreconditions:async()=>{},verifyRecovery:async()=>assert.fail("unexpected recovery")});
          const manager=createBenchmarkManager({repository:repo,maintenance,planner,authorize,
            createAdapter:async()=>createBenchmarkProcessAdapter({
              resolveServerUrl:async serverId=>{assert.equal(serverId,"local");return localBaseUrl;},
              prepareCase:async({fixture,model,lease})=>{
                await lease.assertExclusive();
                assert.equal(gate.active,true);
                return {messages:[{role:"user",content:fixture.prompt}],options:model.profile.options,think:model.profile.think,
                  profileId:model.profile.label,promptVersion:"ci-mock-prompt"};
              }
            })});
          const planned=await manager.prepare({actor,request:{tasks:["chat"],mode:"quick"}});
          assert.equal(planned.total,10);
          assert.equal((await repo.runSummary(planned.runId)).status,"queued");
          assert.equal(await runGuardRepo.read(),null);
          assert.equal(generations,0);
          await manager.start({actor,runId:planned.runId});
          const settled=await manager.settle();
          assert.equal(settled.phase,"completed",settled.error??"");
          const result=await repo.runSummary(planned.runId);
          assert.equal(result.status,"completed");assert.equal(result.nextIndex,10);
          const stored=await repo.results(planned.runId);
          assert.equal(stored.length,10);
          assert.equal(new Set(stored.map(row=>row.result.caseId)).size,10);
          assert.ok(stored.every(row=>row.result.ollamaVersion===version&&row.result.modelDigest===modelDigest&&row.result.promptVersion==="ci-mock-prompt"));
          assert.deepEqual(stored.map(row=>row.result.warmModel),[false,...Array(9).fill(true)]);
          const comparisonRows=await repo.comparisonRows(planned.runId);
          assert.equal(comparisonRows.length,10);
          assert.ok(comparisonRows.every(row=>!Object.hasOwn(row.result,"raw")&&!Object.hasOwn(row.result.evaluation,"factMatches")));
          const [comparison]=compareRun(await repo.load(planned.runId),comparisonRows);
          assert.equal(comparison.reference,true);
          assert.equal(comparison.recorded,10);
          assert.equal(comparison.mandatoryOpen,10);
          assert.equal(comparison.reviewEligible,false);
          assert.equal(comparison.comparable,true);
          assert.ok(comparison.resource.hostRamBytes>=0&&comparison.resource.hostRamBytes!==null);
          assert.equal(generations,10);assert.equal(gatedGenerations,10);
          assert.equal(unloads,1);assert.equal(loaded,false);
          assert.equal(await runGuardRepo.read(),null);assert.equal(gate.active,false);
          if(process.env.EINFO_CI_FULL_PACKAGE==="1"){
            await checkExercise({core:lifecycleCore,registry:benchmarkRegistry,repository:repo,markers:coordinated,dataDir:root});
          }
        }finally{
          modelServer.closeAllConnections();
          if(modelServer.listening)await new Promise(resolve=>modelServer.close(resolve));
          await lifecycleConfig.query("UPDATE public.ki_benchmark_settings SET enabled=false WHERE singleton");
        }
      }finally{await benchmarkRegistry.pauseAndDrain();}
      // Pool.end() closes client sockets; PostgreSQL may still be removing
      // their backend entries. Wait for the real offline guard, never bypass it.
      const idleDeadline=Date.now()+5000;
      while(!await deps.verifyStopped()&&Date.now()<idleDeadline)
        await new Promise(resolve=>setTimeout(resolve,50));
      assert.equal(await deps.verifyStopped(),true,"Runtime-Pools müssen vor der Wartungsprüfung vollständig beendet sein");
      const lifecycleGeo=await connect("einfo_geo");
      try{
        const offline={core:lifecycleCore,config:lifecycleConfig,geo:lifecycleGeo,connect};
        const deadline=Date.now()+5000;
        while(!await verifyNoDatabaseSessions(offline)&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,25));
        await checkOfflineRecovery(offline);
        // 3.7: the read-only preflight works on the real schema.
        const preflight=Object.fromEntries((await sqlChecks(offline)).map(c=>[c.id,c.status]));
        assert.equal(preflight["module-installed"],"ok");
        assert.equal(preflight["execution-grant"],"fehler");
        assert.equal(preflight["no-maintenance"],"ok");
        assert.equal(preflight["released-databases"],"ok");
        assert.ok(["ok","hinweis"].includes(preflight["session-idle"]));
      }finally{await lifecycleGeo.end();}
      const markerId=randomUUID();
      await lifecycleCore.query("INSERT INTO public.exclusive_maintenance(operation_id,purpose,actor_id) VALUES($1,'ki-benchmark','ci')",[markerId]);
      await assert.rejects(changeBenchmarkInstallation({...deps,action:"remove"}),/Wartung/);
      await lifecycleCore.query("DELETE FROM public.exclusive_maintenance WHERE operation_id=$1",[markerId]);
      await lifecycleCore.query("INSERT INTO public.ki_benchmark_runs(id,status,plan,catalog_version,created_by) VALUES($1,'completed','[]'::jsonb,'ci','ci')",[randomUUID()]);
      for(let attempt=0;attempt<2;attempt++){
        const removed=await changeBenchmarkInstallation({...deps,action:"remove"});
        assert.deepEqual(removed.current,{installed:false,partial:false});
      }
      const leftovers=await Promise.all([lifecycleCore,lifecycleConfig].map(db=>db.query(
        "SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND relname LIKE 'ki_benchmark_%'")));
      assert.deepEqual(leftovers.map(result=>result.rows),[[],[]]);
      assert.equal((await lifecycleCore.query("SELECT count(*)::int AS n FROM public.exclusive_maintenance")).rows[0].n,0);
    }finally{await lifecycleCore.end();await lifecycleConfig.end();}

    // Keep external weather/river network latency out of the coordinated restore test.
    const weatherDb=await connect("einfo_config");
    try{await weatherDb.query("INSERT INTO public.module_settings(module,revision,settings,changed_by) VALUES('weather',1,'{\"enabled\":false}'::jsonb,'ci-fixture'),('pegel',1,'{\"enabled\":false}'::jsonb,'ci-fixture') ON CONFLICT(module) DO UPDATE SET settings=EXCLUDED.settings,revision=module_settings.revision+1");}
    finally{await weatherDb.end();}
    const source=fileURLToPath(new URL("../",import.meta.url)),server=path.join(root,"server"),data=path.join(root,"data");
    await fs.mkdir(server);await fs.mkdir(data);
    for(const file of await fs.readdir(source)){
      if(["node_modules","data","dist","test","dot.env","dot.env.local",".env",".ENV"].includes(file))continue;
      await fs.cp(path.join(source,file),path.join(server,file),{recursive:true});
    }
    await fs.symlink(path.join(source,"..","node_modules"),path.join(root,"node_modules"),"junction");
    if(await fs.stat(path.join(source,"node_modules")).catch(()=>null))
      await fs.symlink(path.join(source,"node_modules"),path.join(server,"node_modules"),"junction");
    // Any accidental legacy access will fail; no old data is imported.
    const poison="not JSON: legacy access is forbidden";
    for(const file of ["board.json","protocol.json","vehicles-extra.json","vehicles-overrides.json","contacts_audit.csv"])
      await fs.writeFile(path.join(data,file),poison);
    const listener=net.createServer();
    listener.listen(0,"127.0.0.1");await once(listener,"listening");
    const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
    const restoreOperators=Object.fromEntries(DATABASE_ROLES.flatMap(role=>{
      const prefix="EINFO_DB_RESTORE_"+role.toUpperCase()+"_";
      return Object.entries({USER:cfg.user,PASSWORD:cfg.password,HOST:cfg.host,PORT:String(cfg.port),DATABASE:databaseName(role)}).map(([key,value])=>[prefix+key,value]);
    }));
    const serverEnv={
      ...process.env,...env,...restoreOperators,NODE_ENV:"production",CHATBOT_AUTOSTART:"0",DATA_DIR:data,PORT:String(port),BACKUP_AUTO:"off",
      EINFO_INTERNAL_SERVICE_TOKEN:"isolated-cutover-token",KANBAN_COOKIE_SECURE:"0",KANBAN_LOG_DIR:path.join(root,"test-logs")
    };
    const startServer=()=>spawn(process.execPath,[path.join(server,"server.js")],{cwd:server,env:serverEnv,stdio:["ignore","pipe","pipe"]});
    // A previous process may have crashed while holding exclusive maintenance.
    // The disposable fixture must fail startup without changing that marker.
    const markerId=randomUUID(),guardDb=await connect("einfo_core");
    try{
      await guardDb.query("INSERT INTO public.exclusive_maintenance(operation_id,purpose,actor_id) VALUES($1,'ki-benchmark','ci')",[markerId]);
      child=startServer();
      let recoveryLogs="";
      child.stdout.on("data",chunk=>{recoveryLogs=(recoveryLogs+chunk).slice(-30000);});
      child.stderr.on("data",chunk=>{recoveryLogs=(recoveryLogs+chunk).slice(-30000);});
      const deadline=setTimeout(()=>child.kill("SIGKILL"),15000);
      let exitCode;
      try{[exitCode]=await once(child,"close");}finally{clearTimeout(deadline);}
      assert.equal(exitCode,1,recoveryLogs);
      assert.match(recoveryLogs,/EINFO_MAINTENANCE_RECOVERY_REQUIRED|Exklusive Wartung: geprüfte Wiederherstellung erforderlich/);
      assert.equal((await guardDb.query("SELECT operation_id::text AS id FROM public.exclusive_maintenance")).rows[0].id,markerId);
      // Fixture-only cleanup; never a production recovery procedure.
      await guardDb.query("DELETE FROM public.exclusive_maintenance WHERE operation_id=$1",[markerId]);
    }finally{await guardDb.end();}
    child=startServer();
    child.stdout.on("data",chunk=>{logs=(logs+chunk).slice(-30000);});
    child.stderr.on("data",chunk=>{logs=(logs+chunk).slice(-30000);});
    const base="http://127.0.0.1:"+port;
    const restoreDiagnostics=async()=>await fs.readFile(path.join(root,"test-logs","technical","POSTGRES_RESTORE.log"),"utf8").catch(()=>"(no structured restore diagnostics)");
    for(let n=0;;n++){
      if(child.exitCode!==null||n>200)assert.fail("Serverstart fehlgeschlagen: "+logs);
      try{if((await fetch(base+"/api/user/master/state",{signal:AbortSignal.timeout(500)})).ok)break;}catch{}
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    let cookie;
    async function request(url,{method="GET",body,scope,expected=200,headers={}}={}){
      const res=await fetch(base+url,{method,headers:{...headers,...(cookie?{Cookie:cookie}:{}),
        ...(scope?{[scopeHeader]:JSON.stringify(scope)}:{}),...(body?{"Content-Type":"application/json"}:{})},
        ...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(10000)});
      const raw=await res.text();
      assert.equal(res.status,expected,url+": "+raw+"\n"+logs);
      let result;try{result=JSON.parse(raw);}catch{result=raw;}
      return {result,headers:res.headers};
    }
    await request("/api/user/master/setup",{method:"POST",body:{password:"ci-master-123",adminUser:"ci-admin",adminPass:"ci-admin-123"}});
    let login=await request("/api/user/login",{method:"POST",body:{username:"ci-admin",password:"ci-admin-123"}});
    cookie=login.headers.get("set-cookie").split(";")[0];
    await request("/api/user/users",{method:"POST",body:{username:"ci-s2",password:"ci-s2-123",displayName:"CI S2",role:"S2"}});
    await request("/api/user/users",{method:"POST",body:{username:"ci-stab",password:"ci-stab-123",displayName:"CI LTSTB",role:"LTSTB"}});
    login=await request("/api/user/login",{method:"POST",body:{username:"ci-s2",password:"ci-s2-123"}});
    cookie=login.headers.get("set-cookie").split(";")[0];
    const first=await request("/api/board");
    const scope=JSON.parse(first.headers.get(scopeHeader));
    assert.match(scope.id,/^normal_/);assert.equal(scope.generation,null);
    assert.deepEqual(first.result.columns.neu.items,[]);
    // Exercise production repositories and the actual durable lease in a
    // disposable rollback-only Core transaction. A single-slot pool proves
    // strict checks inside it cannot require a second Core connection.
    const probeRegistry=createDatabaseRegistry({Pool:pg.Pool,roles:["core"],
      loadTargets:()=>readDatabaseBootstrap({...env,EINFO_DB_CORE_POOL_MAX:"1"},["core"])});
    const probeDb=await connect("einfo_core");
    try{
      const snapshot=async()=>({
        incidents:(await probeDb.query("SELECT id,revision FROM public.incidents WHERE scenario_id=$1 ORDER BY id",[scope.id])).rows,
        protocol:(await probeDb.query("SELECT id,gz,revision FROM public.protocol_entries WHERE scenario_id=$1 ORDER BY id",[scope.id])).rows,
        numbers:(await probeDb.query("SELECT next_gz,next_incident FROM public.scenario_sequences WHERE scenario_id=$1",[scope.id])).rows
      });
      const before=await snapshot();
      const guardRepo=createExclusiveMaintenanceRepository({transaction:probeRegistry.coreTransaction});
      const maintenance=createExclusiveMaintenance({gate:createRestoreGate(),repository:guardRepo,
        checkPreconditions:async()=>{},verifyRecovery:async()=>assert.fail("unexpected recovery")});
      const markerId=randomUUID(),lease=await maintenance.acquire({id:markerId,purpose:"ki-benchmark",actor:"ci"});
      const marker=await guardRepo.read();
      const rights=await probeRegistry.withCoreDbClient(async client=>(await client.query(
        "SELECT has_table_privilege(current_user,'public.exclusive_maintenance','UPDATE') AS may_update, has_function_privilege(current_user,'public.lock_exclusive_maintenance(uuid,uuid)','EXECUTE') AS may_lock")).rows[0]);
      assert.deepEqual(rights,{may_update:false,may_lock:true});
      // Exact generation is required even for the restricted lock function.
      await probeRegistry.coreRollbackTransaction(async client=>{
        assert.equal(await guardRepo.lockMarker(client,markerId,randomUUID()),false);
        assert.equal(await guardRepo.lockMarker(client,randomUUID(),marker.leaseId),false);
      });
      let blockedDeletes=0;
      // A separate PostgreSQL session tries to delete the actual row while
      // the application probe holds it. The bounded lock timeout is a
      // deterministic contention regression, not a load test.
      const contended=work=>probeRegistry.coreRollbackTransaction(async client=>{
        const value=await work(client);
        await probeDb.query("SET lock_timeout='150ms'");
        try{
          await assert.rejects(probeDb.query("DELETE FROM public.exclusive_maintenance WHERE operation_id=$1",[markerId]),{code:"55P03"});
          blockedDeletes++;
        }finally{await probeDb.query("RESET lock_timeout");}
        return value;
      });
      // 3.3: every probe starts in the fixed fictional workspace, never in
      // the actual one. The actual scope is rejected outright.
      const realScope=scope,fictional={...FICTIONAL_BASE.scope};
      const probe=createOperationalSimulationProbe({rollbackTransaction:contended,dataDir:data,base:FICTIONAL_BASE});
      await assert.rejects(probe.capture({scope:realScope,lease}),{status:409});
      {
      const args={scope:fictional,context:{scope:fictional,stepId:"ci-probe",capturedAt:new Date().toISOString(),incidents:{},protocol:{}},
        raw:JSON.stringify({operations:{board:{createIncidentSites:[{content:"Rollback Probe",status:"open",ort:"Test",typ:"T1"}],updateIncidentSites:[]},
          protokoll:{create:[{information:"Nur CI",infoTyp:"Info",anvon:"POL",richtung:"ein",ergehtAn:["S3"]}]}}}),
        phase:"operations"};
      // A point-in-time assertion alone is no longer sufficient.
      await assert.rejects(probe({...args,lease:{assertExclusive:async()=>{},requireRecovery:()=>{}}}),/Betriebsverriegelung|Wartungsverriegelung/);
      await assert.rejects(probe.capture({scope:fictional,lease:{assertExclusive:async()=>{},requireRecovery:()=>{}}}),/Betriebsverriegelung|Wartungsverriegelung/);
      const initial=await probe.capture({scope:fictional,lease});
      assert.equal(initial.rollbackVerified,true);
      assert.deepEqual(initial.snapshot.scope,fictional);
      assert.equal(initial.base.version,FICTIONAL_BASE.version);assert.match(initial.base.digest,/^[a-f0-9]{64}$/);
      const result=await probe({...args,lease,includeSnapshot:true});
      assert.equal(blockedDeletes,2);
      assert.equal(result.applicationVerified,true);assert.equal(result.rollbackVerified,true);
      assert.deepEqual(result.base,initial.base);
      assert.equal(result.applied.board.appliedCount,1);assert.equal(result.applied.protokoll.appliedCount,1);
      const created=result.snapshot.board.columns.neu.items.find(card=>card.content==="Rollback Probe");
      assert.ok(created?.id);
      assert.ok(result.snapshot.validationContext.incidentIds.includes(created.id));
      assert.equal(result.snapshot.revisions.incidents[created.id],created.revision);
      const message=result.snapshot.protocol.find(row=>row.information==="Nur CI");
      assert.ok(message?.nr);
      assert.ok(result.snapshot.validationContext.protocolNumbers.includes(message.nr));
      assert.equal(result.snapshot.revisions.protocol[message.id],message.revision);
      assert.ok(!initial.snapshot.validationContext.incidentIds.includes(created.id));
      assert.ok(!initial.snapshot.validationContext.protocolNumbers.includes(message.nr));
      assert.deepEqual(await snapshot(),before);
      assert.deepEqual(await probe.capture({scope:fictional,lease}),initial);
      assert.equal(blockedDeletes,3);
      // A new transaction recreates the accepted first step, with the same
      // incident ID/GZ but a fresh SQL-generated protocol UUID. The next
      // actual strict application must use the reconstructed revisions.
      const baseSequence=await probe.captureSequence({scope:fictional,lease});
      const firstStep=await probe.applySequence({scope:fictional,lease,history:[],baselineDigest:baseSequence.baselineDigest,
        expectedStateDigest:baseSequence.stateDigest,expectedActiveRoles:baseSequence.snapshot.roles.active,
        stepId:"ci-sequence-1",capturedAt:"2026-12-20T10:01:00Z",raw:args.raw});
      const restored=await probe.captureSequence({scope:fictional,lease,history:[firstStep.acceptedStep],baselineDigest:firstStep.baselineDigest});
      assert.equal(restored.stateDigest,firstStep.stateDigest);
      const refId=restored.snapshot.validationContext.incidentIds[0],refNr=restored.snapshot.validationContext.protocolNumbers[0];
      assert.equal(refId,firstStep.snapshot.validationContext.incidentIds[0]);
      assert.equal(refNr,firstStep.snapshot.validationContext.protocolNumbers[0]);
      assert.notEqual(restored.snapshot.protocol[0].id,firstStep.snapshot.protocol[0].id);
      const secondStep=await probe.applySequence({scope:fictional,lease,history:[firstStep.acceptedStep],baselineDigest:restored.baselineDigest,
        expectedStateDigest:restored.stateDigest,expectedActiveRoles:restored.snapshot.roles.active,
        stepId:"ci-sequence-2",capturedAt:"2026-12-20T10:02:00Z",
        raw:JSON.stringify({operations:{board:{createIncidentSites:[],updateIncidentSites:[{incidentId:refId,changes:{status:"erledigt"}}]},
          protokoll:{create:[{information:"Antwort",infoTyp:"Info",anvon:"POL",richtung:"ein",bezugNr:refNr}]}}})});
      assert.equal(secondStep.snapshot.board.columns.erledigt.items[0].id,refId);
      assert.equal(secondStep.snapshot.protocol.length,2);
      const resumed=await probe.captureSequence({scope:fictional,lease,history:[firstStep.acceptedStep,secondStep.acceptedStep],baselineDigest:restored.baselineDigest});
      assert.equal(resumed.stateDigest,secondStep.stateDigest);
      await assert.rejects(probe.captureSequence({scope:fictional,lease,history:[{...firstStep.acceptedStep,stateDigest:"0".repeat(64)}],
        baselineDigest:restored.baselineDigest}),{code:"BENCHMARK_APPLICATION_UNCONFIRMED"});
      await assert.rejects(probe.captureSequence({scope:fictional,lease,history:[firstStep.acceptedStep],
        baselineDigest:"0".repeat(64)}),{code:"BENCHMARK_APPLICATION_UNCONFIRMED"});
      assert.deepEqual(await snapshot(),before);
      assert.deepEqual(await probe.capture({scope:fictional,lease}),initial);
      }
      // Actual separate transport processes + the real replay service. This
      // is a bounded functional mock-model test, not a 100-step load test.
      const workerProbe=createOperationalSimulationProbe({rollbackTransaction:probeRegistry.coreRollbackTransaction,dataDir:data,base:FICTIONAL_BASE});
      const name="ci-sequence",digest="a".repeat(64),version="ci-version";
      let loaded=false,generations=0;
      const mock=createHttpServer(async(req,res)=>{
        const chunks=[];for await(const chunk of req)chunks.push(chunk);
        const body=chunks.length?JSON.parse(Buffer.concat(chunks).toString()):null;
        const respond=data=>{res.setHeader("Content-Type","application/json");res.end(JSON.stringify(data));};
        if(req.url==="/api/version")return respond({version});
        if(req.url==="/api/tags")return respond({models:[{name,digest,details:{quantization_level:"Q4"}}]});
        if(req.url==="/api/show")return respond({capabilities:["completion"]});
        if(req.url==="/api/ps")return respond({models:loaded?[{name,digest,size:200,size_vram:100,context_length:4096}]:[]});
        if(req.url==="/api/chat"&&body.keep_alive===0){loaded=false;return respond({done:true});}
        if(req.url==="/api/chat"){
          loaded=true;generations++;
          const ctx=JSON.parse(body.messages[0].content);
          const operations=ctx.incidentIds.length?
            {board:{createIncidentSites:[],updateIncidentSites:[{incidentId:ctx.incidentIds[0],changes:{status:"erledigt"}}]},
              protokoll:{create:[{information:"Antwort",infoTyp:"Info",anvon:"POL",richtung:"ein",bezugNr:ctx.protocolNumbers[0]}]}}:
            {board:{createIncidentSites:[{content:"Worker Langzeit",status:"open",ort:"Test",typ:"T1"}],updateIncidentSites:[]},
              protokoll:{create:[{information:"Frage",infoTyp:"Info",anvon:"POL",richtung:"ein"}]}};
          return respond({message:{content:JSON.stringify({operations})},done:true,eval_duration:500000000,eval_count:10});
        }
        res.statusCode=404;res.end();
      });
      await new Promise(resolve=>mock.listen(0,"127.0.0.1",resolve));
      let adapter;
      try{
        const url="http://127.0.0.1:"+mock.address().port;
        const model={name,digest,serverId:"local",serverFingerprint:createHash("sha256").update(url).digest("hex"),ollamaVersion:version,timeoutMs:10000};
        const provider=createCoreSequenceProvider({probe:workerProbe,resolveScope:async()=>({...FICTIONAL_BASE.scope}),
          resolveStepTime:async({item})=>Date.UTC(2026,11,20,10,item.sequence.step),
          preparePrompt:async({coreSnapshot})=>({messages:[{role:"system",content:JSON.stringify(coreSnapshot.validationContext)}],
            options:{temperature:.02},promptVersion:"ci",profileId:"baseline"})});
        const make=()=>createBenchmarkProcessAdapter({prepareCase:async()=>assert.fail("unerwarteter Einzelprompt"),resolveServerUrl:async()=>url,...provider});
        const item=step=>({index:step,sequence:{startIndex:0,step,total:100},fixture:{id:"seq-"+step,version:"v1",task:"operations",context:{phase:"operations"}},model});
        adapter=make();
        const a=await adapter.executeSequenceStep(item(0),{lease,previousContext:null});
        assert.equal(a.result.evaluation.applicationVerified,true);assert.equal(a.context.history.length,1);
        await adapter.cleanup({lease});
        adapter=make();
        const b=await adapter.executeSequenceStep(item(1),{lease,previousContext:structuredClone(a.context)});
        assert.equal(b.result.evaluation.applicationVerified,true);assert.equal(b.context.history.length,2);
        await adapter.cleanup({lease});adapter=null;
        assert.equal(generations,2);
        // A separate model/profile sequence resets history but must bind to
        // the first checkpoint's original comparison baseline.
        adapter=make();
        const c=await adapter.executeSequenceStep({...item(0),index:100,sequence:{startIndex:100,step:0,total:100}},
          {lease,previousContext:null,referenceContext:structuredClone(a.context)});
        assert.equal(c.result.evaluation.applicationVerified,true);
        assert.equal(c.context.history.length,1);assert.equal(c.context.baselineDigest,a.context.baselineDigest);
        await adapter.cleanup({lease});adapter=null;
        assert.equal(generations,3);assert.equal(loaded,false);
        assert.deepEqual(await snapshot(),before);
      }finally{
        try{await adapter?.cleanup({lease});}
        finally{mock.closeAllConnections();await new Promise(resolve=>mock.close(resolve));}
      }
      assert.equal((await guardRepo.read()).leaseId,marker.leaseId);
      await lease.release();
      assert.equal(await guardRepo.read(),null);
      assert.equal((await request("/api/protocol")).result.items.length,0);
      // 3.3: actual tasks, incidents and protocol entries of the workspace
      // never enter the benchmark context, and changing them does not alter
      // the fixed fictional baseline. The actual rows stay untouched.
      const taskIds=[randomUUID(),randomUUID()];
      await probeDb.query(`INSERT INTO public.tasks(id,scenario_id,role_id,role_label,title,status,responsible_id)
        VALUES ($1,$3,'S4','S4','ECHTDATEN Versorgung prüfen','Neu','S4'),($2,$3,'S3','S3','ECHTDATEN Andere Rolle','Neu','S3')`,
        [...taskIds,scope.id]);
      const realIncident=randomUUID();
      await probeDb.query(`INSERT INTO public.incidents(id,scenario_id,human_id,title,column_id,sort_order)
        VALUES($1,$2,999999,'ECHTDATEN Einsatz','neu',0)`,[realIncident,scope.id]);
      const taskProbe=createOperationalSimulationProbe({rollbackTransaction:probeRegistry.coreRollbackTransaction,
        dataDir:data,base:FICTIONAL_BASE});
      const captureTasks=async baselineDigest=>{
        const taskLease=await maintenance.acquire({id:randomUUID(),purpose:"ki-benchmark",actor:"ci"});
        try{return await taskProbe.captureSequence({scope:{...FICTIONAL_BASE.scope},lease:taskLease,baselineDigest});}
        finally{await taskLease.release();}
      };
      try{
        const firstCapture=await captureTasks();
        assert.deepEqual(firstCapture.snapshot.readOnlyTasks,[]);
        assert.deepEqual(firstCapture.snapshot.protocol,[]);
        assert.deepEqual(firstCapture.snapshot.validationContext.incidentIds,[]);
        assert.deepEqual(firstCapture.snapshot.roles.active,[]);
        assert.doesNotMatch(JSON.stringify(firstCapture),/ECHTDATEN/);
        await probeDb.query("UPDATE public.tasks SET title=$2 WHERE id=$1",[taskIds[0],"ECHTDATEN Neue Anforderung"]);
        const second=await captureTasks(firstCapture.baselineDigest);
        assert.equal(second.baselineDigest,firstCapture.baselineDigest);
        assert.deepEqual(second.base,firstCapture.base);
        assert.equal((await probeDb.query("SELECT title FROM public.tasks WHERE id=$1",[taskIds[0]])).rows[0].title,"ECHTDATEN Neue Anforderung");
        assert.equal((await probeDb.query("SELECT scenario_id FROM public.scenario_state WHERE singleton")).rows[0].scenario_id,scope.id);
        assert.equal((await probeDb.query("SELECT count(*)::int AS n FROM public.scenarios WHERE id=$1",[FICTIONAL_BASE.scope.id])).rows[0].n,0);
      }finally{
        await probeDb.query("DELETE FROM public.tasks WHERE id=ANY($1::uuid[])",[taskIds]);
        await probeDb.query("DELETE FROM public.incidents WHERE id=$1",[realIncident]);
      }
    }finally{await probeDb.end();await probeRegistry.pauseAndDrain();}

    await request("/api/cards",{method:"POST",body:{title:"Test"},expected:428});
    const created=(await request("/api/cards",{method:"POST",body:{title:"SQL-Einsatz",latitude:46.6,longitude:14.2},scope})).result.card;
    assert.equal(created.content,"SQL-Einsatz");
    const board=(await request("/api/board")).result;
    assert.equal(board.columns.neu.items[0].id,created.id);
    const db=await connect("einfo_core");
    try{assert.equal((await db.query("SELECT title FROM public.incidents WHERE id=$1",[created.id])).rows[0].title,"SQL-Einsatz");}
    finally{await db.end();}
    await request("/api/import/trigger",{method:"POST",expected:428});
    await request("/api/admin/backup",{expected:403});
    await request("/api/admin/demo-mode",{method:"PUT",body:{enabled:true},scope,expected:403});
    await fs.writeFile(path.join(data,"list_filtered.json"),JSON.stringify([{externalId:"demo-ci",type:"T1 Demo",latitude:46.8,longitude:14.1}]));
    await request("/api/import/auto-config",{method:"POST",body:{demoMode:true,enabled:false}});
    const imported=await request("/api/import/trigger",{method:"POST",scope});
    assert.equal(imported.result.created,1);assert.equal(imported.result.createdIds.length,1);
    assert.equal((await request("/api/board")).result.columns.neu.items.length,2);
    await request("/api/protocol/legacy-unknown",{method:"POST",expected:404});
    login=await request("/api/user/login",{method:"POST",body:{username:"ci-admin",password:"ci-admin-123"}});
    cookie=login.headers.get("set-cookie").split(";")[0];
    const demoNormal=(await request("/api/admin/demo-mode",{method:"PUT",body:{enabled:true},scope})).result;
    assert.equal(demoNormal.demoMode,true);assert.equal(demoNormal.active,false);
    assert.equal(demoNormal.scenarioId,scope.id);assert.equal(demoNormal.generation,null);
    assert.equal((await request("/api/protokolle/etb/entries")).result.writable,true);
    assert.equal((await request("/api/admin/demo-mode",{method:"PUT",body:{enabled:false},scope})).result.demoMode,false);
    assert.equal((await request("/api/protokolle/etb/entries")).result.writable,false);
    // The poisoned board.json must remain untouched. Map consumers use the
    // very same committed Core incidents rather than an empty file fallback.
    const startView=(await request("/api/lagekarte/start/admin",{method:"PUT",body:{start:{mode:"incidents",maxZoom:14}}})).result.preview;
    assert.equal(startView.source,"incidents");
    assert.equal(startView.count,2);
    assert.deepEqual(startView.bbox,[14.1,46.6,14.2,46.8]);
    assert.deepEqual((await request("/api/lagekarte/start")).result.bbox,startView.bbox);
    const svg=(await request("/api/internal/feldkirchen-map?show=all&hours=24")).result;
    assert.ok(svg.includes(created.id));
    assert.equal(await fs.readFile(path.join(data,"board.json"),"utf8"),poison);
    const contact=(await request("/api/contacts",{method:"POST",body:{display_name:"CI Journal"},expected:201})).result;
    await request("/api/contacts/"+contact.id,{method:"POST",body:{display_name:"CI Journal geändert"}});
    await request("/api/contacts/"+contact.id);
    await request("/api/contacts/"+contact.id+"/active",{method:"POST",body:{is_active:false}});
    await request("/api/contacts/"+contact.id,{method:"DELETE"});
    await request("/api/contacts/"+contact.id,{expected:404});
    const contactJournal=(await request("/api/protokolle/kontakte/download")).result;
    assert.match(contactJournal,/;create;.*;ok;/);
    assert.match(contactJournal,/;read_detail;.*;forbidden_or_not_found;/);
    assert.doesNotMatch(contactJournal,/not JSON/);
    const journalDb=await connect("einfo_config");
    try{
      const rows=(await journalDb.query("SELECT action,metadata FROM public.system_audit WHERE action LIKE 'contact-journal.%' ORDER BY recorded_at,id")).rows;
      assert.deepEqual(rows.map(r=>r.action.slice("contact-journal.".length)),["create","update","read_detail","set_active","delete","read_detail"]);
      assert.ok(rows.every(r=>String(r.metadata.contact_id)===String(contact.id)));
      assert.equal(rows.at(-1).metadata.result,"forbidden_or_not_found");
    }finally{await journalDb.end();}
    const catalogUrl="/api/admin/catalogs/unitTemplates";
    const catalog=(await request(catalogUrl)).result;
    assert.deepEqual(catalog.operationalScope,scope);
    const ciTemplate={id:"ci-template-cutover",label:"CI-Fahrzeug",ort:"CI",mannschaft:3};
    const catalogChange={revision:catalog.revision,items:[...catalog.items,ciTemplate]};
    await request(catalogUrl,{method:"PUT",body:catalogChange,expected:428});
    const savedCatalog=(await request(catalogUrl,{method:"PUT",body:catalogChange,scope})).result;
    assert.equal((await request("/api/vehicles")).result.find(v=>v.id===ciTemplate.id).mannschaft,3);
    await request("/api/vehicles/"+ciTemplate.id+"/availability",{method:"PATCH",scope,body:{available:false,reason:"Wartung"}});
    const removal={revision:savedCatalog.revision,items:catalog.items};
    await request(catalogUrl,{method:"PUT",body:removal,scope,expected:409});
    assert.equal((await request(catalogUrl)).result.revision,savedCatalog.revision);
    await request("/api/vehicles/"+ciTemplate.id+"/availability",{method:"PATCH",scope,body:{available:true}});
    await request(catalogUrl,{method:"PUT",body:removal,scope});
    assert.equal((await request("/api/vehicles")).result.some(v=>v.id===ciTemplate.id),false);
    const templateDb=await connect("einfo_core");
    try{assert.ok((await templateDb.query("SELECT retired_at FROM public.unit_status WHERE scenario_id=$1 AND unit_id=$2",[scope.id,ciTemplate.id])).rows[0].retired_at);}
    finally{await templateDb.end();}
    const config=await connect("einfo_config");
    try{await config.query(`INSERT INTO public.module_settings(module,revision,settings,changed_by)
      SELECT 'mailInbox',1,jsonb_set(settings,'{allowedFrom}','["ci@example.invalid"]'),'ci-fixture'
      FROM public.module_defaults WHERE module='mailInbox'`);}
    finally{await config.end();}
    await fs.mkdir(path.join(data,"mail","inbox"),{recursive:true});
    await fs.writeFile(path.join(data,"mail","inbox","test.eml"),"From: ci@example.invalid\r\nTo: inbox@example.invalid\r\nSubject: CI Einsatzmeldung\r\n\r\nCI Meldungstext\r\n");
    await fs.writeFile(path.join(data,"mail","inbox","dienstplan.eml"),
      "From: ci@example.invalid\r\nSubject: CI Dienstplan\r\n\r\nNur eine Terminänderung\r\n");
    const evaluated=await request("/api/mail/inbox");
    assert.ok(evaluated.result.skippedMails.some(m=>m.reason==="keine_regel"));
    const messages=(await request("/api/protocol")).result.items;
    assert.equal(messages.length,1);
    assert.equal(messages[0].information,"CI Meldungstext");
    await request("/api/mail/inbox");
    assert.equal((await request("/api/protocol")).result.items.length,1);
    // A destroyed session must release its SQL lease before logout returns.
    // Another independently authenticated editor must no longer receive 423.
    const adminCookieBeforeLock=cookie;
    await request("/api/user/users",{method:"POST",body:{username:"ci-ms-a",password:"ci-ms-a-123",displayName:"CI MS A",role:"MS"}});
    const msB=(await request("/api/user/users",{method:"POST",body:{username:"ci-ms-b",password:"ci-ms-b-123",displayName:"CI MS B",role:"MS"}})).result.user;
    const loginEditor=async (name)=>{
      cookie=(await request("/api/user/login",{method:"POST",body:{username:name,password:name+"-123"}})).headers.get("set-cookie").split(";")[0];
      return cookie;
    };
    const lockUrl="/api/protocol/"+messages[0].nr+"/lock";
    const aCookie=await loginEditor("ci-ms-a");
    await request(lockUrl,{method:"POST",scope});
    const bCookie=await loginEditor("ci-ms-b");
    await request(lockUrl,{method:"POST",scope,expected:423});
    cookie=aCookie;
    await request("/api/user/logout",{method:"POST"});
    cookie=bCookie;
    await request(lockUrl,{method:"POST",scope});
    // Administrative deletion also revokes the session and frees its lease.
    cookie=adminCookieBeforeLock;
    await request("/api/user/users/"+msB.id,{method:"DELETE"});
    const retryOwnerCookie=await loginEditor("ci-ms-a");
    await request(lockUrl,{method:"POST",scope});
    cookie=adminCookieBeforeLock;
    await request("/api/user/users",{method:"POST",body:{username:"ci-ms-c",password:"ci-ms-c-123",displayName:"CI MS C",role:"MS"}});
    const retryObserverCookie=await loginEditor("ci-ms-c");
    await request(lockUrl,{method:"POST",scope,expected:423});
    // A real PostgreSQL DELETE failure must be retried even when there are
    // no more session events. The fixture is restricted to this CI database.
    const retryDb=await connect("einfo_core");
    try{
      await retryDb.query("CREATE FUNCTION public.ci_fail_lease_delete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'temporary CI lease cleanup failure'; END; $$");
      await retryDb.query("CREATE TRIGGER ci_fail_lease_delete BEFORE DELETE ON public.protocol_edit_locks FOR EACH ROW EXECUTE FUNCTION public.ci_fail_lease_delete()");
      try{
        cookie=retryOwnerCookie;
        await request("/api/user/logout",{method:"POST"});
        cookie=retryObserverCookie;
        await request(lockUrl,{method:"POST",scope,expected:423});
      }finally{
        await retryDb.query("DROP TRIGGER ci_fail_lease_delete ON public.protocol_edit_locks");
        await retryDb.query("DROP FUNCTION public.ci_fail_lease_delete()");
      }
      for(let n=0;;n++){
        const remaining=(await retryDb.query("SELECT count(*)::int AS n FROM public.protocol_edit_locks WHERE scenario_id=$1",[scope.id])).rows[0].n;
        if(!remaining)break;
        assert.ok(n<100,"automatic Core lease cleanup did not retry");
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      await request(lockUrl,{method:"POST",scope});
      await request(lockUrl,{method:"DELETE",scope});
    }finally{await retryDb.end();}
    await request("/api/user/logout",{method:"POST"});
    cookie=adminCookieBeforeLock;
    // Enabling an automatic print records the existing GZ as a baseline,
    // without dispatching a job to any physical printer.
    const printCfg=await request("/api/protocol/auto-print-config",{method:"POST",
      body:{enabled:true,lineEnabled:true,linePrinter:"CI-SPOOL",linePollSec:3600}});
    assert.ok(Number.isFinite(printCfg.result.lastRunAt));
    const corePrintDb=await connect("einfo_core");
    try{
      const rows=(await corePrintDb.query("SELECT entity_id,snapshot FROM public.operational_audit WHERE entity_type='print_delivery' ORDER BY entity_id")).rows;
      assert.deepEqual(rows.map(r=>[r.entity_id,r.snapshot.lastNr]),[["auto",1],["line",1]]);
    }finally{await corePrintDb.end();}
    await request("/api/protocol/auto-print-config",{method:"POST",body:{enabled:false,lineEnabled:false}});
    await request("/api/print/server",{method:"POST",body:{file:"old.pdf"},expected:403});

    // Expiry sweep runs independently of other session destruction. Hold a
    // second real lease to prove that only the expired owner's lease is removed.
    const createLockMessage=async (content,workspace)=>{
      const now=new Date();
      return (await request("/api/protocol",{method:"POST",scope:workspace,body:{
        datum:now.toISOString().slice(0,10),zeit:"12:00",anvon:"CI",information:content,
        infoTyp:"Info",uebermittlungsart:{intern:true},clientRequestId:randomUUID()
      }})).result;
    };
    cookie=adminCookieBeforeLock;
    const policy=(await request("/api/user/session-policy")).result.config;
    await request("/api/user/session-policy",{method:"PUT",body:{...policy,sweepSeconds:5}});
    const expiredCookie=await loginEditor("ci-ms-a");
    await request(lockUrl,{method:"POST",scope});
    const foreignCookie=await loginEditor("ci-ms-c");
    const foreignMessage=await createLockMessage("CI foreign lease",scope);
    const foreignLockUrl="/api/protocol/"+foreignMessage.nr+"/lock";
    await request(foreignLockUrl,{method:"POST",scope});
    const expiryConfig=await connect("einfo_config"), expiryCore=await connect("einfo_core");
    try{
      const digest=createHash("sha256").update(expiredCookie.split("=")[1]).digest("hex");
      await expiryConfig.query("UPDATE public.user_sessions SET created_at=clock_timestamp()-interval '2 hours',last_seen_at=clock_timestamp()-interval '2 hours',expires_at=clock_timestamp()-interval '1 hour' WHERE token_digest=$1",[digest]);
      for(let n=0;;n++){
        const remaining=(await expiryCore.query("SELECT entry_id FROM public.protocol_edit_locks WHERE scenario_id=$1 ORDER BY entry_id",[scope.id])).rows;
        if(remaining.length===1){assert.equal(remaining[0].entry_id,foreignMessage.id);break;}
        assert.ok(n<150,"expired session lease was not released");
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      cookie=foreignCookie;
      await request(lockUrl,{method:"POST",scope});
      await request(lockUrl,{method:"DELETE",scope});
      await request(foreignLockUrl,{method:"DELETE",scope});
      await request("/api/user/logout",{method:"POST"});
    }finally{await expiryCore.end();await expiryConfig.end();}
    cookie=adminCookieBeforeLock;
    const currentPolicy=(await request("/api/user/session-policy")).result.config;
    await request("/api/user/session-policy",{method:"PUT",body:{...currentPolicy,sweepSeconds:policy.sweepSeconds}});

    login=await request("/api/user/login",{method:"POST",body:{username:"ci-stab",password:"ci-stab-123"}});
    cookie=login.headers.get("set-cookie").split(";")[0];
    const generation=randomUUID();
    const start=await request("/api/protocol/stab/hochfahren",{method:"POST",scope,body:{einsatztitel:"CI Übung",exercise:true},
      headers:{"X-EINFO-Lifecycle-Request":generation}});
    assert.equal(start.result.generation,generation);
    await request("/api/cards",{method:"POST",scope,body:{title:"stale"},expected:409});
    const fresh=await request("/api/board");
    assert.equal(JSON.parse(fresh.headers.get(scopeHeader)).generation,generation);
    assert.deepEqual(fresh.result.columns.neu.items,[]);
    const activeScope=JSON.parse(fresh.headers.get(scopeHeader));
    // Real import input, not an artificial audit row: active ETB proposals must
    // be sourced from the committed incident and deduplicate repeated imports.
    await fs.writeFile(path.join(data,"list_filtered.json"),JSON.stringify([{externalId:"demo-ci-active",type:"T1 Active",latitude:46.8,longitude:14.1}]));
    const activeImport=(await request("/api/import/trigger",{method:"POST",scope:activeScope})).result;
    assert.equal(activeImport.created,1);
    const stabCookie=cookie;
    login=await request("/api/user/login",{method:"POST",body:{username:"ci-admin",password:"ci-admin-123"}});
    cookie=login.headers.get("set-cookie").split(";")[0];
    const proposed=(await request("/api/protokolle/etb/proposals")).result;
    assert.equal(proposed.automationStatus,"active");
    const match=proposed.proposals.filter(p=>p.payload.rule==="incident.created"&&p.payload.incidentId===activeImport.createdIds[0]);
    assert.equal(match.length,1);
    assert.equal(match[0].payload.sender,"EinsatzInfo");
    assert.equal((await request("/api/import/trigger",{method:"POST",scope:activeScope})).result.created,0);
    const repeated=(await request("/api/protokolle/etb/proposals")).result;
    assert.equal(repeated.proposals.filter(p=>p.source_key===match[0].source_key).length,1);
    assert.deepEqual((await request("/api/protokolle/etb/entries")).result.entries.map(e=>e.lifecycle_key),["start"]);

    const regionalKey="regional:"+randomUUID();
    const coreTransaction=async fn=>{
      const db=await connect("einfo_core");
      try{
        await db.query("BEGIN");
        const result=await fn(db);
        await db.query("COMMIT");
        return result;
      }catch(error){await db.query("ROLLBACK");throw error;}
      finally{await db.end();}
    };
    const publisher=createOperationalEtbPublisher({scenarios:createOperationalScenarios({transaction:coreTransaction})});
    const etb=createEtbService({withTransaction:coreTransaction});
    await publisher.publishRegional(activeScope,[{
      key:regionalKey,scenarioId:activeScope.id,generation:activeScope.generation,eventTime:new Date().toISOString(),
      rule:"regional.pegel",sender:"eHYD",direction:"intern",information:"CI Pegellage",
      regional:{kind:"worse",after:{source:"pegel",provider:"eHYD",name:"CI Testpegel",value:123,unit:"cm"}}
    }]);
    const decision=await etb.decide({scenarioId:activeScope.id,sourceKey:regionalKey,decision:"accept",notes:"CI Beurteilung"},
      {id:123,role:"S3",displayName:"CI"},activeScope);
    assert.equal(decision.entry.regional.after.value,123);
    const csv=await fetch(base+"/api/protokolle/etb/download",{headers:{Cookie:cookie}});
    assert.equal(csv.status,200);
    assert.match(await csv.text(),/123 cm/);

    cookie=stabCookie;
    await request("/api/protocol/einsatz/beenden",{method:"POST",scope:activeScope});
    login=await request("/api/user/login",{method:"POST",body:{username:"ci-admin",password:"ci-admin-123"}});
    cookie=login.headers.get("set-cookie").split(";")[0];
    const demoEnded=(await request("/api/admin/demo-mode",{method:"PUT",body:{enabled:true},scope:activeScope})).result;
    assert.equal(demoEnded.active,false);assert.equal(demoEnded.demoMode,true);
    assert.equal(demoEnded.generation,generation);assert.equal(demoEnded.scenarioId,activeScope.id);
    const demoMessage={scenarioId:activeScope.id,requestId:randomUUID(),information:"CI Demo nach Stabsende",direction:"intern"};
    const demoActor={id:123,role:"S3",displayName:"CI"};
    await etb.add(demoMessage,demoActor,activeScope);
    const demoCard=(await request("/api/cards",{method:"POST",scope:activeScope,body:{title:"CI Demo-Einsatz"}})).result.card;
    const demoProposals=(await request("/api/protokolle/etb/proposals")).result;
    assert.equal(demoProposals.automationStatus,"active");
    assert.ok(demoProposals.proposals.some(p=>p.payload.incidentId===demoCard.id));
    await request("/api/admin/demo-mode",{method:"PUT",body:{enabled:false},scope:activeScope});
    await assert.rejects(etb.add({...demoMessage,requestId:randomUUID()},demoActor,activeScope),{status:409});
    assert.ok((await etb.list()).entries.some(row=>row.information===demoMessage.information));
    const demoAuditDb=await connect("einfo_config");
    try{assert.deepEqual((await demoAuditDb.query("SELECT action FROM public.system_audit WHERE action LIKE 'demo.%' ORDER BY recorded_at,id")).rows.map(r=>r.action),
      ["demo.enable","demo.disable","demo.enable","demo.disable"]);}
    finally{await demoAuditDb.end();}
    // Config and independent admin routes remain available on the same
    // default SQL runtime, and the manual archive never reads poison files.
    await request("/api/admin/filtering-rules");
    await request("/api/user/admin/chatbot/status");
    await request("/api/user/admin/archive",{method:"POST",expected:428});
    await request("/api/user/admin/archive",{method:"POST",scope:activeScope,expected:428});
    const archiveHeaders={"X-EINFO-Archive-Request":randomUUID()};
    const archiveOptions={method:"POST",scope:activeScope,headers:archiveHeaders};
    const parallel=await Promise.all([request("/api/user/admin/archive",archiveOptions),request("/api/user/admin/archive",archiveOptions)]);
    const [manualArchive,replayedArchive]=parallel.map(x=>x.result).sort((a,b)=>Number(a.replayed)-Number(b.replayed));
    assert.deepEqual(replayedArchive,{...manualArchive,replayed:true});
    assert.match(manualArchive.file,/^core-[a-f0-9-]+\.zip$/);
    assert.match(manualArchive.sha256,/^[a-f0-9]{64}$/);
    assert.equal(manualArchive.replayed,false);
    const archivePath=path.join(data,"archive","operational-core",manualArchive.file);
    const bytes=await fs.readFile(archivePath);
    assert.equal(bytes.length,manualArchive.size);
    const archiveRows=file=>execFileSync("unzip",["-p",file,"tables/einfo_etb.jsonl"],{encoding:"utf8"})
      .trim().split("\n").map(line=>JSON.parse(line));
    assert.equal(archiveRows(archivePath).find(row=>row.source_key===regionalKey).request_payload.regional.after.value,123);
    const replay=(await request("/api/user/admin/archive",archiveOptions)).result;
    assert.deepEqual(replay,{...manualArchive,replayed:true});
    const damaged=Buffer.from(bytes);damaged[0]^=1;
    await fs.writeFile(archivePath,damaged);
    await request("/api/user/admin/archive",{...archiveOptions,expected:503});
    await request("/api/user/admin/archive/download/"+manualArchive.file,{expected:503});
    await fs.writeFile(archivePath,bytes);
    const download=await fetch(base+"/api/user/admin/archive/download/"+manualArchive.file,{headers:{Cookie:cookie},signal:AbortSignal.timeout(10000)});
    assert.equal(download.status,200);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()),bytes);
    await request("/api/user/admin/initialsetup",{method:"POST",scope:activeScope,
      headers:{"X-EINFO-Lifecycle-Request":randomUUID()}});
    const changedScope=JSON.parse((await request("/api/board")).headers.get(scopeHeader));
    assert.notEqual(changedScope.id,activeScope.id);
    const afterReset=(await request("/api/user/admin/archive",archiveOptions)).result;
    assert.deepEqual(afterReset,{...manualArchive,replayed:true});
    await request("/api/user/admin/archive",{...archiveOptions,scope:changedScope,expected:409});
    await request("/api/user/admin/archive",{...archiveOptions,headers:{"X-EINFO-Archive-Request":randomUUID()},expected:409});
    const receiptsDb=await connect("einfo_core");
    try{
      assert.equal((await receiptsDb.query("SELECT count(*)::int AS n FROM public.manual_archive_history")).rows[0].n,1);
      assert.equal((await receiptsDb.query("SELECT count(*)::int AS n FROM public.operational_audit WHERE action='manual-archive'")).rows[0].n,0);
    }finally{await receiptsDb.end();}
    // Publish a real Config-owned immutable payload via the authenticated API.
    // Both file references and Core archive receipts must survive package restore.
    login=await request("/api/user/login",{method:"POST",body:{username:"ci-s2",password:"ci-s2-123"}});
    cookie=login.headers.get("set-cookie").split(";")[0];
    await request("/api/files/folder",{method:"POST",body:{path:"",name:"CI Restore",access:{others:"none",roles:{S2:"write"}}}});
    const fixtureContent="CI Systempaket referenzierte Datei";
    const form=new FormData();
    form.append("files",new Blob([fixtureContent],{type:"text/plain"}),"restore.txt");
    const upload=await fetch(base+"/api/files/upload?path="+encodeURIComponent("CI Restore"),{method:"POST",headers:{Cookie:cookie},body:form});
    assert.equal(upload.status,200,await upload.text());
    login=await request("/api/user/login",{method:"POST",body:{username:"ci-admin",password:"ci-admin-123"}});
    cookie=login.headers.get("set-cookie").split(";")[0];
    const packageType=process.env.EINFO_BACKUP_BOOTSTRAP_ENVELOPE?(process.env.EINFO_CI_FULL_PACKAGE==="1"?"full":"system"):"operational";
    const includesConfig=packageType!=="operational";
    let restoredLeaseMessage, restoredLeaseCookie;
    if(includesConfig){
      const packageAdminCookie=cookie;
      restoredLeaseCookie=await loginEditor("ci-ms-a");
      restoredLeaseMessage=await createLockMessage("CI restored stale lease",changedScope);
      await request("/api/protocol/"+restoredLeaseMessage.nr+"/lock",{method:"POST",scope:changedScope});
      // Model a backup captured after Config revocation while Core cleanup
      // was unavailable. The dump must not resurrect that lease on restore.
      const revokedConfig=await connect("einfo_config");
      try{
        const digest=createHash("sha256").update(restoredLeaseCookie.split("=")[1]).digest("hex");
        await revokedConfig.query("UPDATE public.user_sessions SET revoked_at=clock_timestamp() WHERE token_digest=$1",[digest]);
      }finally{await revokedConfig.end();}
      cookie=packageAdminCookie;
      // Establish the current GZ as baseline; no existing message is sent to
      // a physical printer. After restore the actual timer must start again.
      await request("/api/protocol/auto-print-config",{method:"POST",body:{lineEnabled:true,linePrinter:"CI-SPOOL",linePollSec:5}});
    }

    // A15: operative Core-Sicherung und echte PostgreSQL-Rücksicherung enthalten
    // Geometrie/Revision und Verantwortlichen unverändert (auch im Systempaket).
    const restoreLid=randomUUID();
    const restoreTile=(await request("/api/cards",{method:"POST",scope:changedScope,body:{
      title:"CI Lagekarte Restore",cardKind:"section",
      mapLink:{lid:restoreLid,geometry:{type:"Polygon",coordinates:[[[14.08,46.72],[14.10,46.72],[14.10,46.73],[14.08,46.72]]]},style:{color:"#c62828"}},
      responsible:{name:"CI Verantwortliche",function:"Abschnittsleitung",channel:{type:"radio",value:"CI Funk"}}
    }})).result.card;
    const linkBeforeRestore=(await request("/api/lagekarte/links")).result.links.find(l=>l.lid===restoreLid);
    assert.ok(linkBeforeRestore);
    const restoreTileDb=await connect("einfo_core");
    let tileDetails;
    try{tileDetails=(await restoreTileDb.query("SELECT details FROM public.incidents WHERE id=$1",[restoreTile.id])).rows[0].details;}
    finally{await restoreTileDb.end();}
    const packageJob=(await request("/api/admin/backup/database/packages",{method:"POST",body:{type:packageType,confirmMaintenance:true},expected:202})).result.job;
    const jobDir=path.join(data,"backups","packages",packageJob.id);
    let completed;
    for(let n=0;n<450;n++){
      completed=JSON.parse(await fs.readFile(path.join(jobDir,"job.json"),"utf8"));
      if(completed.status!=="running")break;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert.equal(completed.status,"completed",JSON.stringify(completed)+"\n"+logs);
    if(includesConfig)await request("/api/protocol/auto-print-config",{method:"POST",body:{lineEnabled:false}});
    const packageFile=path.join(jobDir,"package.tar");
    const verifyRoot=path.join(root,"package-verification");await fs.mkdir(verifyRoot,{mode:0o700});
    const verified=await stageVerifiedSystemPackage({file:packageFile,sha256:completed.sha256,stagingRoot:verifyRoot,installationId:env.EINFO_DB_INSTALLATION_ID});
    assert.equal(verified.manifest.type,packageType);
    assert.equal(verified.manifest.geoIncluded,packageType==="full");
    if(packageType==="full")assert.ok((await fs.stat(verified.databases.geo)).size>0);
    if(includesConfig){
      assert.ok((await fs.stat(verified.databases.config)).size>0);
      assert.deepEqual(await fs.readFile(verified.bootstrap),await fs.readFile(process.env.EINFO_BACKUP_BOOTSTRAP_ENVELOPE));
    }
    assert.ok((await fs.stat(verified.databases.core)).size>0);
    assert.deepEqual(await fs.readFile(path.join(verified.filesRoot,"archive","operational-core",manualArchive.file)),bytes);
    // Actual PostgreSQL restore from the verified package, into throwaway
    // names only. No production-style cutover: original database OIDs and
    // application state must be unchanged, even on validation failures.
    const oids=async()=> (await admin.query("SELECT datname,oid FROM pg_database WHERE datname IN ('einfo_core','einfo_config','einfo_geo') ORDER BY datname")).rows;
    const beforeRestore=await oids();
    try{
      for(const [role,dump] of Object.entries(verified.databases)){
        const name="einfo_ci_package_"+randomUUID().replaceAll("-","");
        await admin.query('CREATE DATABASE "'+name+'" TEMPLATE template0');
        let restored;
        try{
          execFileSync(path.join(process.env.EINFO_PG_BIN_DIR||"/usr/bin","pg_restore"),[
            "--exit-on-error","--single-transaction","--dbname",name,dump],
            {env:{PATH:process.env.PATH,PGHOST:cfg.host,PGPORT:String(cfg.port),PGUSER:cfg.user,PGPASSWORD:cfg.password},timeout:45000,stdio:"pipe"});
          restored=await connect(name);
          await restored.query(restoredSchemaValidation({role,installationId:env.EINFO_DB_INSTALLATION_ID}));
          const refs=[];
          for(const sql of payloadValidationQueries(role))refs.push(...(await restored.query(sql)).rows);
          await verifyPayloadRows({dataDir:verified.filesRoot,role,rows:refs});
          if(role==="core"){
            // Verify that an otherwise intact restored schema with a disabled
            // operational barrier is rejected before the target swap.
            await restored.query("BEGIN");
            try{
              await restored.query("ALTER TABLE public.scenario_state DISABLE TRIGGER guard_operational_write");
              await assert.rejects(restored.query(restoredSchemaValidation({role,installationId:env.EINFO_DB_INSTALLATION_ID})),/Inkompatibler EINFO-Dump/);
            }finally{await restored.query("ROLLBACK");}
            const restoredTile=(await restored.query("SELECT details FROM public.incidents WHERE id=$1",[restoreTile.id])).rows[0];
            assert.deepEqual(restoredTile?.details.mapLink,tileDetails.mapLink);
            assert.deepEqual(restoredTile?.details.responsible,tileDetails.responsible);
            const receipt=(await restored.query("SELECT archive_name,archive_sha256,archive_bytes FROM public.manual_archive_history WHERE archive_name=$1",[manualArchive.file])).rows[0];
            assert.ok(receipt);
            assert.equal(receipt.archive_sha256,manualArchive.sha256);
            const restoredArchive=path.join(verified.filesRoot,"archive","operational-core",receipt.archive_name);
            assert.equal(archiveRows(restoredArchive).find(row=>row.source_key===regionalKey).request_payload.regional.after.value,123);
            assert.equal(Number(receipt.archive_bytes),manualArchive.size);
            assert.equal((await restored.query("SELECT count(*)::int AS n FROM public.manual_archive_history")).rows[0].n,1);
            if(restoredLeaseMessage)assert.equal((await restored.query("SELECT count(*)::int AS n FROM public.protocol_edit_locks WHERE entry_id=$1",[restoredLeaseMessage.id])).rows[0].n,1);
          }else if(role==="config"){
            const ref=(await restored.query("SELECT payload_id FROM public.file_metadata WHERE storage_key=$1",["CI Restore/restore.txt"])).rows[0];
            assert.ok(ref);
            const file=path.join(verified.filesRoot,"files",".objects",ref.payload_id);
            const content=await fs.readFile(file);
            assert.equal(content.toString(),fixtureContent);
            // A same-size manipulation and missing payload cannot pass the
            // database-to-file SHA check even after the outer package passed.
            const originalMode=(await fs.stat(file)).mode&0o777;
            await fs.chmod(file,0o600); // damage only this private extracted test copy
            try{
              await fs.writeFile(file,Buffer.alloc(content.length));
              await assert.rejects(verifyPayloadRows({dataDir:verified.filesRoot,role,rows:refs}),{status:409});
              await fs.rm(file);
              await assert.rejects(verifyPayloadRows({dataDir:verified.filesRoot,role,rows:refs}),{status:409});
            }finally{await fs.writeFile(file,content);await fs.chmod(file,originalMode);}
            await verifyPayloadRows({dataDir:verified.filesRoot,role,rows:refs});
          }
        }finally{
          await restored?.end();
          await admin.query('DROP DATABASE "'+name+'"');
        }
      }
      assert.deepEqual(await oids(),beforeRestore);
      assert.equal((await request("/api/operational/status")).result.active,false);
      const restoredLink=(await request("/api/lagekarte/links")).result.links.find(l=>l.lid===restoreLid);
      assert.deepEqual(restoredLink,linkBeforeRestore);

    }finally{await verified.cleanup();}

    await assert.rejects(stageVerifiedSystemPackage({file:packageFile,sha256:"0".repeat(64),stagingRoot:verifyRoot,installationId:env.EINFO_DB_INSTALLATION_ID}),{status:400});
    if(includesConfig){
      const config=await connect("einfo_config");
      let payloadId;
      try{payloadId=(await config.query("SELECT payload_id FROM public.file_metadata WHERE storage_key=$1",["CI Restore/restore.txt"])).rows[0].payload_id;}
      finally{await config.end();}
      const archivePath=path.join(data,"archive","operational-core",manualArchive.file);
      const payloadPath=path.join(data,"files",".objects",payloadId);
      const packageBytes=await fs.readFile(packageFile);
      const sendRestore=(sha256,body=packageBytes)=>fetch(base+"/api/admin/backup/database/restore?"+new URLSearchParams({
        confirm:"true",trusted:"true",role:"system",target:"einfo_system",sha256
      }),{method:"POST",headers:{Cookie:cookie,"Content-Type":"application/octet-stream"},body,signal:AbortSignal.timeout(120000)});
      const bad=await sendRestore("0".repeat(64));
      assert.equal(bad.status,400,await bad.text());
      assert.deepEqual(await oids(),beforeRestore);
      await fs.rm(archivePath);await fs.rm(payloadPath);
      const localRestore=base+"/api/admin/backup/database/packages/"+completed.id+"/restore?"+new URLSearchParams({
        confirm:"true",trusted:"true",role:"system",target:"einfo_system",sha256:completed.sha256,
      });
      const result=await fetch(localRestore,{method:"POST",headers:{Cookie:cookie},signal:AbortSignal.timeout(120000)});
      const resultText=await result.text();
      assert.equal(result.status,200,resultText+"\n"+logs+(result.status!==200?"\n"+await restoreDiagnostics():""));
      assert.equal(JSON.parse(resultText).reauthRequired,true);
      assert.deepEqual(JSON.parse(resultText).restoredRoles,packageType==="full"?["core","config","geo"]:["core","config"]);
      const after=await oids();
      for(const old of beforeRestore){
        const current=after.find(r=>r.datname===old.datname);
        if(old.datname==="einfo_geo"&&packageType!=="full")assert.equal(current.oid,old.oid);
        else assert.notEqual(current.oid,old.oid);
      }
      assert.equal((await admin.query("SELECT count(*)::int AS n FROM pg_database WHERE datname LIKE 'einfo_old_%' OR datname LIKE 'einfo_restore_%'")).rows[0].n,0);
      assert.deepEqual(await fs.readFile(archivePath),bytes);
      assert.equal((await fs.readFile(payloadPath)).toString(),fixtureContent);
      assert.equal(await fs.stat(path.join(data,"conf","postgres-restore-recovery.json")).catch(e=>e.code),"ENOENT");
      cookie=null;
      login=await request("/api/user/login",{method:"POST",body:{username:"ci-admin",password:"ci-admin-123"}});
      cookie=login.headers.get("set-cookie").split(";")[0];
      assert.equal((await request("/api/operational/status")).result.active,false);
      const restoredLink=(await request("/api/lagekarte/links")).result.links.find(l=>l.lid===restoreLid);
      assert.deepEqual(restoredLink,linkBeforeRestore);
      const restoredCore=await connect("einfo_core");
      try{assert.equal((await restoredCore.query("SELECT count(*)::int AS n FROM public.protocol_edit_locks")).rows[0].n,0);}
      finally{await restoredCore.end();}
      const restoreAdminCookie=cookie;
      cookie=restoredLeaseCookie;
      await request("/api/protocol/"+restoredLeaseMessage.nr+"/lock",{method:"POST",scope:changedScope,expected:401});
      await loginEditor("ci-ms-c");
      await request("/api/protocol/"+restoredLeaseMessage.nr+"/lock",{method:"POST",scope:changedScope});
      await request("/api/protocol/"+restoredLeaseMessage.nr+"/lock",{method:"DELETE",scope:changedScope});
      await request("/api/user/logout",{method:"POST"});
      cookie=restoreAdminCookie;
      const restoredPrint=(await request("/api/protocol/auto-print-config")).result;
      assert.equal(restoredPrint.lineEnabled,true);
      let lineRun=null;
      for(let n=0;n<100;n++){
        lineRun=(await request("/api/protocol/auto-print-config")).result.lineLastRunAt;
        if(Number.isFinite(lineRun))break;
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      assert.ok(Number.isFinite(lineRun),"restored line-printer timer did not start");

      // Repeating the same complete package is permitted, with identical
      // immutable objects and no additional archive receipt.
      const repeated=await sendRestore(completed.sha256);
      assert.equal(repeated.status,200,await repeated.text()+"\n"+logs+(repeated.status!==200?"\n"+await restoreDiagnostics():""));
      const repeatOids=await oids();
      for(const old of after){
        const current=repeatOids.find(r=>r.datname===old.datname);
        if(old.datname==="einfo_geo"&&packageType!=="full")assert.equal(current.oid,old.oid);
        else assert.notEqual(current.oid,old.oid);
      }
      assert.deepEqual(await fs.readFile(archivePath),bytes);
      assert.equal((await fs.readFile(payloadPath)).toString(),fixtureContent);
      const core=await connect("einfo_core");
      try{assert.equal((await core.query("SELECT count(*)::int AS n FROM public.manual_archive_history")).rows[0].n,1);}
      finally{await core.end();}
      cookie=null;
      login=await request("/api/user/login",{method:"POST",body:{username:"ci-admin",password:"ci-admin-123"}});
      cookie=login.headers.get("set-cookie").split(";")[0];
      // Valid TAR and hashes, but a wrong logical SQL identity fails the
      // second restore after the first role has been swapped and retained.
      const badDir=path.join(root,"bad-sql-package");await fs.mkdir(badDir);
      execFileSync("tar",["-xf",packageFile,"-C",badDir]);
      const badDump=await fs.readFile(path.join(badDir,"core","database.dump"));
      await fs.writeFile(path.join(badDir,"config","database.dump"),badDump);
      const manifestPath=path.join(badDir,"package-manifest.json"),configManifest=path.join(badDir,"config","manifest.json");
      const outer=JSON.parse(await fs.readFile(manifestPath,"utf8")),inner=JSON.parse(await fs.readFile(configManifest,"utf8"));
      const digest={bytes:badDump.length,sha256:createHash("sha256").update(badDump).digest("hex")};
      Object.assign(outer.items.find(i=>i.target==="config"),digest);Object.assign(inner,digest);
      await fs.writeFile(manifestPath,JSON.stringify(outer));await fs.writeFile(configManifest,JSON.stringify(inner));
      const badTar=path.join(root,"bad-sql-package.tar");
      execFileSync("tar",["-cf",badTar,"-C",badDir,"."]);
      const badBytes=await fs.readFile(badTar);
      const interrupted=await sendRestore(createHash("sha256").update(badBytes).digest("hex"),badBytes);
      assert.equal(interrupted.status,503,await interrupted.text()+"\n"+logs);
      const recovery=JSON.parse(await fs.readFile(path.join(data,"conf","postgres-restore-recovery.json"),"utf8"));
      assert.equal(recovery.kind,"system-package");
      assert.equal(recovery.roles.core.phase,"retained");
      const frozen=(await admin.query("SELECT oid,datallowconn FROM pg_database WHERE datname=$1",[recovery.roles.core.previous])).rows[0];
      assert.equal(frozen.oid,repeatOids.find(r=>r.datname==="einfo_core").oid);
      assert.equal(frozen.datallowconn,false);
      assert.equal((await admin.query("SELECT datallowconn FROM pg_database WHERE datname='einfo_core'")).rows[0].datallowconn,false);
      assert.equal((await fs.stat(path.join(recovery.workDir,"plan.json"))).isFile(),true);
      assert.equal((await fetch(base+"/api/operational/status",{headers:{Cookie:cookie}})).status,503);
      assert.equal((await sendRestore(completed.sha256)).status,503);
      // The fixture is disposable, but only after confirming preservation.
    }
    const staged=path.join(root,"extracted-package");await fs.mkdir(staged);
    execFileSync("tar",["-xf",packageFile,"-C",staged]);
    const entries=execFileSync("tar",["-tzf",path.join(staged,"files.tar.gz")],{encoding:"utf8"});
    assert.match(entries,/archive\/operational-core\/core-[a-f0-9-]+\.zip/);
    assert.ok(entries.split("\n").some(line=>line.endsWith("archive/operational-core/"+manualArchive.file)));
    assert.doesNotMatch(entries,/\/(?:board|protocol|vehicles-extra|vehicles-overrides)\.json/);
    assert.ok((await fs.stat(path.join(staged,"core","database.dump"))).size>0);
    for(const file of ["board.json","protocol.json","vehicles-extra.json","vehicles-overrides.json","contacts_audit.csv"])
      assert.equal(await fs.readFile(path.join(data,file),"utf8"),poison);
  }finally{
    if(child&&child.exitCode===null&&child.signalCode===null){child.kill("SIGKILL");await once(child,"exit");}
    await fs.rm(root,{recursive:true,force:true});
    if(env){
      for(const row of (await admin.query("SELECT datname FROM pg_database WHERE datname ~ '^einfo_(old|restore)_[a-f0-9]{24}$'")).rows)
        await admin.query('DROP DATABASE "'+row.datname+'"');
      for(const role of [...DATABASE_ROLES].reverse())await admin.query(`DROP DATABASE "${databaseName(role)}"`);
      for(const prefix of ["CORE","GEO","CONFIG","CHATBOT_GEO","CHATBOT_CONFIG","IMPORT","BACKUP_CORE","BACKUP_CONFIG","BACKUP_GEO"])
        await admin.query(`DROP ROLE "${env[`EINFO_DB_${prefix}_USER`]}"`);
    }
    await admin.end();
  }
});
