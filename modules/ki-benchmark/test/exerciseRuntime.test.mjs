import {test} from "node:test";
import assert from "node:assert/strict";
import {createRestoreGate} from "../../../server/utils/restoreGate.mjs";
import {User_authMiddleware} from "../../../server/User_auth.mjs";
import {createExerciseRuntime} from "../exerciseRuntime.mjs";

const id="abcdefff-0000-4000-8000-000000000001";
const base="/api/admin/ki-benchmark";
const off={running:false,starting:false,stopping:false,onceRunning:false};
function setup(){
  const gate=createRestoreGate();
  let marker=null;
  const state={enabled:true,admin:true,unlocked:true,idle:true,external:true,installed:true,
    workspace:{scenario_id:"test",generation:null,status:"planned",active:false,demo_started_at:null},
    processes:{children:off,fetcher:off,worker:off,chatbot:off},scan:{waiting:0,running:0},locks:0,releases:0};
  const runtime=createExerciseRuntime({gate,
    repository:{isInstalled:async()=>state.installed,settings:async()=>({enabled:state.enabled}),
      create:assert.fail,listCustomCases:assert.fail,load:async()=>{throw Error("PRIVATE");}},
    markers:{read:async()=>marker,acquire:async request=>{state.locks++;return marker=request;},
      release:async()=>{state.releases++;marker=null;},checkPeers:async()=>{}},
    readSession:async token=>token==="valid"?{user:{id:5,admin:state.admin}}:null,
    hasAdmin:user=>user.admin,isUnlocked:()=>state.unlocked,readWorkspace:async()=>state.workspace,
    processes:()=>state.processes,scanStats:()=>state.scan,backupIdle:()=>state.idle,
    externalWritersStopped:async()=>state.external,rollbackTransaction:assert.fail,dataDir:".",getOnlineRoles:assert.fail,
    loadConfiguration:assert.fail,loadTemplates:assert.fail,readBehavior:assert.fail,localBaseUrl:"http://localhost:11434"});
  const call=(action,extra={},runId=id)=>{
    const req={sessionId:"valid",user:{id:5},...extra};
    const res={set(k,v){assert.equal(v,"no-store");},status(code){this.code=code;return this;},json(data){return {code:this.code,data};}};
    return action==="control"?runtime.dispatchControl(req,res):runtime.handle(req,res,action,runId);
  };
  return {state,gate,runtime,call};
}
test("live administrator, installation, grant, scope and master lock precede execution",async()=>{
  const {state,call}=setup();
  assert.equal((await call("status",{sessionId:null})).code,401);
  assert.equal((await call("status",{user:{id:6}})).code,403);
  assert.equal((await call("start",{sessionId:"expired",body:{actor:5}})).code,403);
  assert.equal((await call("start",{},"invalid")).code,400);
  state.unlocked=false;
  assert.equal((await call("prepare")).code,423);
  state.unlocked=true;
  state.enabled=false;
  assert.equal((await call("start")).code,409);
  state.enabled=true;state.installed=false;
  assert.equal((await call("status")).code,409);
  state.installed=true;state.workspace.active=true;
  assert.equal((await call("start")).code,409);
  state.workspace.active=false;state.workspace.demo_started_at=new Date();
  assert.equal((await call("prepare")).code,409);
  assert.equal(state.locks,0);
});
test("drain rechecks session, workspace, processes, backup and scanner before SQL admission",async()=>{
  for(const change of [s=>s.admin=false,s=>s.workspace.active=true,s=>s.idle=false,s=>s.external=undefined,
    s=>s.scan.waiting=1,s=>s.scan.running=1,s=>s.unlocked=false,s=>s.processes.worker=null,s=>s.processes.children=null,s=>s.processes.children={...off,running:true},
    s=>s.processes.chatbot={...off,starting:true},s=>s.processes.fetcher={...off,onceRunning:true}]){
    const {state,gate,runtime,call}=setup();
    const finish=gate.begin();
    assert.equal((await call("start")).code,202);
    change(state);finish();
    assert.equal((await runtime.settle()).phase,"failed");
    assert.equal(state.locks,0);
    assert.equal(gate.active,false);
  }
});
test("only exact controls during own maintenance, no release of foreign gates",async()=>{
  const {state,gate,runtime,call}=setup();
  const status=base+"/execution",run=base+"/runs/"+id+"/";
  await gate.enter();
  assert.equal(runtime.maintenanceControl("GET",status),false);
  assert.equal((await call("start")).code,409);
  assert.equal(gate.active,true);
  gate.leave();
  const finish=gate.begin();
  try{
    assert.equal((await call("start")).code,202);
    assert.equal(gate.active,true);
    for(const [method,path] of [["GET",status+"/"],["POST",status],["GET",run+"pause"],["POST",run+"start"],["POST",run+"abort/"],["POST",base+"/prepare"]])
      assert.equal(runtime.maintenanceControl(method,path),false);
    state.enabled=false;
    assert.equal((await call("control",{method:"GET",path:status})).data.active.runId,id);
    assert.equal((await call("control",{method:"POST",path:run+"abort",sessionId:"expired"})).code,403);
    for(const [action,phase] of [["pause","pausing"],["abort","aborting"]])
      assert.equal((await call("control",{method:"POST",path:run+action})).data.phase,phase);
  }finally{finish();}
  await runtime.settle();
  assert.equal(state.locks,state.releases);
  assert.equal(gate.active,false);
  const finalStatus=await call("status");
  assert.equal(finalStatus.code,200);
  assert.ok(!finalStatus.data.active);
  assert.doesNotMatch(JSON.stringify(finalStatus.data),/PRIVATE/);
  assert.equal((await call("start")).code,409);
});
test("maintenance session reader never touches the session or renews a cookie",async()=>{
  const token="a".repeat(48),req={headers:{cookie:"User_sid="+token}};
  const identity={touchSession:assert.fail,readSession:async sid=>{
    assert.equal(sid,token);return {user:{id:5,roles:["Admin"]},session:{last_seen_at:new Date(),created_at:new Date(),expires_at:new Date(Date.now()+60000)}};
  }};
  let next=0;
  await User_authMiddleware({identity,readOnlySession:true})(req,{setHeader:assert.fail},()=>next++);
  assert.equal(next,1);assert.equal(req.sessionId,token);assert.equal(req.user.id,5);
});
test("profile changes require live admin, unlocked idle system and installed addon",async()=>{
  for(const [change,code] of [[s=>s.admin=false,403],[s=>s.unlocked=false,423],[s=>s.workspace.active=true,409],
    [s=>s.processes.worker=null,409],[s=>s.idle=false,409],[s=>s.installed=false,409],[s=>s.enabled=false,409]]){
    const {state,call}=setup();
    change(state);
    assert.equal((await call("profile",{body:{task:"chat",runId:id,index:1,rollback:false}})).code,code);
    assert.equal(state.locks,0);
  }
});
