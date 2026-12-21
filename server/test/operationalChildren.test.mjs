import {test} from "node:test";
import assert from "node:assert/strict";
import {EventEmitter,once} from "node:events";
import {createOperationalChildren,operationalChildren} from "../utils/operationalChildren.mjs";
import {assertRestoreProcessesStopped} from "../utils/restoreProcessGuard.mjs";
import {runIngest} from "../chatbotRunner.js";
import {ffRunOnce,ffStart} from "../ffRunner.js";

test("pending setup and late child start cannot cross maintenance",async()=>{
  const gate={active:false},tracker=createOperationalChildren(assert.fail);
  tracker.configure(gate);
  let resolve;const promise=new Promise(done=>{resolve=done;});
  const work=tracker.prepare(async()=>{await promise;tracker.start();});
  assert.equal(tracker.status().starting,true);
  assert.throws(()=>assertRestoreProcessesStopped({children:tracker.status()}),{status:409});
  gate.active=true;resolve();
  await assert.rejects(work,{status:409});
  assert.equal(tracker.status().starting,false);
  assert.throws(()=>tracker.start(),{status:409});
  assert.throws(()=>tracker.configure({active:false}));
});
test("signals and errors never release another child or imply close",()=>{
  const tracker=createOperationalChildren(()=>new EventEmitter());
  const a=tracker.start(),b=tracker.start();
  a.killed=true;
  a.emit("exit",0);b.emit("close",0);
  assert.equal(tracker.status().running,true);
  a.emit("close",0);
  assert.equal(tracker.status().running,false);
});
test("actual child closes before the maintenance check passes",async()=>{
  const tracker=createOperationalChildren();
  const child=tracker.start(process.execPath,["-e","process.exit(0)"],{stdio:"ignore"});
  assert.equal(tracker.status().running,true);
  await once(child,"close");
  assertRestoreProcessesStopped({children:tracker.status()});
});
test("ingest and fetchers reject before Config or filesystem access",async()=>{
  operationalChildren.configure({active:true});
  for(const start of [runIngest,ffStart,ffRunOnce])await assert.rejects(start(),{status:409});
});
