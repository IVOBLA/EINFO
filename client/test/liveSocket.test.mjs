import test from "node:test";
import assert from "node:assert/strict";
import {createLiveSocketPool} from "../src/utils/liveSocket.js";
test("Leases share physical socket, cleanup is per consumer and auth reset disconnects",async()=>{
  const listeners=new Map();let creates=0,disconnects=0;
  const socket={connected:false,on(e,fn){if(!listeners.has(e))listeners.set(e,new Set());listeners.get(e).add(fn);},off(e,fn){listeners.get(e)?.delete(fn);},connect(){this.connected=true;},disconnect(){disconnects++;this.connected=false;}};
  const pool=createLiveSocketPool(async()=>{creates++;return socket;});
  const [a,b]=await Promise.all([pool.acquire(),pool.acquire()]);
  let x=0,y=0;a.on("event",()=>x++);b.on("event",()=>y++);
  a.connect();b.connect();assert.equal(creates,1);
  a.disconnect();assert.equal(disconnects,0);
  for(const fn of listeners.get("event"))fn();
  assert.equal(x,0);assert.equal(y,1);
  pool.reset();assert.equal(disconnects,1);assert.equal(listeners.get("event").size,0);
  b.disconnect();assert.equal(disconnects,1);
});

test("Core refresh coalesces bursts and queues one trailing refresh during an in-flight request",async()=>{
  const {createLiveRefresh}=await import("../src/utils/liveSocket.js");
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  let calls=0,finish,blocked=true;
  const scheduler=createLiveRefresh(async()=>{calls++;await new Promise(resolve=>{finish=resolve;});},{delay:2,defer:()=>blocked?5:0});
  try{
    scheduler.request();scheduler.request();await sleep(15);assert.equal(calls,0);
    blocked=false;
    for(let n=0;n<20&&!finish;n++)await sleep(5);
    assert.equal(calls,1);
    scheduler.request();scheduler.request();await sleep(10);assert.equal(calls,1);
    const first=finish;first();
    for(let n=0;n<20&&calls<2;n++)await sleep(5);
    assert.equal(calls,2);
    scheduler.close();finish();scheduler.request();await sleep(10);assert.equal(calls,2);
  }finally{scheduler.close();finish?.();}
});
