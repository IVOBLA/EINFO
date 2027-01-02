// Update- und Wiederherstellungsmatrix des optionalen KI-Benchmarks (Folge-PR
// 3.6). Only on the disposable CI PostgreSQL: real migrations, real dumps of
// the read-only backup accounts and the production database replacement.
// The result is documented in docs/INSTALLATION.md.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {randomUUID} from "node:crypto";
import {provisionDatabaseArchitecture} from "../db/provision.mjs";
import {applyDatabaseMigrations} from "../db/schema.mjs";
import {migrationsForRole} from "../db/migrations.mjs";
import {DATABASE_ROLES,DATABASE_SCHEMA_VERSIONS,createDatabaseRegistry,databaseName,readDatabaseBootstrap} from "../db/registry.mjs";
import {replaceDatabase} from "../services/postgresRestoreSwap.js";
import {databaseEnv,run,restoreSql} from "../services/postgresRestoreTools.mjs";
import {changeBenchmarkInstallation,inspectBenchmarkInstallation} from "../../modules/ki-benchmark/lifecycle.mjs";
import {verifyNoDatabaseSessions} from "../../modules/ki-benchmark/installerGate.mjs";
import {changeExecutionGrant} from "../../modules/ki-benchmark/executionGrant.mjs";
import {FAILURES} from "../../modules/ki-benchmark/failureCatalog.mjs";
import {createBenchmarkRepository} from "../../modules/ki-benchmark/repository.mjs";

const RUN="11111111-2222-4333-8444-000000000001",CASE="11111111-2222-4333-8444-000000000002";
const migration=name=>fs.readFile(new URL("../../modules/ki-benchmark/migrations/"+name+".sql",import.meta.url),"utf8");
// Complete public inventory: relations with columns, constraints, functions,
// types and all privileges. "remove" must restore exactly this state.
const inventory=async db=>(await db.query(`
  SELECT 'relation' AS kind,c.relname::text AS name,c.relkind::text AS detail,c.relacl::text AS acl,pg_get_userbyid(c.relowner)::text AS owner,
    (SELECT string_agg(a.attname||':'||format_type(a.atttypid,a.atttypmod)||':'||coalesce(a.attacl::text,''),',' ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped) AS extra
    FROM pg_class c WHERE c.relnamespace='public'::regnamespace
  UNION ALL SELECT 'constraint',conname::text,contype::text,pg_get_constraintdef(oid),'','' FROM pg_constraint WHERE connamespace='public'::regnamespace
  UNION ALL SELECT 'function',proname::text,pg_get_function_identity_arguments(oid),proacl::text,pg_get_userbyid(proowner)::text,md5(prosrc) FROM pg_proc WHERE pronamespace='public'::regnamespace
  UNION ALL SELECT 'type',typname::text,typtype::text,typacl::text,pg_get_userbyid(typowner)::text,'' FROM pg_type WHERE typnamespace='public'::regnamespace
  ORDER BY 1,2,3,4`)).rows
  // pg_dump/pg_restore only flattens redundant brackets in CHECK expressions.
  .map(row=>row.kind==="constraint"?{...row,acl:row.acl.replace(/[()]/g,"")}:row);
// Compact message instead of the complete inventory.
const same=(actual,expected)=>{
  const a=actual.map(row=>JSON.stringify(row)),e=expected.map(row=>JSON.stringify(row)),left=new Set(a),right=new Set(e);
  assert.deepEqual({added:a.filter(x=>!right.has(x)).slice(0,5),missing:e.filter(x=>!left.has(x)).slice(0,5),count:a.length},{added:[],missing:[],count:e.length});
};
const moduleObjects=rows=>rows.filter(row=>row.name.includes("ki_benchmark"));

