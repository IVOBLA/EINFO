import test from "node:test";
import assert from "node:assert/strict";
import { provisionDatabaseArchitecture } from "../db/provision.mjs";

function fixture({ found=[], roles=[], version="160006" }={}) {
  const statements=[];
  const admin={query:async(sql)=>{
    statements.push(sql);
    if(sql==="SHOW server_version_num")return {rows:[{server_version_num:version}]};
    if(sql.includes("FROM pg_database"))return {rows:found.map(datname=>({datname}))};
    if(sql.includes("FROM pg_roles"))return {rows:roles.map(rolname=>({rolname}))};
    return {rows:[]};
  }};
  const connectOwner=async()=>assert.fail("Keine Verbindung zu unzulässigem Ziel");
  return {admin,connectOwner,statements};
}
for(const [name, options, expectation] of [
  ["legacy",{found:["einfo_osm"]},/Altdatenbank/],
  ["partial",{found:["einfo_core"]},/unvollständiges/],
  ["role collision",{roles:["einfo_core_runtime"]},/unvollständiges/],
  ["PG 14",{version:"140005"},/PostgreSQL 15/],
]) {
  test("Installer fail-closed: "+name,async()=>{
    const f=fixture(options);
    await assert.rejects(provisionDatabaseArchitecture(f),expectation);
    assert.ok(!f.statements.some(s=>/^(CREATE|DROP|ALTER|GRANT|REVOKE) /.test(s)));
    assert.equal(f.statements.at(-1),"SELECT pg_advisory_unlock(71356, 399)");
  });
}
test("Installer rejects a bootstrap without its databases",async()=>{
  const f=fixture();
  await assert.rejects(provisionDatabaseArchitecture({...f,suppliedBootstrap:{}}),/Bootstrap ohne/);
  assert.ok(!f.statements.some(s=>s.startsWith("CREATE")));
});
test("deployment refuses to initialize a new or empty cluster",async()=>{
  const f=fixture();
  await assert.rejects(provisionDatabaseArchitecture({...f,allowFresh:false}),/Upgrade benötigt/);
  assert.ok(!f.statements.some(s=>s.startsWith("CREATE")));
});
