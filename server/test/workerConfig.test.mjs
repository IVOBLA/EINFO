import test from "node:test";
import assert from "node:assert/strict";
import {cleanWorkerConfig,fetchWorkerConfig,isWorkerConfigRequest} from "../utils/workerConfig.mjs";
import {createWorkerConfigLoop} from "../utils/workerConfigLoop.mjs";
test("worker config link accepts only loopback and matching service token",()=>{
  const req=(addr,token)=>({socket:{remoteAddress:addr},get:()=>token});
  assert.equal(isWorkerConfigRequest(req("127.0.0.1","secret"),"secret"),true);
  assert.equal(isWorkerConfigRequest(req("::ffff:127.0.0.1","secret"),"secret"),true);
  assert.equal(isWorkerConfigRequest(req("192.0.2.1","secret"),"secret"),false);
  assert.equal(isWorkerConfigRequest(req("127.0.0.1","wrong!"),"secret"),false);
  assert.equal(isWorkerConfigRequest(req("127.0.0.1",undefined),undefined),false);
});
test("worker refuses invalid intervals and fetches only local authenticated endpoint",async()=>{
  for(const value of [0,4999,Infinity,2147483648,"5000"])assert.throws(()=>cleanWorkerConfig({enabled:true,intervalMs:value}),{status:400});
  const result=await fetchWorkerConfig({port:4040,token:"test",fetchImpl:async(url,opts)=>{
    assert.equal(url,"http://127.0.0.1:4040/api/internal/worker-config");
    assert.equal(opts.redirect,"error");
    assert.equal(opts.headers["x-einfo-service-token"],"test");
    return {ok:true,json:async()=>({config:{enabled:false,intervalMs:5000}})};
  }});
  assert.deepEqual(result,{enabled:false,intervalMs:5000});
  await assert.rejects(fetchWorkerConfig({port:4040,token:"test",fetchImpl:async()=>({ok:false,status:503})}));
});
test("worker makes no operations when unavailable or disabled and recovers without duplicate intervals",async()=>{
  let cfg=null,runs=0,initial=0,override=null;
  const timers=new Map();let next=0;
  const loop=createWorkerConfigLoop({
    read:async()=>{if(!cfg)throw Error("down");return cfg;},
    getInterval:c=>override??c.intervalMs,
    run:async()=>{runs++;},onFirstRun:async()=>{initial++;},
    schedule:(fn,ms)=>{const id=++next;timers.set(id,{fn,ms});return id;},cancel:id=>timers.delete(id),
  });
  await loop.start();assert.equal(timers.size,1);assert.equal(runs,0);
  cfg={enabled:true,intervalMs:60000};
  await loop.poll();assert.equal(timers.size,2);assert.equal(runs,1);assert.equal(initial,1);
  await loop.poll();assert.equal(timers.size,2);assert.equal(runs,1);
  override=30000;await loop.poll();assert.deepEqual([...timers.values()].map(t=>t.ms).sort(),[10000,30000]);
  cfg=null;await loop.invoke();assert.equal(runs,1);await loop.poll();assert.equal(timers.size,1);
  cfg={enabled:false,intervalMs:60000};await loop.poll();assert.equal(runs,1);
  cfg.enabled=true;await loop.poll();assert.equal(runs,2);assert.equal(initial,1);assert.equal(timers.size,2);
  loop.stop();assert.equal(timers.size,0);await loop.invoke();assert.equal(runs,2);
});
