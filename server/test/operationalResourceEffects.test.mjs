import test from "node:test";
import assert from "node:assert/strict";
import {clearAssignmentOverrides,resolveAssignmentGroups} from "../services/operationalResourceEffects.mjs";
const scope="workspace",actor=["1","CI"];
test("override clears are a bounded batch and never affect the GPS channel or delete history",async()=>{
  const calls=[],rows=[{unit_id:"unit-1",source:"assignment-clear"}];
  const client={query:async(sql,args)=>{calls.push({sql,args});return {rows};}};
  assert.deepEqual(await clearAssignmentOverrides(client,scope,["unit-1","unit-1","unit-2"],actor),rows);
  assert.equal(calls.length,2);
  assert.match(calls[0].sql,/channel='override'/);
  assert.match(calls[0].sql,/INSERT INTO public.vehicle_positions/);
  assert.match(calls[0].sql,/latest WHERE latitude IS NOT NULL/);
  assert.doesNotMatch(calls[0].sql,/DELETE FROM|UPDATE public.vehicle_positions/);
  assert.deepEqual(calls[0].args,[scope,["unit-1","unit-2"]]);
  assert.equal(JSON.parse(calls[1].args[4])[0].action,"position-clear");
});
test("group resolution changes only alerted state, does not rewrite availability and skips empty work",async()=>{
  const calls=[],rows=[{organization_label:"CI",alerted:false,available:false}];
  const client={query:async(sql,args)=>{calls.push({sql,args});return {rows};}};
  assert.deepEqual(await resolveAssignmentGroups(client,scope,[],actor),[]);
  assert.deepEqual(await clearAssignmentOverrides(client,scope,[],actor),[]);
  assert.equal(calls.length,0);
  await resolveAssignmentGroups(client,scope,["CI","CI",""],actor);
  assert.equal(calls.length,2);
  assert.match(calls[0].sql,/SET alerted=false,changed_at=clock_timestamp\(\)/);
  assert.deepEqual(calls[0].args,[scope,["CI"]]);
  assert.equal(JSON.parse(calls[1].args[4])[0].snapshot.available,false);
});