test("KI-Benchmark: Update- und Wiederherstellungsmatrix",{skip:process.env.EINFO_DB_INTEGRATION!=="1",timeout:480000},async t=>{
  // Safety guard: disposable CI cluster only, never an existing installation.
  assert.equal(process.env.PGHOST,"127.0.0.1");
  assert.equal(process.env.PGUSER,"einfo_ci");
  assert.equal(process.env.PGDATABASE,"einfo_ci");
  const {default:pg}=await import("pg");
  const cfg={host:"127.0.0.1",port:Number(process.env.PGPORT||5432),user:"einfo_ci",password:process.env.PGPASSWORD,sslMode:"disabled"};
  const client=(config,database)=>new pg.Client({host:config.host,port:config.port,user:config.user,password:config.password,database});
  const connect=async database=>{const db=client(cfg,database);await db.connect();return db;};
  const admin=await connect("einfo_ci"),root=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-matrix-"));
  let env,core,config;
  const open=async()=>{core=await connect("einfo_core");config=await connect("einfo_config");};
  const close=async()=>{await core?.end();await config?.end();core=config=undefined;};
  const deps=()=>({core,config,verifyStopped:async()=>{
    for(let i=0;i<100;i++){if(await verifyNoDatabaseSessions({core,config}))return true;await new Promise(r=>setTimeout(r,20));}
    return false;
  }});
  const change=action=>changeBenchmarkInstallation({...deps(),action});
  const versions=async()=>Promise.all([[core,"core"],[config,"config"]].map(async([db,role])=>
    (await db.query("SELECT to_regclass($1) AS t",["public.ki_benchmark_"+role+"_version"])).rows[0].t?
      (await db.query("SELECT version FROM public.ki_benchmark_"+role+"_version")).rows[0].version:0));
  // Revision state as written by the released module versions, with data.
  async function seed(coreRevision,configRevision){
    for(let r=1;r<=coreRevision;r++)await core.query(await migration("core-00"+r));
    if(coreRevision){
      await core.query("INSERT INTO public.ki_benchmark_runs(id,status,plan,next_index,catalog_version,created_by) VALUES($1,'completed','[{\"index\":0}]',1,'alt','ci')",[RUN]);
      await core.query("INSERT INTO public.ki_benchmark_results(run_id,case_index,result) VALUES($1,0,'{\"raw\":\"fiktiv\"}')",[RUN]);
      if(coreRevision>1)await core.query("INSERT INTO public.ki_benchmark_reviews(run_id,case_index,revision,actor_id,facts_valid,context_valid,note) VALUES($1,0,1,'ci',true,true,'fiktiv')",[RUN]);
    }
    for(let r=1;r<=configRevision;r++)await config.query(await migration("config-00"+r));
    if(configRevision){
      await config.query("INSERT INTO public.ki_benchmark_custom_cases(id,definition) VALUES($1,'{\"version\":\"alt\",\"task\":\"chat\"}')",[CASE]);
      if(configRevision>1)await config.query("INSERT INTO public.ki_benchmark_execution_log(enabled,previous,system_user_name,host_name) VALUES(false,false,'ci','ci')");
    }
  }
  const data=async()=>({
    runs:(await core.query("SELECT id,status,plan,next_index,catalog_version FROM public.ki_benchmark_runs ORDER BY id")).rows,
    results:(await core.query("SELECT run_id,case_index,result FROM public.ki_benchmark_results ORDER BY run_id,case_index")).rows,
    reviews:(await core.query("SELECT run_id,revision,note,facts_valid FROM public.ki_benchmark_reviews ORDER BY revision")).rows,
    cases:(await config.query("SELECT id,definition,enabled FROM public.ki_benchmark_custom_cases ORDER BY id")).rows,
    log:(await config.query("SELECT enabled,previous,system_user_name FROM public.ki_benchmark_execution_log ORDER BY id")).rows});
  const assertData=(actual,coreRevision,configRevision)=>assert.deepEqual([actual.runs.length,actual.results.length,actual.reviews.length,actual.cases.length,actual.log.length],
    [coreRevision?1:0,coreRevision?1:0,coreRevision>1?1:0,configRevision?1:0,configRevision>1?1:0]);
  // The unprivileged runtime accounts can use the module after every path.
  async function usable({grant=true}={}){
    const registry=createDatabaseRegistry({Pool:pg.Pool,loadTargets:()=>readDatabaseBootstrap(env)});
    try{
      const repository=createBenchmarkRepository(registry);
      assert.equal(await repository.isInstalled(),true);
      await repository.listRuns();await repository.listCustomCases();
      if(grant){
        assert.equal((await repository.setExecutionGrant({enabled:true,esasUser:"CI",systemUser:"esas",host:"ci"})).enabled,true);
        await repository.setExecutionGrant({enabled:false,esasUser:"CI",systemUser:"esas",host:"ci"});
      }
      await assert.rejects(registry.configTransaction(c=>c.query("UPDATE public.ki_benchmark_settings SET enabled=true")),{code:"42501"});
    }finally{await registry.pauseAndDrain();}
  }
  async function dump(role,name){
    const file=path.join(root,name+"-"+role+".dump"),prefix="EINFO_DB_BACKUP_"+role.toUpperCase()+"_";
    const backup={...cfg,user:env[prefix+"USER"],password:env[prefix+"PASSWORD"]};
    await run("pg_dump",["--no-password","--host",cfg.host,"--port",String(cfg.port),"--username",backup.user,"--dbname",databaseName(role),
      "--format=custom","--compress=1","--file",file],databaseEnv(backup));
    return file;
  }
  async function restore(role,file){
    const expected=readDatabaseBootstrap(env)[role],dir=await fs.mkdtemp(path.join(root,"restore-"));
    await replaceDatabase({cfg:{...cfg,database:databaseName(role)},expected,file,dir,env:databaseEnv(cfg),run,connect:client,restoreSql});
  }
  const backup=async name=>({core:await dump("core",name),config:await dump("config",name)});
  const restoreBoth=async files=>{await close();for(const role of ["core","config"])await restore(role,files[role]);await open();};
  try{
    env=await provisionDatabaseArchitecture({admin,connectOwner:connect,host:cfg.host,port:cfg.port});
    await open();
    const clean={core:await inventory(core),config:await inventory(config)};
    assert.deepEqual([...moduleObjects(clean.core),...moduleObjects(clean.config)],[]);
    const assertClean=async()=>{
      same(await inventory(core),clean.core);
      same(await inventory(config),clean.config);
      assert.equal((await config.query("SELECT to_regprocedure('public.ki_benchmark_set_execution(boolean,text,text,text)') AS f")).rows[0].f,null);
      assert.equal((await core.query("SELECT to_regprocedure('public.ki_benchmark_delete_run(uuid)') AS f")).rows[0].f,null);
    };

    await t.test("Modulrevision: jeder Core-/Config-Stand (Core 0 bis 5, Config 0 bis 3) wird verlustfrei auf 5/3 gehoben und rückstandsfrei entfernt",async()=>{
      for(let c=0;c<=5;c++)for(let k=0;k<=3;k++){
        await seed(c,k);
        assert.deepEqual(await versions(),[c,k]);
        assert.deepEqual((await change("install")).current,{installed:true,partial:false},c+"/"+k);
        assert.deepEqual(await versions(),[5,3]);
        assertData(await data(),c,k);
        // Repeating the installation is a repair without data loss.
        const before=await data();
        await change("install");
        assert.deepEqual(await data(),before);
        if(c===k)await usable();
        assert.deepEqual((await change("remove")).current,{installed:false,partial:false});
        await assertClean();
      }
    });
    await t.test("Abbruch an jeder Stelle: Datenbank bleibt auf altem oder neuem Stand, Wiederholung schließt ab",async()=>{
      // Fails before the n-th statement of the complete action over both DBs.
      const interrupted=async(action,n)=>{
        let count=0;
        const wrap=db=>new Proxy(db,{get:(target,key)=>key!=="query"?target[key]:(...args)=>{
          if(args[0]!=="ROLLBACK"&&++count===n)throw Error("CI-Abbruch");
          return target.query(...args);
        }});
        try{await changeBenchmarkInstallation({core:wrap(core),config:wrap(config),action,verifyStopped:deps().verifyStopped});return false;}
        catch(error){if(error.message!=="CI-Abbruch")throw error;return true;}
      };
      for(const revision of [0,1,2,3,4]){
        let points=0;
        for(let n=1;;n++){
          await seed(revision,Math.min(revision,3));
          const stopped=await interrupted("install",n);
          for(const [i,version] of (await versions()).entries())assert.ok([[revision,Math.min(revision,3)][i],[5,3][i]].includes(version),"gemischter Stand "+version);
          if(stopped){points++;assert.deepEqual((await change("install")).current,{installed:true,partial:false});}
          assertData(await data(),revision,Math.min(revision,3));
          await change("remove");
          await assertClean();
          if(!stopped)break;
        }
        assert.ok(points>10);
      }
      let points=0;
      for(let n=1;;n++){
        await seed(3,3);await change("install");
        const stopped=await interrupted("remove",n);
        for(const [i,version] of (await versions()).entries())assert.ok([0,[5,3][i]].includes(version));
        if(stopped){points++;await change("remove");}
        await assertClean();
        if(!stopped)break;
      }
      assert.ok(points>10);
    });
    await t.test("ESAS-Update von Config 45 auf den neuen Stand mit und ohne Modul",async()=>{
      assert.equal(DATABASE_SCHEMA_VERSIONS.config,53);
      const migrations=migrationsForRole("config");
      for(const withModule of [false,true]){
        // Migrations accept only the real name; the provisioned database waits.
        await config.end();
        await admin.query("ALTER DATABASE einfo_config RENAME TO einfo_matrix_config");
        try{
          await admin.query("CREATE DATABASE einfo_config TEMPLATE template0");
          config=await connect("einfo_config");
          const installationId=randomUUID();
          await applyDatabaseMigrations(config,{role:"config",installationId,migrations:migrations.slice(0,45)});
          let before;
          if(withModule){await seed(0,3);before=(await config.query("SELECT * FROM public.ki_benchmark_custom_cases")).rows;}
          const objects=moduleObjects(await inventory(config));
          await applyDatabaseMigrations(config,{role:"config",installationId,migrations});
          assert.equal((await config.query("SELECT schema_version FROM einfo_meta.database_identity")).rows[0].schema_version,DATABASE_SCHEMA_VERSIONS.config);
          assert.deepEqual(moduleObjects(await inventory(config)),objects);
          assert.equal(objects.length>0,withModule);
          if(withModule)assert.deepEqual((await config.query("SELECT * FROM public.ki_benchmark_custom_cases")).rows,before);
        }finally{
          await config.end().catch(()=>{});
          await admin.query("DROP DATABASE IF EXISTS einfo_config");
          await admin.query("ALTER DATABASE einfo_matrix_config RENAME TO einfo_config");
          config=await connect("einfo_config");
        }
      }
      await assertClean();
    });
    await t.test("Rücksicherung mit und ohne Modultabellen, ältere Modulrevision und Rückkehr zur Vorher-Sicherung",async()=>{
      const withoutModule=await backup("ohne-modul");
      await seed(2,2);
      const older=await backup("revision-2");
      await change("install");
      await changeExecutionGrant({...deps(),enabled:true,operator:{user:"ci",host:"ci"}});
      const saved=await data(),withModule=await backup("mit-modul");

      // Installed module, backup without module tables: ESAS stays usable,
      // the module reports "not installed"; install adds it again.
      await restoreBoth(withoutModule);
      await assertClean();
      assert.deepEqual(await inspectBenchmarkInstallation({core,config}),{installed:false,partial:false});
      await change("install");await usable();await change("remove");await assertClean();

      // Removed module, backup with module: complete with data, rights and
      // the grant as saved, so the grant has to be checked afterwards.
      await restoreBoth(withModule);
      assert.deepEqual(await inspectBenchmarkInstallation({core,config}),{installed:true,partial:false});
      assert.deepEqual(await data(),saved);
      assert.equal((await config.query("SELECT enabled FROM public.ki_benchmark_settings")).rows[0].enabled,true);
      await changeExecutionGrant({...deps(),enabled:false,operator:{user:"ci",host:"ci"}});
      await usable();

      // Backup of an older module revision: installed again with data.
      await restoreBoth(older);
      assert.deepEqual(await versions(),[2,2]);
      await change("install");
      assert.deepEqual(await versions(),[5,3]);
      assertData(await data(),2,2);
      await usable();

      // Only one database restored: recognised as partial and repaired.
      await close();await restore("config",withoutModule.config);await open();
      assert.deepEqual(await inspectBenchmarkInstallation({core,config}),{installed:false,partial:true});
      await change("install");
      assert.equal((await data()).runs.length,1);

      // Rollback of the whole update with the backup taken before it.
      await restoreBoth(withoutModule);
      await assertClean();
    });
    await t.test("Fehlergrund bleibt über einen Neustart, nur Katalogwerte, Rückkehr zu Revision 4",async()=>{
      await seed(4,3);
      await core.query("UPDATE public.ki_benchmark_runs SET status='failed'");
      await change("install");
      const id="11111111-2222-4333-8444-000000000009";
      await core.query("INSERT INTO public.ki_benchmark_runs(id,status,plan,catalog_version,created_by) VALUES($1,'queued','[{\"index\":0}]','ci','ci')",[id]);
      // A new registry each time stands for a restarted ESAS server.
      const server=async work=>{
        const registry=createDatabaseRegistry({Pool:pg.Pool,loadTargets:()=>readDatabaseBootstrap(env)});
        try{return await work(createBenchmarkRepository(registry));}finally{await registry.pauseAndDrain();}
      };
      const failure=()=>server(async r=>(await r.listRuns()).find(run=>run.id===id).failure);
      const lease={operationId:id,withTransactionFence:(transaction,work)=>transaction(work)};
      assert.equal(await server(async r=>(await r.listRuns()).find(run=>run.id===RUN).failure.text),"Grund nicht erfasst");
      assert.equal(await server(r=>r.recordRefusal(id,"EXTERNAL_ACCESS")),true);
      assert.deepEqual(await failure(),{code:"EXTERNAL_ACCESS",...FAILURES.EXTERNAL_ACCESS});
      await server(r=>r.start(id,lease));
      assert.equal(await failure(),undefined);
      assert.equal(await server(r=>r.recordRefusal(id,"TIMEOUT")),false);
      await server(r=>r.finish(id,"failed",lease,"TIMEOUT"));
      assert.deepEqual(await failure(),{code:"TIMEOUT",...FAILURES.TIMEOUT});
      for(const set of ["failure_code='Freitext'","failure_hint=NULL","failure_hint=repeat('x',301)","status='running'"])
        await assert.rejects(core.query("UPDATE public.ki_benchmark_runs SET "+set+" WHERE id=$1",[id]),{code:"23514"},set);
      await core.query(await migration("core-remove-005"));
      assert.deepEqual(await versions(),[4,3]);
      assert.equal(await failure().then(f=>f.text),"Grund nicht erfasst");
      await change("install");assert.deepEqual(await versions(),[5,3]);
      await change("remove");await assertClean();
    });
    await t.test("offene Wartung oder laufender Benchmark sperrt Entfernen und Installation",async()=>{
      await change("install");
      await core.query("INSERT INTO public.ki_benchmark_runs(id,status,plan,catalog_version,created_by) VALUES($1,'recovery','[]','ci','ci')",[RUN]);
      await assert.rejects(change("remove"),{status:409});
      assert.deepEqual(await versions(),[5,3]);
      await core.query("DELETE FROM public.ki_benchmark_runs");
      await change("remove");
      await assertClean();
    });
  }finally{
    await close().catch(()=>{});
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
