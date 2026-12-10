import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createOperationalEtbPublisher,publishEtbSourceBatch} from "../services/operationalEtbRepository.mjs";
import {DEFAULT_ETB_RULES} from "../utils/etbAutomation.mjs";
const scope={id:"workspace",generation:randomUUID()};
const context={scenarioId:scope.id,stab:"CI",einsatztitel:"Test"};
const time=new Date(Date.now()-10000).toISOString();
const source=i=>({scenarioId:scope.id,generation:scope.generation,key:"core:"+i,eventTime:time,rule:i%2?"message.in":"task.created",direction:"intern",information:"CI",sender:"S3"});
const policy={...DEFAULT_ETB_RULES,"message.in":"auto"};
test("ETB source batch processes 100 events with four queries and preserves their sequence",async()=>{
  const calls=[],seen=new Set();
  const client={async query(sql,args){
    calls.push({sql,args});
    if(sql.startsWith("SELECT source_key"))return {rows:args[1].filter(k=>seen.has(k)).map(source_key=>({source_key}))};
    const values=JSON.parse(args[1]);
    if(sql.startsWith("INSERT INTO public.einfo_etb_candidates")){
      for(const row of values)seen.add(row.source_key);
      return {rows:values};
    }
    if(sql.startsWith("INSERT INTO public.einfo_etb\n")){
      assert.deepEqual(values.map(r=>r.source_key),Array.from({length:50},(_,i)=>"core:"+(2*i+1)));
      assert.ok(values.every(r=>r.payload.generation===scope.generation&&r.payload.ruleVersion===2));
      return {rows:values.map((row,i)=>({source_key:row.source_key,nr:i+2}))};
    }
    if(sql.startsWith("UPDATE public.einfo_etb_candidates"))return {rowCount:values.length};
    throw Error("unrecognized SQL");
  }};
  const events=Array.from({length:100},(_,i)=>source(i));
  assert.equal(await publishEtbSourceBatch(client,context,[...events,events[0]],policy,scope,2),100);
  assert.equal(calls.length,4);
  assert.equal(await publishEtbSourceBatch(client,context,events,policy,scope,2),0);
  assert.equal(calls.length,5);
});
test("SQL ETB publisher rejects inactive or foreign generation without persistence",async()=>{
  let writes=0;
  const client={query:async()=>{writes++;return {rows:[]};}};
  const inactive=createOperationalEtbPublisher({scenarios:{withActive:async()=>{throw Object.assign(Error("inactive"),{status:409});}}});
  await assert.rejects(inactive.publish({scope,events:[source(0)],policy,version:1}),{status:409});
  assert.equal(writes,0);
  const active=createOperationalEtbPublisher({scenarios:{withActive:async(expected,fn)=>{
    assert.deepEqual(expected,scope);
    return fn({client,scenario:{active:true,scenario_id:scope.id,started_at:new Date(Date.now()-20000),stab:"CI",title:"CI"}});
  }}});
  await assert.rejects(active.publish({scope,events:[{...source(0),scenarioId:"another"}],policy,version:1}),{status:409});
  assert.equal(writes,1); // advisory lock only
  await assert.rejects(active.publish({scope,events:[{...source(0),eventTime:new Date(Date.now()-30000).toISOString()}],policy,version:1}),{status:409});
  assert.equal(writes,2);
  await assert.rejects(active.publish({scope,events:[{...source(0),generation:randomUUID()}],policy,version:1}),{status:409});
  assert.equal(writes,3);
});
