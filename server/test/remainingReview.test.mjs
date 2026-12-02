import test from "node:test";
import assert from "node:assert/strict";
import {createReentrantLock} from "../utils/reentrantLock.mjs";
import {assertRestoreProcessesStopped} from "../utils/restoreProcessGuard.mjs";
import {fileMutex} from "../utils/fileMutex.mjs";
test("Verschachtelter Board-Zugriff blockiert nicht, unabhängiger Zugriff wartet",async()=>{
  const lock=createReentrantLock(fn=>fileMutex.withLock("test-board",fn));
  const order=[];
  let release,entered;
  const ready=new Promise(r=>entered=r);
  const a=lock(async()=>{order.push(1);await lock(async()=>order.push(2));entered();await new Promise(r=>release=r);order.push(3);});
  await ready;
  const b=lock(async()=>order.push(4));
  release();await Promise.all([a,b]);
  assert.deepEqual(order,[1,2,3,4]);
});
test("Restore blockiert laufende und einmalige Fetcher sowie startende Worker",()=>{
  for(const flag of ["running","starting","stopping","onceRunning"])
    assert.throws(()=>assertRestoreProcessesStopped({fetcher:{[flag]:true}}),{status:409});
  assert.doesNotThrow(()=>assertRestoreProcessesStopped({fetcher:{running:false},worker:{}}));
});
