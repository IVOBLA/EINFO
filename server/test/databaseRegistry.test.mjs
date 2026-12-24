import test from "node:test";
import assert from "node:assert/strict";
import { DATABASE_SCHEMA_VERSIONS, DATABASE_ROLES, createDatabaseRegistry, readDatabaseBootstrap, publicDatabaseTarget } from "../db/registry.mjs";

const ID = "95f750bb-2277-4a86-9410-075a53e9ab21";
const env = () => ({
  EINFO_DB_INSTALLATION_ID: ID, EINFO_DB_HOST: "127.0.0.1",
  ...Object.fromEntries(DATABASE_ROLES.flatMap(role => [
    [`EINFO_DB_${role.toUpperCase()}_USER`, `runtime_${role}`],
    [`EINFO_DB_${role.toUpperCase()}_PASSWORD`, `secret_${role}`],
  ])),
});
function setup() {
  let e = env();
  const instances = [];
  class Pool {
    constructor(config) { this.config = config; this.clients = []; this.closed = false; instances.push(this); }
    on() {}
    async end() { this.closed = true; }
    async connect() {
      const pool = this;
      const role = this.config.database.slice(6);
      const client = {
        calls: [], released: undefined,
        async query(sql) {
          this.calls.push(sql);
          if (pool.failSql === sql) throw new Error("query failed");
          if (sql.includes("database_identity")) return { rows: [{
            database: pool.config.database, logical_role: pool.markerRole ?? role,
            installation_id: pool.markerId ?? ID, architecture_version: 1,
            schema_version: pool.markerVersion ?? DATABASE_SCHEMA_VERSIONS[role],
          }] };
          return { rows: [] };
        },
        release(discard) { this.released = discard; },
      };
      this.clients.push(client);
      return client;
    }
  }
  return { registry: createDatabaseRegistry({ Pool, loadTargets: () => readDatabaseBootstrap(e) }),
    instances, change: changes => { e = { ...e, ...changes }; } };
}
test("bootstrap has explicit fixed database names and dedicated credentials", () => {
  const targets = readDatabaseBootstrap({ ...env(), PGDATABASE: "wrong", PGUSER: "wrong", EINFO_DB_CORE_DATABASE: "wrong" });
  assert.equal(targets.core.database, "einfo_core");
  assert.equal(targets.geo.database, "einfo_geo");
  assert.equal(targets.config.database, "einfo_config");
  assert.equal(new Set(Object.values(targets).map(t => t.user)).size, 3);
  assert.doesNotMatch(JSON.stringify(publicDatabaseTarget(targets.core)), /secret|password/i);
});
test("invalid/missing bootstrap fails closed; subset allowed for restricted worker", () => {
  const e = env();
  for (const changes of [
    { EINFO_DB_INSTALLATION_ID: "invalid" },
    { EINFO_DB_CORE_PASSWORD: "" },
    { EINFO_DB_CONFIG_USER: e.EINFO_DB_CORE_USER },
    { EINFO_DB_PORT: "65536" },
    { EINFO_DB_GEO_POOL_MAX: "1000" },
    { EINFO_DB_SSL_MODE: "require" },
  ]) assert.throws(() => readDatabaseBootstrap({ ...e, ...changes }), { code: "EINFO_DATABASE_UNAVAILABLE" });
  delete e.EINFO_DB_CORE_PASSWORD;
  assert.deepEqual(Object.keys(readDatabaseBootstrap(e, ["geo"])), ["geo"]);
});
test("all clients go to the role-specific pool and verify marker before work", async () => {
  const { registry, instances } = setup();
  await registry.withCoreDbClient(c => c.query("SELECT core"));
  await registry.withConfigDbClient(c => c.query("SELECT config"));
  await registry.withGeoDbClient(c => c.query("SELECT geo"));
  await registry.withCoreDbClient(c => c.query("SELECT core again"));
  assert.deepEqual(instances.map(p => p.config.database), ["einfo_core", "einfo_config", "einfo_geo"]);
  assert.equal(instances[0].clients.length, 2);
  for (const p of instances) for (const c of p.clients) {
    assert.match(c.calls[0], /einfo_meta.database_identity/);
    assert.equal(c.released, false);
  }
});
test("wrong role, wrong installation or incompatible schema never invokes callback", async () => {
  const { registry, instances } = setup();
  await registry.withCoreDbClient(() => {});
  for (const [key, value] of [["markerRole", "geo"], ["markerId", "other"], ["markerVersion", DATABASE_SCHEMA_VERSIONS.core+1], ["markerVersion", DATABASE_SCHEMA_VERSIONS.core-1]]) {
    instances[0][key] = value;
    await assert.rejects(registry.withCoreDbClient(() => assert.fail("unexpected work")), { code: "EINFO_DATABASE_UNAVAILABLE" });
    assert.equal(instances[0].clients.at(-1).released, true);
    delete instances[0][key];
  }
});
test("credential rotation replaces pool, including password-only changes", async () => {
  const { registry, instances, change } = setup();
  await registry.withCoreDbClient(() => {});
  change({ EINFO_DB_CORE_PASSWORD: "rotated" });
  await registry.withCoreDbClient(() => {});
  assert.equal(instances.length, 2);
  assert.equal(instances[0].closed, true);
  assert.equal(instances[1].config.password, "rotated");
});
test("transactions commit on success, rollback on error and discard on failed rollback", async () => {
  const { registry, instances } = setup();
  await registry.coreTransaction(c => c.query("INSERT"));
  assert.deepEqual(instances[0].clients[0].calls.slice(1), ["BEGIN", "INSERT", "COMMIT"]);
  await assert.rejects(registry.coreTransaction(() => { throw new Error("failed"); }), /failed/);
  assert.deepEqual(instances[0].clients[1].calls.slice(1), ["BEGIN", "ROLLBACK"]);
  instances[0].failSql = "ROLLBACK";
  await assert.rejects(registry.coreTransaction(() => { throw new Error("failed"); }), /failed/);
  assert.equal(instances[0].clients[2].released, true);
});
test("maintenance prevents new acquisitions until drain and explicit resume", async () => {
  const { registry, instances } = setup();
  await registry.withCoreDbClient(() => {});
  await registry.pauseAndDrain();
  assert.equal(instances[0].closed, true);
  await assert.rejects(registry.withGeoDbClient(() => {}), /wartung/);
  await registry.resume();
  await registry.withCoreDbClient(() => {});
  assert.equal(instances.length, 2);
});

