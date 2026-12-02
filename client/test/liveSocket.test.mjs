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
