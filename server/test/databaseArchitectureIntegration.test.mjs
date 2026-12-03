// Run exclusively against the disposable CI PostgreSQL/PostGIS service.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { DATABASE_ROLES, createDatabaseRegistry, databaseName, readDatabaseBootstrap } from "../db/registry.mjs";
import { applyDatabaseMigrations } from "../db/schema.mjs";
import { migrationsForRole } from "../db/migrations.mjs";
import { grantRuntimePrivileges } from "../db/permissions.mjs";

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
  const createdDbs = [], createdUsers = [];
  const installationId = randomUUID();
  const env = {
    EINFO_DB_HOST: adminConfig.host, EINFO_DB_PORT: String(adminConfig.port),
    EINFO_DB_INSTALLATION_ID: installationId,
  };
  let registry;
  await admin.connect();
  try {
    for (const role of DATABASE_ROLES) {
      const db = databaseName(role);
      const exists = await admin.query("SELECT 1 FROM pg_database WHERE datname=$1",[db]);
      assert.equal(exists.rowCount,0,`Refusing to touch existing ${db}`);
    }
    for (const role of DATABASE_ROLES) {
      const db = databaseName(role);
      const user = `einfo_arch_${role}_${randomBytes(6).toString("hex")}`;
      const password = randomBytes(24).toString("hex");
      env[`EINFO_DB_${role.toUpperCase()}_USER`] = user;
      env[`EINFO_DB_${role.toUpperCase()}_PASSWORD`] = password;
      // Generated lower-case alphanumeric identifiers and hex secrets only.
      await admin.query(`CREATE ROLE "${user}" LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`);
      createdUsers.push(user);
      await admin.query(`CREATE DATABASE "${db}" TEMPLATE template0`);
      createdDbs.push(db);
      const owner = new pg.Client({...adminConfig,database:db});
      try {
        await owner.connect();
        const options = {role,installationId,migrations:migrationsForRole(role)};
        assert.equal(await applyDatabaseMigrations(owner,options),1);
        await owner.query("BEGIN");
        try {
          await grantRuntimePrivileges(owner,{role,user});
          await owner.query("COMMIT");
        } catch(error) {
          await owner.query("ROLLBACK");
          throw error;
        }
        assert.equal(await applyDatabaseMigrations(owner,options),1);
        await assert.rejects(applyDatabaseMigrations(owner,{...options,installationId:randomUUID()}), /Inkompatible/);
      } finally { await owner.end(); }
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
    // Reinstall must not overwrite changed defaults.
    const owner = new pg.Client({...adminConfig,database:"einfo_config"});
    try {
      await owner.connect();
      await applyDatabaseMigrations(owner,{role:"config",installationId,migrations:migrationsForRole("config")});
    } finally { await owner.end(); }
    await registry.withConfigDbClient(async c=>{
      assert.equal((await c.query("SELECT crew FROM public.unit_templates WHERE id='KLFA-1'")).rows[0].crew,0);
    });
  } finally {
    await registry?.pauseAndDrain();
    for (const db of createdDbs.reverse()) await admin.query(`DROP DATABASE "${db}"`);
    for (const user of createdUsers.reverse()) await admin.query(`DROP ROLE "${user}"`);
    await admin.end();
  }
});
