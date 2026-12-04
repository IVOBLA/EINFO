import test from "node:test";
import assert from "node:assert/strict";
import {retireReleasedClones} from "../services/operationalUnitLifecycle.mjs";
test("clone retirement keeps history and uses one update and one audit batch",async()=>{
  const calls=[];
  const client={async query(sql,args){
    calls.push({sql,args});
    return {rows:[{unit_id:"clone",clone_of:"original",retired_at:"2026-12-04T12:00:00Z"}]};
  }};
  await retireReleasedClones(client,"workspace",[],["1","CI"]);
  assert.equal(calls.length,0);
  const rows=await retireReleasedClones(client,"workspace",["clone","clone","regular"],["1","CI"]);
  assert.equal(rows.length,1);
  assert.equal(calls.length,2);
  assert.match(calls[0].sql,/NOT EXISTS/);
  assert.match(calls[0].sql,/origin='clone'/);
  assert.deepEqual(calls[0].args,["workspace",["clone","regular"]]);
  assert.equal(JSON.parse(calls[1].args[4])[0].entity_id,"clone");
});
