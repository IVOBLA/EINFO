import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createEtbService} from "../utils/einsatztagebuch.mjs";
import {DEFAULT_ETB_RULES} from "../utils/etbAutomation.mjs";
const generation=randomUUID(),id="scenario-test",scope={id,generation};
const start=new Date(Date.now()-10000).toISOString();
const user={id:1,displayName:"MS",role:"MS"};
function fixture({active=true}={}){
  const calls=[];
  const db={query:async(q,args)=>{
    const sql=typeof q==="string"?q:q.text;
    calls.push([sql,args]);
    if(sql.includes("FROM public.scenario_state"))return {rows:[{scenario_id:id,active,generation:active?generation:null}]};
    if(sql.includes("FROM public.scenarios"))return {rows:[{status:active?"active":"planned",started_at:active?start:null,ended_at:null,title:"Test",stab:"BFKDO"}]};
    if(sql.includes("lifecycle_key IN"))return {rows:[{id:generation,lifecycle_key:"start",request_payload:{lifecycleStartedAt:start}}]};
    if(sql.includes("COALESCE(MAX(nr)"))return {rows:[{nr:2}]};
    if(sql.includes("INSERT INTO public.einfo_etb"))return {rows:[{id:randomUUID(),nr:2,scenario_id:id,information:"Lage"}]};
    if(sql.includes("FROM public.einfo_etb_rules"))return {rows:[{rules:DEFAULT_ETB_RULES,version:1}]};
    return {rows:[],rowCount:0};
  }};
  const service=createEtbService({operational:true,dataDir:"/nonexistent/legacy",withTransaction:fn=>fn(db),
    withConfigClient:fn=>fn(db),withClient:()=>assert.fail("No legacy pool"),withBoardLock:()=>assert.fail("No file lock")});
  return {calls,service};
}
const body={scenarioId:id,requestId:randomUUID(),direction:"intern",information:"Lage"};
test("SQL ETB uses the authoritative state lock before ETB lock, not legacy files",async()=>{
  const {service,calls}=fixture();
  const result=await service.add(body,user,scope);
  assert.equal(result.entry.nr,2);
  const lock=calls.findIndex(([q])=>q.includes("scenario_state")&&q.includes("FOR SHARE"));
  const etb=calls.findIndex(([q])=>q.includes("pg_advisory_xact_lock(71356, 31)"));
  assert.ok(lock>=0&&etb>lock);
  assert.ok(calls.some(([q])=>q.includes("INSERT INTO public.einfo_etb")));
  const list=await service.list();assert.deepEqual(list.scope,scope);assert.equal(list.writable,true);
});
test("SQL ETB denies every write in normal operation and on stale generation",async()=>{
  const {service,calls}=fixture({active:false});
  await assert.rejects(service.add(body,user,scope),{status:409});
  await assert.rejects(service.decide({scenarioId:id,sourceKey:"test",decision:"accept"},user,scope),{status:409});
  assert.ok(!calls.some(([q])=>q.includes("INSERT INTO public.einfo_etb")));
  assert.equal((await service.sync()).status,"inactive");
  const running=fixture();await assert.rejects(running.service.add(body,user,{id,generation:randomUUID()}),{status:409});
  await assert.rejects(running.service.add(body,user),{status:409});
  assert.ok(!running.calls.some(([q])=>q.includes("pg_advisory_xact_lock")));
});
