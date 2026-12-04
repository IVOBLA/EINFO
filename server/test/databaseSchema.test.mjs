import test from "node:test";
import assert from "node:assert/strict";
import { applyDatabaseMigrations } from "../db/schema.mjs";
const ID = "95f750bb-2277-4a86-9410-075a53e9ab21";
function fixture({ name = "einfo_core", marker = false, existing = false, role = "core", version = 0, id = ID } = {}) {
  const calls = [];
  const history = version === 1 ? [{version: 1, description: "first schema"}] : [];
  const client = {
    async query(sql, args) {
      calls.push({sql, args});
      if (sql.startsWith("SELECT current_database")) return {rows:[{name}]};
      if (sql.startsWith("SELECT to_regclass")) return {rows:[{identity:marker?"exists":null}]};
      if (sql.startsWith("SELECT EXISTS")) return {rows:[{has_objects:existing}]};
      if (sql.startsWith("SELECT logical_role")) return {rows:[{logical_role:role,installation_id:id,architecture_version:1,schema_version:version}]};
      if (sql.startsWith("SELECT version")) return {rows:history};
      return {rows:[]};
    },
  };
  return {client,calls};
}
const migration = {version:1,description:"first schema",up: c => c.query("CREATE TABLE demo(id int)")};
const run = (client, migrations=[migration]) => applyDatabaseMigrations(client,{role:"core",installationId:ID,migrations});
test("new empty database creates protected metadata and applies schema in one transaction", async () => {
  const {client,calls} = fixture();
  assert.equal(await run(client),1);
  assert.equal(calls[0].sql,"BEGIN");
  assert.match(calls[1].sql,/pg_advisory_xact_lock/);
  assert(calls.some(c=>c.sql.includes("REVOKE ALL ON SCHEMA einfo_meta FROM PUBLIC")));
  assert(calls.some(c=>c.sql==="CREATE TABLE demo(id int)"));
  assert.equal(calls.at(-1).sql,"COMMIT");
});
test("nonempty unmarked database is rejected before DDL", async () => {
  const {client,calls} = fixture({existing:true});
  await assert.rejects(run(client),/Nicht leere/);
  assert(!calls.some(c=>c.sql.startsWith("CREATE")));
  assert.equal(calls.at(-1).sql,"ROLLBACK");
});
test("wrong database name, role, installation or too-new version is rejected", async () => {
  for (const args of [{name:"einfo_geo"},{marker:true,role:"config"},{marker:true,id:"other"},{marker:true,version:2}]) {
    const {client,calls} = fixture(args);
    await assert.rejects(run(client));
    assert(!calls.some(c=>c.sql.startsWith("CREATE")));
    assert.equal(calls.at(-1).sql,"ROLLBACK");
  }
});
test("repeat installation does not reapply schema or seeds", async () => {
  const {client,calls} = fixture({marker:true,version:1});
  assert.equal(await run(client),1);
  assert(!calls.some(c=>c.sql.startsWith("CREATE")));
  assert.equal(calls.at(-1).sql,"COMMIT");
});
test("failed migration rolls back early schema/seed changes", async () => {
  const {client,calls} = fixture();
  await assert.rejects(run(client,[{...migration,up:async()=>{throw Error("seed failed")}}]),/seed failed/);
  assert.equal(calls.at(-1).sql,"ROLLBACK");
  assert(!calls.some(c=>c.sql==="COMMIT"));
});
