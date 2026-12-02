import test from "node:test";
import assert from "node:assert/strict";
import {createRestoreGate} from "../utils/restoreGate.mjs";

test("Restore wartet auf laufende HTTP- und Hintergrundschreiber, neue Jobs pausieren",async()=>{
  const g=createRestoreGate();
  const finish=g.begin();
  let endJob,entered=false,ran=false;
  const job=g.run(()=>new Promise(resolve=>{endJob=resolve;}));
  const pending=g.enter(1000).then(()=>{entered=true;});
  assert.equal(g.active,true);
  assert.equal(g.begin(),null);
  await g.run(()=>{ran=true;});
  assert.equal(ran,false);
  finish();finish();
  assert.equal(entered,false);
  endJob();
  await job;await pending;
  assert.equal(entered,true);
  assert.equal(g.inflight,0);
  g.leave();
  await g.run(()=>{ran=true;});
  assert.equal(ran,true);
});
test("Timeout bricht Restore ab und öffnet die Sperre, Fehler gibt Job frei",async()=>{
  const g=createRestoreGate();
  const finish=g.begin();
  await assert.rejects(g.enter(10),{status:409});
  assert.equal(g.active,false);
  finish();
  await assert.rejects(g.run(async()=>{throw new Error("job");}),/job/);
  assert.equal(g.inflight,0);
  await g.enter(10);
  g.leave();
});
