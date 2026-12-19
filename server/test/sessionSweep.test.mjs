import test from "node:test";
import assert from "node:assert/strict";
import {createRestoreGate} from "../utils/restoreGate.mjs";
import {sweepExpiredSessions} from "../utils/sessionSweep.mjs";
test("closed maintenance gate prevents Config session pruning and Core cleanup",async()=>{
  const gate=createRestoreGate();let calls=0;
  const args={identity:{getSessionPolicy:async()=>{calls++;return {sweepSeconds:30}},pruneExpiredSessions:async()=>{calls++;return [{user_id:2,token_digest:"abc"}]}},
    notify:async rows=>{calls++;assert.deepEqual(rows,[{userId:2,digest:"abc"}]);},runBackground:fn=>gate.run(fn,"session-cleanup")};
  await gate.enter();
  assert.equal(await sweepExpiredSessions(args),60000);assert.equal(calls,0);
  gate.leave();
  assert.equal(await sweepExpiredSessions(args),30000);assert.equal(calls,3);
});
test("maintenance waits until already started session cleanup has completed",async()=>{
  const gate=createRestoreGate();
  let started,finish;const pending=new Promise(resolve=>{started=resolve;}),cleanup=new Promise(resolve=>{finish=resolve;});
  const args={identity:{getSessionPolicy:async()=>({sweepSeconds:20}),pruneExpiredSessions:async()=>[]},
    notify:async()=>{started();await cleanup;},runBackground:fn=>gate.run(fn,"session-cleanup")};
  const job=sweepExpiredSessions(args);await pending;
  let entered=false;const maintenance=gate.enter().then(()=>{entered=true;});
  assert.equal(entered,false);assert.equal(gate.inflight,1);
  finish();await job;await maintenance;
  assert.equal(entered,true);assert.equal(gate.inflight,0);
});
