// Run exclusively against the disposable CI PostgreSQL/PostGIS service.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DATABASE_ROLES, createDatabaseRegistry, databaseName, readDatabaseBootstrap } from "../db/registry.mjs";
import { applyDatabaseMigrations } from "../db/schema.mjs";
import { migrationsForRole } from "../db/migrations.mjs";
import { provisionDatabaseArchitecture } from "../db/provision.mjs";
import { chatbotDatabaseEnvironment } from "../db/workerEnvironment.mjs";

test("three real PostgreSQL databases: schema/seed repeatability, isolation and runtime grants", {
  skip: process.env.EINFO_DB_INTEGRATION !== "1",
  timeout: 120000,
}, async () => {
  // Safety guard: no production use, no DROP of a pre-existing DB or role.
  assert.equal(process.env.PGHOST, "127.0.0.1");
  assert.equal(process.env.PGUSER, "einfo_ci");
  assert.equal(process.env.PGDATABASE, "einfo_ci");
  const { default: pg } = await import("pg");
  const adminConfig = { host: "127.0.0.1", port: Number(process.env.PGPORT || 5432),
    user: "einfo_ci", database: "einfo_ci", password: process.env.PGPASSWORD };
  const admin = new pg.Client(adminConfig);
  let env, registry, chatbot;
  const connectOwner=async database=>{
    const owner=new pg.Client({...adminConfig,database});
    await owner.connect();
    return owner;
  };
  await admin.connect();
  try {
    env=await provisionDatabaseArchitecture({admin,connectOwner,host:adminConfig.host,port:adminConfig.port});
    const installationId=env.EINFO_DB_INSTALLATION_ID;
    for(const role of DATABASE_ROLES){
      const owner=await connectOwner(databaseName(role));
      try {
        if(role==="core"){
          assert.equal((await owner.query("SELECT active FROM public.scenario_state")).rows[0].active,false);
          assert.equal((await owner.query("SELECT count(*)::int AS n FROM public.board_columns")).rows[0].n,3);
          assert.equal((await owner.query("SELECT count(*)::int AS n FROM public.incidents")).rows[0].n,0);
        }
        if(role==="config")assert.equal((await owner.query("SELECT count(*)::int AS n FROM public.users")).rows[0].n,0);
        await assert.rejects(applyDatabaseMigrations(owner,{role,installationId:randomUUID(),migrations:migrationsForRole(role)}),/Inkompatible/);
      }finally{await owner.end();}
    }
    const targets = readDatabaseBootstrap(env);
    registry = createDatabaseRegistry({Pool:pg.Pool,loadTargets:()=>targets});
    const count = async (client,table)=>Number((await client.query(`SELECT count(*) FROM ${table}`)).rows[0].count);
    await registry.withCoreDbClient(async c=>{
      assert.equal(await count(c,"public.einfo_etb"),0);
      assert.equal(await count(c,"public.einfo_etb_candidates"),0);
      assert.equal((await c.query("SELECT to_regclass('public.contacts') AS t")).rows[0].t,null);
      await assert.rejects(c.query("UPDATE einfo_meta.database_identity SET schema_version=2"),{code:"42501"});
      await assert.rejects(c.query("CREATE TABLE public.unauthorized(id int)"),{code:"42501"});
    });
    await registry.withConfigDbClient(async c=>{
      assert.equal(await count(c,"public.unit_templates"),62);
      assert.equal(await count(c,"public.incident_types"),6);
      assert.equal(await count(c,"public.roles"),6);
      assert.equal(await count(c,"public.group_locations"),4);
      assert.equal(await count(c,"public.einfo_chatbot_config"),2);
      assert.equal(await count(c,"public.einfo_etb_rules"),1);
      assert.equal((await c.query("SELECT to_regclass('public.einfo_etb') AS t")).rows[0].t,null);
      await c.query("UPDATE public.unit_templates SET crew=0 WHERE id='KLFA-1'");
    });
    await registry.withGeoDbClient(async c=>{
      assert.equal(await count(c,"einfo_local.web_places"),0);
      assert.equal((await c.query("SELECT public.ST_SRID(public.ST_SetSRID(public.ST_Point(14,46),4326)) AS srid")).rows[0].srid,4326);
    });
    for (const role of DATABASE_ROLES) {
      for (const other of DATABASE_ROLES.filter(r=>r!==role)) {
        const t = targets[role];
        const cross = new pg.Client({host:t.host,port:t.port,database:databaseName(other),user:t.user,password:t.password});
        try { await assert.rejects(cross.connect(),{code:"42501"}); }
        finally { await cross.end().catch(()=>{}); }
      }
    }
    chatbot=createDatabaseRegistry({Pool:pg.Pool,roles:["geo","config"],
      loadTargets:()=>readDatabaseBootstrap(chatbotDatabaseEnvironment(env),["geo","config"])});
    await chatbot.withConfigDbClient(async c=>{
      assert.equal(await count(c,"public.einfo_chatbot_config"),2);
      await assert.rejects(c.query("SELECT * FROM public.contacts"),{code:"42501"});
      await assert.rejects(c.query("UPDATE public.einfo_chatbot_config SET value='[]'"),{code:"42501"});
    });
    await chatbot.withGeoDbClient(async c=>{
      assert.equal(await count(c,"einfo_local.web_places"),0);
      await assert.rejects(c.query("CREATE TABLE public.unauthorized(id int)"),{code:"42501"});
    });
    await assert.rejects(chatbot.withCoreDbClient(()=>assert.fail("no Core access")),/nicht freigegeben/);
    const importer = new pg.Client({host:targets.geo.host,port:targets.geo.port,
      database:"einfo_geo",user:env.EINFO_DB_IMPORT_USER,password:env.EINFO_DB_IMPORT_PASSWORD});
    try{
      await importer.connect();
      assert.equal((await importer.query("SELECT logical_role FROM einfo_meta.database_identity")).rows[0].logical_role,"geo");
      await importer.query("CREATE TABLE einfo.architecture_ci_import(id int)");
      await importer.query("INSERT INTO einfo.architecture_ci_import VALUES(1)");
      await assert.rejects(importer.query("DROP TABLE einfo_local.web_places"),{code:"42501"});
      await assert.rejects(importer.query("UPDATE einfo_meta.database_identity SET schema_version=2"),{code:"42501"});
      await registry.withGeoDbClient(async c=>assert.equal(await count(c,"einfo.architecture_ci_import"),1));
      await chatbot.withGeoDbClient(async c=>assert.equal(await count(c,"einfo.architecture_ci_import"),1));
    }finally{await importer.end();}
    // The same installer entry point must preserve changed defaults.
    assert.deepEqual(await provisionDatabaseArchitecture({admin,connectOwner,suppliedBootstrap:env}),env);
    await registry.withConfigDbClient(async c=>{
      assert.equal((await c.query("SELECT crew FROM public.unit_templates WHERE id='KLFA-1'")).rows[0].crew,0);
    });
  } finally {
    await registry?.pauseAndDrain();
    await chatbot?.pauseAndDrain();
    // Only clean up objects proven to have been created by a successful
    // provision invocation. A failed/partial cluster is disposable in CI.
    if(env){
      for(const role of [...DATABASE_ROLES].reverse())await admin.query(`DROP DATABASE "${databaseName(role)}"`);
      for(const prefix of ["CORE","GEO","CONFIG","CHATBOT_GEO","CHATBOT_CONFIG","IMPORT","BACKUP_CORE","BACKUP_CONFIG","BACKUP_GEO"]){
        await admin.query(`DROP ROLE "${env[`EINFO_DB_${prefix}_USER`]}"`);
      }
    }
    await admin.end();
  }
});
