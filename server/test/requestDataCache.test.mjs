import {test} from "node:test";
import assert from "node:assert/strict";
import {cachedRequestData,invalidateRequestData,openRequestDataCache,runRequestDataCache} from "../utils/requestDataCache.mjs";
test("request cache batches concurrent reads and isolates mutable results and requests",async()=>{
  let calls=0;
  const load=async()=>({value:++calls});
  await runRequestDataCache(async()=>{
    const [a,b]=await Promise.all([cachedRequestData("x",load),cachedRequestData("x",load)]);
    a.value=999;
    assert.equal(b.value,1);
    assert.equal((await cachedRequestData("x",load)).value,1);
    await runRequestDataCache(async()=>assert.equal((await cachedRequestData("x",load)).value,2));
    assert.equal((await cachedRequestData("x",load)).value,1);
    invalidateRequestData("x");
    assert.equal((await cachedRequestData("x",load)).value,3);
  });
  assert.equal((await cachedRequestData("x",load)).value,4);
});
test("closed request cannot reuse data; failed reads can retry",async()=>{
  let calls=0;
  const load=async()=>++calls;
  await openRequestDataCache(async close=>{
    await assert.rejects(cachedRequestData("x",async()=>{throw Error("offline")}),/offline/);
    assert.equal(await cachedRequestData("x",load),1);
    close();
    assert.equal(await cachedRequestData("x",load),2);
    assert.equal(await cachedRequestData("x",load),3);
  });
});
test("committed writes invalidate other live request scopes in the same process",async()=>{
  let value=1,notify,release;
  const read=()=>cachedRequestData("x",()=>value);
  const ready=new Promise(r=>{notify=r;});
  const proceed=new Promise(r=>{release=r;});
  const pending=runRequestDataCache(async()=>{assert.equal(await read(),1);notify();await proceed;assert.equal(await read(),2);});
  await ready;
  await runRequestDataCache(async()=>{value=2;invalidateRequestData("x");});
  release();await pending;
});
test("multiple module keys are loaded in one batch, only uncached keys are queried",async()=>{
  const {cachedRequestDataMany}=await import("../utils/requestDataCache.mjs");
  const calls=[];
  const load=async keys=>{calls.push(keys);return Object.fromEntries(keys.map(key=>[key,key.toUpperCase()]));};
  await runRequestDataCache(async()=>{
    assert.deepEqual(await cachedRequestDataMany(["a","b"],load),{a:"A",b:"B"});
    assert.deepEqual(await cachedRequestDataMany(["b","c"],load),{b:"B",c:"C"});
    assert.deepEqual(calls,[["a","b"],["c"]]);
  });
});
test("an invalidated in-flight result is not returned as the current value",async()=>{
  let resolve,started;
  const ready=new Promise(r=>{started=r;});
  let calls=0;
  const load=()=>++calls===1?new Promise(r=>{resolve=r;started();}):2;
  await runRequestDataCache(async()=>{
    const pending=cachedRequestData("x",load);
    await ready;
    invalidateRequestData("x");
    resolve(1);
    assert.equal(await pending,2);
  });
});
