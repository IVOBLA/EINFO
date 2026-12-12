import test from "node:test";
import assert from "node:assert/strict";
import {verifyNoDatabaseSessions} from "../installerGate.mjs";
test("owner session exclusion is fixed and only an explicit idle answer is accepted",async()=>{
  for(const rows of [[{idle:true}],[{idle:false}],[{idle:"true"}],[],[{idle:true},{idle:true}]]){
    const core={processID:12,async query(sql,params){assert.match(sql,/pg_stat_activity/);assert.deepEqual(params,[["einfo_core","einfo_config"],[12,14]]);return {rows};}};
    assert.equal(await verifyNoDatabaseSessions({core,config:{processID:14}}),rows.length===1&&rows[0].idle===true);
  }
});
test("missing or duplicate owner PIDs fail closed without querying",async()=>{
  const core={processID:12,query:()=>assert.fail("must not query")};
  for(const pid of [null,undefined,12,0,-1,"14"])assert.equal(await verifyNoDatabaseSessions({core,config:{processID:pid}}),false);
});
test("database failure is propagated",async()=>{
  await assert.rejects(verifyNoDatabaseSessions({core:{processID:12,query:async()=>{throw Error("unavailable");}},config:{processID:14}}),/unavailable/);
});
