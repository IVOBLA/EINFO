import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createOperationalScenarios} from "../services/operationalScenarios.mjs";
import {createEtbService} from "../utils/einsatztagebuch.mjs";
import {operationalEtbAllowed,operationalEtbStart} from "../services/operationalDemo.mjs";
import {DEFAULT_ETB_RULES} from "../utils/etbAutomation.mjs";

function fixture(status){
  const id="demo-same-workspace",generation=status==="planned"?null:randomUUID();
  const started=new Date(Date.now()-60000),ended=new Date(Date.now()-30000);
  const pointer={scenario_id:id,active:status==="active",generation,demo_started_at:null};
  const scenario={status,started_at:status==="planned"?null:started,ended_at:status==="ended"?ended:null,title:"CI",stab:"BFKDO"};
  const audit=[],writes=[];
  const db={async query(sql,args=[]){
    if(typeof sql!=="string"){args=sql.values;sql=sql.text;}
    if(sql.includes("FROM public.scenario_state"))return {rows:[{...pointer}]};
    if(sql.includes("FROM public.scenarios"))return {rows:[scenario]};
    if(sql.startsWith("UPDATE public.scenario_state SET demo_started_at")){
      pointer.demo_started_at=args[0]?new Date(Date.now()-10):null;
      return {rowCount:1};
    }
    if(sql.includes("INSERT INTO public.operational_audit")){audit.push(args);return {rowCount:1};}
    if(sql.includes("COALESCE(MAX(nr)"))return {rows:[{nr:1}]};
    if(sql.includes("INSERT INTO public.einfo_etb")){writes.push(args);return {rows:[{id:args[0],nr:args[2],scenario_id:id}]};}
    if(sql.includes("FROM public.einfo_etb_rules"))return {rows:[{rules:DEFAULT_ETB_RULES,version:1}]};
    if(sql.includes("lifecycle_key IN"))return {rows:[{id:generation,lifecycle_key:"start",request_payload:{lifecycleStartedAt:started.toISOString()}}]};
    return {rows:[],rowCount:0};
  }};
  const transaction=fn=>fn(db);
  return {pointer,scenario,audit,writes,scope:{id,generation},lifecycle:createOperationalScenarios({transaction}),
    etb:createEtbService({withTransaction:transaction,withConfigClient:transaction})};
}
const actor={id:"42",label:"Admin",roles:["ADMIN"]};
for(const status of ["planned","ended"]){
  test("demo mode uses existing "+status+" workspace, preserves lifecycle and immediately restores guards",async()=>{
    const f=fixture(status),{scope,lifecycle,etb}=f;
    const body={scenarioId:scope.id,requestId:randomUUID(),information:"Demo",direction:"intern"};
    const user={id:42,displayName:"Admin",role:"S3"};
    assert.equal((await etb.list()).writable,false);
    await assert.rejects(etb.add(body,user,scope),{status:409});
    await assert.rejects(lifecycle.setDemoMode({scope:{...scope,id:"foreign"},actor,enabled:true}),{status:409});
    await assert.rejects(lifecycle.setDemoMode({scope,actor,enabled:"true"}),{status:400});
    const original={...f.pointer};
    await lifecycle.setDemoMode({scope,actor,enabled:true});
    await lifecycle.setDemoMode({scope,actor,enabled:true});
    assert.equal(f.audit.length,1);
    assert.deepEqual({...f.pointer,demo_started_at:null},original);
    assert.equal((await etb.list()).writable,true);
    assert.equal((await etb.add(body,user,scope)).entry.scenario_id,scope.id);
    assert.equal((await etb.sync()).status,"active");
    await lifecycle.withActive(scope,({scenario})=>assert.equal(scenario.active,false));
    await lifecycle.withOperational(scope,()=>{});
    await lifecycle.setDemoMode({scope,actor,enabled:false});
    assert.equal(f.audit.length,2);
    assert.equal(f.writes.length,1);
    assert.equal((await etb.list()).writable,false);
    await assert.rejects(etb.add({...body,requestId:randomUUID()},user,scope),{status:409});
    await assert.rejects(lifecycle.withActive(scope,()=>{}),{status:status==="planned"?400:409});
    await lifecycle.withBoard(scope,()=>{});
  });
}
test("active real Stab retains its original start boundary and millisecond precision",()=>{
  const state={scenario_id:"real",active:true,started_at:new Date("2026-01-01T10:00:00.789Z"),demo_started_at:new Date()};
  assert.equal(operationalEtbAllowed(state),true);
  assert.equal(operationalEtbStart(state),state.started_at.getTime());
});

 test("demo switch accepts an empty workspace without creating a scenario or lifecycle",async()=>{
  const f=fixture("planned");
  f.pointer.scenario_id=null;
  const scope={id:null,generation:null};
  await assert.rejects(f.lifecycle.setDemoMode({scope:{id:"foreign",generation:null},actor,enabled:true}),{status:409});
  const enabled=await f.lifecycle.setDemoMode({scope,actor,enabled:true});
  assert.equal(enabled.demoChanged,true);
  assert.ok(enabled.demo_started_at);
  assert.equal(enabled.scenario_id,null);
  assert.equal(enabled.active,false);
  assert.equal((await f.lifecycle.setDemoMode({scope,actor,enabled:true})).demoChanged,false);
  const disabled=await f.lifecycle.setDemoMode({scope,actor,enabled:false,etbPolicy:{rules:DEFAULT_ETB_RULES,version:1}});
  assert.equal(disabled.demo_started_at,null);
  assert.equal(disabled.scenario_id,null);
  assert.equal(f.audit.length,0);
  assert.equal(f.writes.length,0);
});
