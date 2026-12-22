import test from "node:test";
import assert from "node:assert/strict";
import { migrationsForRole } from "../db/migrations.mjs";
import { grantRuntimePrivileges } from "../db/permissions.mjs";
import {seedSourceFiles,readRepositorySeeds} from "../db/seedData.mjs";
import { DEFAULT_ETB_RULES } from "../utils/etbAutomation.mjs";

test("separate initial SQL migrations and config-only ETB rules", async () => {
  const sql = {};
  for (const role of ["core","geo","config"]) {
    const calls = [];
    await migrationsForRole(role)[0].up({query:async (...args)=>calls.push(args)});
    sql[role] = calls[0][0];
    if (role === "config") assert.deepEqual(JSON.parse(calls[1][1][0]),DEFAULT_ETB_RULES);
  }
  assert.match(sql.core,/CREATE TABLE public\.einfo_etb_candidates/);
  assert.doesNotMatch(sql.core,/CREATE TABLE public\.einfo_etb_rules|CREATE EXTENSION|CREATE TABLE public\.contacts/);
  assert.match(sql.config,/CREATE TABLE public\.contacts/);
  assert.match(sql.config,/CREATE TABLE public\.einfo_etb_rules/);
  assert.doesNotMatch(sql.config,/CREATE EXTENSION|CREATE TABLE public\.einfo_etb\s*\(/);
  assert.match(sql.geo,/CREATE EXTENSION postgis/);
  assert.match(sql.geo,/CREATE TABLE einfo_local\.web_places/);
  assert.doesNotMatch(sql.geo,/CREATE TABLE public\.contacts|CREATE TABLE public\.einfo_etb/);
});
test("only role-specific DML and marker-read rights are granted", async () => {
  for (const role of ["core","geo","config"]) {
    const calls = [];
    const client = {query:async sql=>{
      calls.push(sql);
      return {rows:[{database:`einfo_${role}`,rolcanlogin:true,rolsuper:false,rolcreatedb:false,rolcreaterole:false,rolreplication:false,rolbypassrls:false,has_membership:false,owns_database:false}]};
    }};
    await grantRuntimePrivileges(client,{role,user:`runtime_${role}`});
    const all = calls.join("\n");
    assert.match(all,/GRANT SELECT ON einfo_meta\.database_identity/);
    assert.doesNotMatch(all,/GRANT (?:ALL|CREATE|TRUNCATE)|GRANT .*UPDATE.*einfo_meta/);
    if (role!=="core") assert.doesNotMatch(all,/GRANT .*public\.einfo_etb_candidates/);
    if(role!=="core")assert.doesNotMatch(all,/lock_exclusive_maintenance|begin_maintenance_probe/);
    if(role==="core"){
      assert.match(all,/GRANT SELECT, UPDATE ON TABLE public\.scenario_state/);
      assert.match(all,/GRANT SELECT, INSERT ON TABLE public\.incident_history/);
      assert.match(all,/GRANT UPDATE\(state\) ON TABLE public\.attachment_references/);
      assert.match(all,/GRANT EXECUTE ON FUNCTION public\.lock_operational_archive/);
      assert.match(all,/public\.begin_maintenance_probe\(uuid,uuid\)/);
      assert.match(all,/public\.lock_exclusive_maintenance\(uuid,uuid\) TO "runtime_core"/);
      assert.doesNotMatch(all,/GRANT [^\n;]*UPDATE[^\n;]*public\.exclusive_maintenance/);
      assert.doesNotMatch(all,/GRANT [^\n]*(?:DELETE|UPDATE)[^\n]*public\.(?:operational_audit|incident_history|task_history|protocol_history|protocol_print_history)/);
    }
    if (role!=="config") assert.doesNotMatch(all,/GRANT .*public\.contacts/);
  }
});
test("privileged runtime role and invalid SQL identifier rejected before privilege changes", async () => {
  const calls=[];
  const client={query:async sql=>{calls.push(sql);return {rows:[{database:"einfo_core",rolcanlogin:true,rolsuper:true}]}}};
  await assert.rejects(grantRuntimePrivileges(client,{role:"core",user:'bad";drop'}),/Rollenname/);
  assert.equal(calls.length,0);
  await assert.rejects(grantRuntimePrivileges(client,{role:"core",user:"runtime_core"}),/unzulässige/);
  assert.equal(calls.length,1);
});

test("installer defaults are version-controlled separately from runtime data", async()=>{
  assert.ok(seedSourceFiles.every(p=>p.startsWith("server/db/seeds/")));
  const seeds=await readRepositorySeeds();
  assert.equal(seeds.units.length,62);
  assert.equal(seeds.types.length,6);
  assert.equal(seeds.autoPrint.enabled,false);
});

test("protected installer staging contains all late migration seeds",async()=>{
  const fs=await import("node:fs/promises");
  const os=await import("node:os");
  const path=await import("node:path");
  const {fileURLToPath,pathToFileURL}=await import("node:url");
  const {execFileSync}=await import("node:child_process");
  const stage=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-db-stage-"));
  try{
    execFileSync(process.execPath,[fileURLToPath(new URL("../scripts/stageDatabaseInstaller.mjs",import.meta.url)),stage]);
    const staged=await import(pathToFileURL(path.join(stage,"server/db/migrations.mjs")).href);
    const calls=[];
    for(const migration of staged.migrationsForRole("config").slice(1))
      await migration.up({query:async (...args)=>calls.push(args)});
    const pegel=calls.find(([sql])=>sql.includes("VALUES('pegel'"));
    assert.deepEqual(JSON.parse(pegel[1][0]).source,["ktn-abfluss","ktn-see"]);
    assert.ok(calls.some(([,parameters])=>parameters?.[0]==="server/db/seeds/pegel.defaults.json"));
    assert.equal(calls.filter(([sql])=>sql.includes("INSERT INTO public.scenario_templates")).length,5);
  }finally{await fs.rm(stage,{recursive:true,force:true});}
});

test("archive reset functions revoke public execution and delete only the fixed Core tables",async()=>{
  let sql;
  await migrationsForRole("core").find(m=>m.version===15).up({query:async value=>{sql=value;}});
  assert.match(sql,/SECURITY DEFINER SET search_path=pg_catalog/);
  assert.match(sql,/REVOKE ALL ON FUNCTION public\.reset_archived_operational_workspace/);
  assert.match(sql,/current_state\.active OR current_state\.scenario_id IS DISTINCT FROM expected_id/);
  const {OPERATIVE_TABLES}=await import("../services/operationalInitialSetup.mjs");
  assert.deepEqual([...sql.matchAll(/DELETE FROM public\.(\w+);/g)].map(m=>m[1]),[...OPERATIVE_TABLES]);
});

test("every supported migration is ordered and has a contiguous version",()=>{
  for(const role of ["core","config","geo"]){
    const chain=migrationsForRole(role);
    assert.deepEqual(chain.map(m=>m.version),Array.from({length:chain.length},(_,i)=>i+1),role);
  }
});

test("exclusive maintenance is added after existing Lagekarte and resource migrations",async()=>{
  const migrations=migrationsForRole("core");
  const sql=new Map();
  for(const version of [29,30,31,32]){
    await migrations.find(m=>m.version===version).up({query:async value=>sql.set(version,value)});
  }
  assert.match(sql.get(29),/CREATE UNIQUE INDEX incidents_map_link_lid_idx/);
  assert.match(sql.get(32),/CREATE TABLE public\.exclusive_maintenance/);
  assert.match(sql.get(32),/lease_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid\(\)/);
  assert.match(sql.get(32),/CREATE FUNCTION public\.lock_exclusive_maintenance\(expected_operation uuid, expected_lease uuid\)/);
  assert.match(sql.get(32),/SECURITY DEFINER SET search_path=pg_catalog/);
  assert.match(sql.get(32),/operation_id=expected_operation AND lease_id=expected_lease\s+FOR KEY SHARE/);
  assert.match(sql.get(32),/REVOKE ALL ON FUNCTION public\.lock_exclusive_maintenance\(uuid,uuid\) FROM PUBLIC/);
  for(const version of [29,30,31])assert.doesNotMatch(sql.get(version),/exclusive_maintenance/);
  assert.match(sql.get(32),/BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON/);
  assert.doesNotMatch(sql.get(32),/DROP|TRUNCATE(?! ON %s FOR EACH STATEMENT)|DELETE FROM/);
  assert.match(sql.get(32),/FOR SHARE NOWAIT/);
  assert.match(sql.get(32),/FOR UPDATE NOWAIT/);
  assert.match(sql.get(32),/DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN \(NEW.probe_xid IS NOT NULL\)/);
  assert.match(sql.get(32),/REVOKE ALL ON FUNCTION public\.begin_maintenance_probe\(uuid,uuid\) FROM PUBLIC/);
});

test("Config and Geo bar concurrent writes and reserve control only for the server role",async()=>{
  for(const [role,version] of [["config",44],["geo",4]]){
    const migration=migrationsForRole(role).find(item=>item.version===version);
    let ddl;
    await migration.up({query:async sql=>{ddl=sql;}});
    assert.match(ddl,/FOR UPDATE NOWAIT/);
    assert.match(ddl,/FOR SHARE NOWAIT/);
    assert.match(ddl,/REVOKE ALL ON FUNCTION einfo_meta\.switch_maintenance_lease\(uuid,boolean\) FROM PUBLIC/);
    for(const chatbot of [true,false]){
      const calls=[];
      const client={query:async sql=>{
        calls.push(sql);
        return {rows:[{database:"einfo_"+role,rolcanlogin:true,rolsuper:false,rolcreatedb:false,rolcreaterole:false,rolreplication:false,rolbypassrls:false,has_membership:false,owns_database:false}]};
      }};
      await grantRuntimePrivileges(client,{role,user:"runtime_"+role,chatbot});
      assert.equal(calls.join(" ").includes("switch_maintenance_lease"),!chatbot);
    }
  }
});

test("Geo admission and release change exactly the designated importer's connection grant",async()=>{
  let sql;
  await migrationsForRole("geo").find(m=>m.version===5).up({query:async text=>{sql=text;}});
  assert.match(sql,/BEFORE UPDATE OF lease_id ON einfo_meta\.maintenance_gate/);
  assert.match(sql,/REVOKE CONNECT ON DATABASE einfo_geo FROM einfo_geo_importer/);
  assert.match(sql,/GRANT CONNECT ON DATABASE einfo_geo TO einfo_geo_importer/);
  assert.match(sql,/a\.grantor=d\.datdba/);
  assert.doesNotMatch(sql,/ALTER ROLE|pg_terminate_backend/);
});

test("maintenance integrity checks the complete fixed table inventory and never exposes a hash function",async()=>{
  for(const [role,count] of [["core",44],["config",26],["geo",3]]){
    let sql;
    await migrationsForRole(role).find(m=>m.description==="Verified operational maintenance rollback").up({query:async text=>{sql=text;}});
    const names=sql.match(/FOREACH target IN ARRAY ARRAY\[(.*?)\]/)[1].split(",");
    assert.equal(new Set(names).size,count);
    assert.doesNotMatch(sql,/__PROTECTED_TABLES__|ki_benchmark_/);
    assert.match(sql,/REVOKE ALL ON FUNCTION einfo_meta.protected_fingerprint\(\) FROM PUBLIC/);
    assert.match(sql,/OLD.baseline IS DISTINCT FROM einfo_meta.protected_fingerprint\(\)/);
    assert.match(sql,/BEFORE UPDATE OF lease_id/);
  }
});
