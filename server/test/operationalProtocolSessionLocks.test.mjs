import test from "node:test";
import assert from "node:assert/strict";
import {createOperationalProtocolLocks} from "../services/operationalProtocolLocks.mjs";

test("session lease cleanup batches only revoked owners, independent of the scenario generation",async()=>{
  const calls=[];
  const service=createOperationalProtocolLocks({transaction:fn=>fn({query:async(...args)=>{
    calls.push(args);
    return {rowCount:2};
  }})});
  assert.deepEqual(await service.releaseForActors([11,11,12,"12"]),{ok:true,released:2});
  assert.deepEqual(calls,[["DELETE FROM public.protocol_edit_locks WHERE owner_id=ANY($1::text[])",[["11","12"]]]]);
  assert.deepEqual(await service.releaseForActors([]),{ok:true,released:0});
  await assert.rejects(service.releaseForActors([11,null]),{status:401});
  assert.equal(calls.length,1);
});

test("restore invalidation explicitly clears all ephemeral leases in Core",async()=>{
  const calls=[];
  const service=createOperationalProtocolLocks({transaction:fn=>fn({query:async(...args)=>{
    calls.push(args);
    return {rowCount:3};
  }})});
  assert.deepEqual(await service.clearForRestore(),{ok:true,released:3});
  assert.deepEqual(calls,[["DELETE FROM public.protocol_edit_locks"]]);
});
