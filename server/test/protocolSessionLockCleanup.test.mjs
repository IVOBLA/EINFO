import test from "node:test";
import assert from "node:assert/strict";
import {setTimeout as sleep} from "node:timers/promises";
import {createRestoreGate} from "../utils/restoreGate.mjs";
import {createProtocolSessionLockCleanup} from "../services/protocolSessionLockCleanup.mjs";

async function until(predicate){
  for(let i=0;i<100;i++){
    if(predicate())return;
    await sleep(10);
  }
  assert.fail("Timed out waiting for cleanup");
}

test("failed Core cleanup retries without any further revocation and preserves foreign leases",async()=>{
  const gate=createRestoreGate(), leases=new Set([1,2,3]);
  const batches=[];
  let unavailable=true;
  const cleanup=createProtocolSessionLockCleanup({gate,retryMs:10,release:async ids=>{
    batches.push(ids);
    if(unavailable)throw Error("temporarily unavailable");
    for(const id of ids)leases.delete(id);
  }});
  await assert.rejects(cleanup.revoke([{userId:1},{userId:1},{userId:2}]),/unavailable/);
  assert.deepEqual([...leases],[1,2,3]);
  unavailable=false;
  await until(()=>leases.size===1);
  assert.deepEqual([...leases],[3]);
  assert.deepEqual(batches,[[1,2],[1,2]]);
});

test("retry never enters closed pools; maintenance flush removes queued owners after reopening",async()=>{
  const gate=createRestoreGate(), batches=[];
  let poolsClosed=false,fail=true;
  const cleanup=createProtocolSessionLockCleanup({gate,retryMs:10,release:async ids=>{
    assert.equal(poolsClosed,false);
    batches.push(ids);
    if(fail)throw Error("temporary failure");
  }});
  await assert.rejects(cleanup.revoke([{userId:1}]),/temporary failure/);
  await gate.enter();
  poolsClosed=true;
  await cleanup.revoke([{userId:2}]);
  await sleep(45);
  assert.deepEqual(batches,[[1]]);
  poolsClosed=false;fail=false;
  await cleanup.flush();
  gate.leave();
  await sleep(30);
  assert.deepEqual(batches,[[1],[1,2]]);
});

test("concurrent revocations share a flight and wait for every accumulated batch",async()=>{
  const gate=createRestoreGate(),batches=[];
  let unblock;
  const held=new Promise(resolve=>{unblock=resolve;});
  const cleanup=createProtocolSessionLockCleanup({gate,retryMs:10,release:async ids=>{
    batches.push(ids);
    if(batches.length===1)await held;
  }});
  const first=cleanup.revoke([{userId:1}]);
  const second=cleanup.revoke([{userId:2}]);
  assert.deepEqual(batches,[[1]]);
  unblock();
  await Promise.all([first,second]);
  assert.deepEqual(batches,[[1],[2]]);
  assert.equal(gate.inflight,0);
});

test("retry delay backs off exponentially up to the cap, warns boundedly and resets after success",async()=>{
  const gate=createRestoreGate(),attempts=[],warnings=[];
  let unavailable=true;
  const cleanup=createProtocolSessionLockCleanup({gate,retryMs:5,maxRetryMs:20,
    onRetryError:error=>warnings.push(error.message),
    release:async ids=>{attempts.push(Date.now());if(unavailable)throw Error("core down");}});
  await assert.rejects(cleanup.revoke([{userId:7}]),/core down/);
  // 5 → 10 → 20 → 20 …: wait for several capped retries.
  await until(()=>attempts.length>=6);
  assert.equal(cleanup.status().retryDelayMs,20);
  assert.equal(cleanup.status().pending,1);
  // Warnings only while the delay grows (5→10, 10→20, 20 reached), not per attempt.
  assert.ok(warnings.length<=3,`too many warnings: ${warnings.length}`);
  const gaps=attempts.slice(1).map((t,i)=>t-attempts[i]);
  assert.ok(gaps.at(-1)>=15,`last retry gap ${gaps.at(-1)}ms should be near the cap`);
  unavailable=false;
  await until(()=>cleanup.status().pending===0);
  assert.equal(cleanup.status().retryDelayMs,5);
  assert.equal(cleanup.status().failures,0);
});
