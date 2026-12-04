import test from "node:test";
import assert from "node:assert/strict";
import {createProtocolLiveStore,EMPTY_PROTOCOL} from "../src/utils/protocolSnapshot.js";
const tick=()=>new Promise(r=>setImmediate(r));
function fixture(){
  const requests=[],handlers=new Map(),intervals=new Map();
  let next=0,connections=0,disconnected=0;
  const clock={setInterval(fn,ms){const id=++next;intervals.set(id,{fn,ms});return id;},clearInterval(id){intervals.delete(id);},setTimeout,clearTimeout};
  const socket={on(e,fn){handlers.set(e,fn);},connect(){connections++;},disconnect(){disconnected++;}};
  const doc={visibilityState:"visible",addEventListener(e,fn){handlers.set(e,fn);},removeEventListener(e){handlers.delete(e);}};
  const store=createProtocolLiveStore({clock,doc,connect:async()=>socket,fetchImpl:(_url,opts)=>new Promise(resolve=>requests.push({resolve,opts}))});
  const reply=(i,items,etag='"a"',scope=null)=>requests[i].resolve({ok:true,status:200,headers:new Headers({etag,...(scope?{"X-EINFO-Operational-Scope":JSON.stringify(scope)}:{})}),json:async()=>({ok:true,items})});
  return {store,requests,handlers,intervals,doc,reply,connections:()=>connections,disconnected:()=>disconnected};
}
test("shared polling, one socket, event during fetch triggers a trailing request with ETag",async()=>{
  const f=fixture(),{store}=f;
  const a=store.subscribe("u",()=>{},"overview"),b=store.subscribe("u",()=>{},"badge");
  try{
    await tick();assert.equal(f.requests.length,1);assert.equal(f.connections(),1);
    assert.deepEqual([...f.intervals.values()].map(x=>x.ms),[5000]);
    f.handlers.get("protocol:changed")();f.handlers.get("protocol:changed")();
    f.reply(0,[{nr:1}]);await tick();
    assert.equal(f.requests.length,2);
    assert.equal(f.requests[1].opts.headers["If-None-Match"],'"a"');
    f.reply(1,[{nr:2}]);await tick();
    assert.deepEqual(store.getSnapshot("u").items,[{nr:2}]);
    a();assert.deepEqual([...f.intervals.values()].map(x=>x.ms),[30000]);
    b();assert.equal(f.disconnected(),1);assert.equal(f.intervals.size,0);
  }finally{store.reset();}
});
test("auth reset aborts old request and ignores its late answer; 401 discards data",async()=>{
  const f=fixture(),{store}=f;
  store.subscribe("old",()=>{});await tick();
  store.reset();assert.equal(f.requests[0].opts.signal.aborted,true);
  store.subscribe("new",()=>{});await tick();
  try{
    f.reply(0,[{nr:99}]);f.reply(1,[{nr:1}]);await tick();
    assert.equal(store.getSnapshot("old"),EMPTY_PROTOCOL);
    assert.deepEqual(store.getSnapshot("new").items,[{nr:1}]);
    store.refresh("new");
    f.requests[2].resolve({ok:false,status:401});await tick();
    assert.equal(store.getSnapshot("new").loaded,false);
    assert.deepEqual(store.getSnapshot("new").items,[]);
  }finally{store.reset();}
});
test("hidden overview pauses polling without badge; visibility resumes and refreshes",async()=>{
  const f=fixture(),{store}=f;
  store.subscribe("u",()=>{},"overview");
  try{
    await tick();f.reply(0,[]);await tick();
    f.doc.visibilityState="hidden";f.handlers.get("visibilitychange")();
    assert.equal(f.intervals.size,0);
    f.doc.visibilityState="visible";f.handlers.get("visibilitychange")();
    assert.equal(f.requests.length,2);assert.equal(f.intervals.size,1);
    f.reply(1,[]);await tick();
  }finally{store.reset();}
});

test("live protocol snapshots retain the original workspace for each displayed GZ",async()=>{
  const f=fixture();
  f.store.subscribe("u",()=>{},"overview");
  try{
    await tick();
    const first={id:"old",generation:null},second={id:"new",generation:"generation"};
    f.reply(0,[{nr:1,revision:2}],'"a"',first);await tick();
    const opened=f.store.getSnapshot("u").items[0];
    f.store.refresh("u");f.reply(1,[{nr:1,revision:0}],'"b"',second);await tick();
    assert.deepEqual(opened.operationalScope,first);
    assert.deepEqual(f.store.getSnapshot("u").items[0].operationalScope,second);
  }finally{f.store.reset();}
});
