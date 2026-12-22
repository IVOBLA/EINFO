import test from "node:test";
import assert from "node:assert/strict";
import {changeExecutionGrant,readExecutionGrant,validateOperator} from "../executionGrant.mjs";

// Minimal in-memory Config/Core pair. Tables are present unless listed in "missing".
function fakes({enabled=false,missing=[],marker=false,installed=true}={}){
  const state={enabled,log:[],committed:false,rolledBack:false,statements:[]};
  const present=name=>!missing.includes(name);
  const config={async query(sql,params=[]){
    state.statements.push(sql);
    if(sql.includes("to_regprocedure"))return {rows:[{present:false}]};
    if(sql.includes("to_regclass"))return {rows:[{present:present(params[0].replace("public.",""))}]};
    if(sql.includes("pg_class"))return {rows:installed?params[0].filter(present).map(relname=>({relname})):[]};
    if(sql.includes("ki_benchmark_config_version"))return {rows:[{version:present("ki_benchmark_execution_log")?2:1}]};
    if(sql.startsWith("SELECT enabled FROM public.ki_benchmark_settings"))return {rows:[{enabled:state.enabled}]};
    if(sql.startsWith("UPDATE public.ki_benchmark_settings")){state.pending=params[0];return {rowCount:1};}
    if(sql.includes("INSERT INTO public.ki_benchmark_execution_log")){state.pendingLog={enabled:params[0],previous:params[1],user:params[2],host:params[3]};return {rowCount:1};}
    if(sql.includes("FROM public.ki_benchmark_execution_log"))return {rows:state.log.slice(-1).map(e=>({entry:{enabled:e.enabled,previous:e.previous,
      system_user_name:e.user,host_name:e.host,tool:"install.sh",changed_at:"2026-12-21T08:00:00.000Z"}}))};
    if(sql==="COMMIT"){state.enabled=state.pending??state.enabled;if(state.pendingLog)state.log.push(state.pendingLog);state.committed=true;}
    if(sql==="ROLLBACK"){state.rolledBack=true;state.pending=undefined;state.pendingLog=undefined;}
    return {rows:[]};
  }};
  const core={async query(sql,params=[]){
    if(sql.includes("exclusive_maintenance"))return {rows:marker?[{operation_id:"run"}]:[]};
    if(sql.includes("pg_class"))return {rows:installed?params[0].map(relname=>({relname})):[]};
    if(sql.includes("ki_benchmark_core_version"))return {rows:[{version:2}]};
    return {rows:[]};
  }};
  return {state,config,core};
}
const operator={user:"bfkdo",host:"nuc"};

test("enable requires stopped services, no maintenance and a current installation; logs user and host",async()=>{
  const {state,config,core}=fakes();
  await assert.rejects(changeExecutionGrant({core,config,enabled:true,operator,verifyStopped:async()=>false}),/Stillstand/);
  await assert.rejects(changeExecutionGrant({core,config,enabled:true,operator}),/Stillstand/);
  assert.equal(state.enabled,false);
  const result=await changeExecutionGrant({core,config,enabled:true,operator,verifyStopped:async()=>true});
  assert.deepEqual(result,{installed:true,enabled:true,previous:false,changed:true,logged:true});
  assert.deepEqual(state.log,[{enabled:true,previous:false,user:"bfkdo",host:"nuc"}]);
  const status=await readExecutionGrant(config);
  assert.deepEqual(status,{installed:true,enabled:true,lastChange:{enabled:true,changedAt:"2026-12-21T08:00:00.000Z",user:"bfkdo",host:"nuc",tool:"install.sh",esasUser:null},adminPanel:false});
});

test("enable is refused during open maintenance or on revision 1 without log table",async()=>{
  for(const options of [{marker:true},{missing:["ki_benchmark_execution_log"]},{installed:false}]){
    const {state,config,core}=fakes(options);
    await assert.rejects(changeExecutionGrant({core,config,enabled:true,operator,verifyStopped:async()=>true}),/Wartung|aktualisieren|installiert/);
    assert.equal(state.enabled,false);
    assert.equal(state.statements.includes("BEGIN"),false);
  }
});

test("enable rolls back when a service starts before commit",async()=>{
  const {state,config,core}=fakes();
  let calls=0;
  await assert.rejects(changeExecutionGrant({core,config,enabled:true,operator,verifyStopped:async()=>++calls===1}),/während/);
  assert.equal(state.enabled,false);assert.equal(state.rolledBack,true);assert.deepEqual(state.log,[]);
});

test("disable works without stop confirmation, during maintenance and without log table",async()=>{
  const {state,config,core}=fakes({enabled:true,marker:true});
  const result=await changeExecutionGrant({core,config,enabled:false,operator});
  assert.equal(result.enabled,false);assert.equal(state.enabled,false);assert.equal(state.log.length,1);
  const legacy=fakes({enabled:true,missing:["ki_benchmark_execution_log"]});
  assert.equal((await changeExecutionGrant({core:legacy.core,config:legacy.config,enabled:false,operator})).logged,false);
  assert.equal(legacy.state.enabled,false);
  const absent=fakes({missing:["ki_benchmark_settings","ki_benchmark_execution_log"]});
  assert.deepEqual(await changeExecutionGrant({core:absent.core,config:absent.config,enabled:false,operator}),
    {installed:false,enabled:false,previous:false,changed:false,logged:false});
});

test("operator identity is validated before any database access",async()=>{
  for(const bad of [{user:"",host:"nuc"},{user:"a b",host:"nuc"},{user:"root",host:"-x"},{user:"root;drop",host:"nuc"},null])
    assert.throws(()=>validateOperator(bad),/ungültig/);
  const {state,config,core}=fakes();
  await assert.rejects(changeExecutionGrant({core,config,enabled:false,operator:{user:"x y",host:"nuc"}}),/ungültig/);
  assert.deepEqual(state.statements,[]);
});
