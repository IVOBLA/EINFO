import test from "node:test";
import assert from "node:assert/strict";
import {selectVisiblePage} from "../utils/contactPaging.mjs";
test("Seitenauswahl zählt nur sichtbare Kontakte und stoppt nach vollständiger Seite",async()=>{
  const data=Array.from({length:100},(_,id)=>({id,allowed:id%3===0}));
  let calls=0;
  const page=await selectVisiblePage(async(size,start)=>{calls++;return data.slice(start,start+size);},r=>r.allowed,{limit:4,offset:2,batchSize:5});
  assert.deepEqual(page.map(x=>x.id),[6,9,12,15]);
  assert.equal(calls,4);
  assert.deepEqual(await selectVisiblePage(async(size,start)=>data.slice(start,start+size),()=>false,{limit:3,batchSize:7}),[]);
});
