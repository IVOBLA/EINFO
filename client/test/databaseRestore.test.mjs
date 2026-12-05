import test from "node:test";
import assert from "node:assert/strict";
import {databaseRestoreUrl,databaseRestoreResult} from "../src/components/databaseRestore.mjs";
test("database restore requires explicit target, loss confirmation and trusted dump",()=>{
  for(const [target,confirmed,trusted] of [["",true,true],["einfo_core",false,true],["einfo_core",true,false]])
    assert.throws(()=>databaseRestoreUrl("/api/admin/backup",target,confirmed,trusted,"core"));
  assert.equal(databaseRestoreUrl("/api/admin/backup","einfo_core",true,true,"core"),"/api/admin/backup/database/restore?confirm=true&trusted=true&role=core&target=einfo_core");
});
test("database UI reports only confirmed success and actionable errors",async()=>{
  assert.deepEqual(await databaseRestoreResult({ok:true,json:async()=>({ok:true,target:"einfo"})}),{ok:true,target:"einfo"});
  await assert.rejects(databaseRestoreResult({ok:false,json:async()=>({ok:false,error:"Wartungsmodus"})}),/Wartungsmodus/);
  await assert.rejects(databaseRestoreResult({ok:true,json:async()=>{throw new Error("proxy")}}),/nicht ungeprüft wiederholen/);
});


test("system restore uses exact dedicated target and independent SHA-256",()=>{
  assert.throws(()=>databaseRestoreUrl("/api/admin/backup","einfo_system",true,true,"system"));
  assert.throws(()=>databaseRestoreUrl("/api/admin/backup","einfo_core",true,true,"system","a".repeat(64)));
  assert.match(databaseRestoreUrl("/api/admin/backup","einfo_system",true,true,"system","a".repeat(64)),/role=system&target=einfo_system&sha256=a{64}$/);
});
