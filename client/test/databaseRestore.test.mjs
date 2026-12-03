import test from "node:test";
import assert from "node:assert/strict";
import {databaseRestoreUrl,databaseRestoreResult} from "../src/components/databaseRestore.mjs";
test("database restore requires explicit target, loss confirmation and trusted dump",()=>{
  for(const [target,confirmed,trusted] of [["",true,true],["einfo",false,true],["einfo",true,false]])
    assert.throws(()=>databaseRestoreUrl("/api/admin/backup",target,confirmed,trusted));
  assert.equal(databaseRestoreUrl("/api/admin/backup","einfo",true,true),"/api/admin/backup/database/restore?confirm=true&trusted=true&target=einfo");
});
test("database UI reports only confirmed success and actionable errors",async()=>{
  assert.deepEqual(await databaseRestoreResult({ok:true,json:async()=>({ok:true,target:"einfo"})}),{ok:true,target:"einfo"});
  await assert.rejects(databaseRestoreResult({ok:false,json:async()=>({ok:false,error:"Wartungsmodus"})}),/Wartungsmodus/);
  await assert.rejects(databaseRestoreResult({ok:true,json:async()=>{throw new Error("proxy")}}),/nicht ungeprüft wiederholen/);
});