test("rollback-only Core transactions never commit and return only after confirmed rollback",async()=>{
  const {registry,instances}=setup();
  const result=await registry.coreRollbackTransaction(async c=>{await c.query("INSERT");return {verified:true};});
  assert.deepEqual(result,{verified:true});
  assert.deepEqual(instances[0].clients[0].calls.slice(1),["BEGIN","INSERT","ROLLBACK"]);
  await assert.rejects(registry.coreRollbackTransaction(()=>{throw Error("invalid");}),/invalid/);
  assert.deepEqual(instances[0].clients[1].calls.slice(1),["BEGIN","ROLLBACK"]);
  instances[0].failSql="ROLLBACK";
  for(const fn of [async()=>({verified:true}),async()=>{throw Error("invalid");}])
    await assert.rejects(registry.coreRollbackTransaction(fn),{code:"EINFO_ROLLBACK_UNCONFIRMED"});
  assert.equal(instances[0].clients[2].released,true);
  assert.equal(instances[0].clients[3].released,true);
});
test("JIT ist nur für lange Geodaten-Abfragen erlaubt", async () => {
  const { registry, instances } = setup();
  for (const role of DATABASE_ROLES) {
    const name = "with" + role[0].toUpperCase() + role.slice(1) + "DbClient";
    if (typeof registry[name] === "function") await registry[name](client => client.query("SELECT 1"));
  }
  assert.ok(instances.length >= 2);
  for (const { config } of instances) {
    assert.match(config.options, /^-c search_path=pg_catalog,public/);
    assert.equal(config.options.includes("-c jit=off"), config.database !== "einfo_geo", config.database);
  }
});
