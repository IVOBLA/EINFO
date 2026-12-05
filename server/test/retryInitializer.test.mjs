import test from "node:test";
import assert from "node:assert/strict";
import {createRetryInitializer} from "../utils/retryInitializer.mjs";
const flush=()=>new Promise(resolve=>setImmediate(resolve));
test("Config outage retries initializer and starts exactly once after recovery",async()=>{
  let down=true,started=0,errors=0,callbacks=[];
  const helper=createRetryInitializer({
    initialize:async(_options,current)=>{if(down)throw Error("DB down");if(current())started++;},
    onError:()=>{errors++;},
    schedule:fn=>{callbacks.push(fn);return fn;},
    cancel:fn=>{callbacks=callbacks.filter(x=>x!==fn);},
  });
  await helper.start();
  assert.equal(errors,1);assert.equal(callbacks.length,1);assert.equal(started,0);
  callbacks.shift()();await flush();
  assert.equal(callbacks.length,1);assert.equal(errors,2);
  down=false;callbacks.shift()();await flush();
  assert.equal(started,1);assert.equal(callbacks.length,0);
});
test("explicit restart cancels pending retry and invalidates stale async initialization",async()=>{
  let started=[],wait,callbacks=[];
  const helper=createRetryInitializer({
    initialize:async(label,current)=>{
      if(label==="old")await new Promise(resolve=>{wait=resolve;});
      if(label==="down")throw Error("DB down");
      if(current())started.push(label);
    },
    schedule:fn=>{callbacks.push(fn);return fn;},
    cancel:fn=>{callbacks=callbacks.filter(x=>x!==fn);},
  });
  await helper.start("down");assert.equal(callbacks.length,1);
  const old=helper.start("old");assert.equal(callbacks.length,0);
  await helper.start("new");wait();await old;
  assert.deepEqual(started,["new"]);
});

test("strict restoration rejects failed initialization without scheduling a retry",async()=>{
  let scheduled=0,fail=true,started=0;
  const helper=createRetryInitializer({initialize:async()=>{if(fail)throw Error("Config offline");started++;},
    schedule:()=>{scheduled++;return 1;}});
  await assert.rejects(helper.start({}, {retry:false}),/Config offline/);
  assert.equal(scheduled,0);
  fail=false;await helper.start({}, {retry:false});assert.equal(started,1);
});
