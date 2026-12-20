import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {buildExecutionPlan,executeBenchmark} from '../runner.mjs';
import {candidateProfiles} from '../profiles.mjs';
const model={name:'mock',digest:'abc',serverId:'local',tasks:['chat']};
const cases=Array.from({length:12},(_,i)=>({id:'c'+i,task:'chat'}));
test('quick plan does not duplicate cases and preserves model identity',()=>{
  const plan=buildExecutionPlan({cases,models:[model],mode:'quick'});
  assert.equal(plan.length,10);
  assert.equal(plan[0].model.digest,'abc');
});
test('sequential execution, checkpoint and cleanup before lock release',async()=>{
  const events=[];
  const plan=buildExecutionPlan({cases:cases.slice(0,2),models:[model]});
  await executeBenchmark({runId:'a',repository:{start:async()=>{},load:async()=>({plan,nextIndex:0,status:'queued'}),checkpoint:async(_,i)=>events.push('save'+i),finish:async()=>events.push('finish')},guard:{acquire:async()=>({assertExclusive:async()=>{},release:async()=>events.push('release')})},adapter:{execute:async i=>{events.push('run'+i.index);return {};},cleanup:async()=>events.push('cleanup')}});
  assert.deepEqual(events,['run0','save0','run1','save1','cleanup','finish','release']);
});
test('failed cleanup preserves exclusivity and marks recovery',async()=>{
  let released=false,recovery=false;
  await assert.rejects(executeBenchmark({runId:'a',repository:{start:async()=>{},load:async()=>({plan:[{}],nextIndex:0,status:'queued'}),markRecovery:async()=>{recovery=true}},guard:{acquire:async()=>({assertExclusive:async()=>{},release:async()=>{released=true}})},adapter:{execute:async()=>{throw Error('failure')},cleanup:async()=>{throw Error('cleanup')}}}));
  assert.equal(released,false);assert.equal(recovery,true);
});

test('completion status persistence failure keeps exclusive lock',async()=>{
  let released=false;
  await assert.rejects(executeBenchmark({
    runId:'a',
    repository:{
      load:async()=>({plan:[{}],nextIndex:0,status:'queued'}),
      start:async()=>{},
      checkpoint:async()=>{},
      finish:async()=>{throw Error('database unavailable')},
      markRecovery:async()=>{throw Error('database unavailable')}
    },
    guard:{acquire:async()=>({assertExclusive:async()=>{},release:async()=>{released=true}})},
    adapter:{execute:async()=>({}),cleanup:async()=>{}}
  }));
  assert.equal(released,false);
});
test('successful failure-status persistence permits safe lock release',async()=>{
  const events=[];
  await assert.rejects(executeBenchmark({
    runId:'a',
    repository:{
      load:async()=>({plan:[{}],nextIndex:0,status:'queued'}),
      start:async()=>{},
      finish:async(_,status)=>events.push('finish:'+status),
      markRecovery:async()=>events.push('recovery')
    },
    guard:{acquire:async()=>({assertExclusive:async()=>{},release:async()=>events.push('release')})},
    adapter:{execute:async()=>{throw Error('model failure')},cleanup:async()=>events.push('cleanup')}
  }),/model failure/);
  assert.deepEqual(events,['cleanup','finish:failed','release']);
});
test('uncertain start exposes recovery on the live lease',async()=>{
  let recovery=false,released=false;
  await assert.rejects(executeBenchmark({
    runId:'a',
    repository:{load:async()=>({plan:[{}],nextIndex:0,status:'queued'}),start:async()=>{throw Error('uncertain start')}},
    guard:{acquire:async()=>({requireRecovery:()=>{recovery=true},release:async()=>{released=true}})},
    adapter:{cleanup:async()=>{}}
  }),/uncertain start/);
  assert.equal(recovery,true);
  assert.equal(released,false);
});

test('missing, corrupt or completed run is rejected without touching adapter or keeping the gate closed',async()=>{
  for(const run of [null,{plan:[],nextIndex:-1,status:'queued'},{plan:[],nextIndex:0,status:'completed'}]){
    const events=[];
    await assert.rejects(executeBenchmark({
      runId:'a',repository:{load:async()=>run,start:async()=>events.push('start')},
      guard:{acquire:async()=>({release:async()=>events.push('release'),requireRecovery:()=>events.push('recovery')})},
      adapter:{execute:async()=>events.push('execute'),cleanup:async()=>events.push('cleanup')}
    }));
    assert.deepEqual(events,['release']);
  }
});
test('confirmed no-op start releases lease without adapter cleanup',async()=>{
  const events=[];
  await assert.rejects(executeBenchmark({
    runId:'a',repository:{load:async()=>({plan:[],nextIndex:0,status:'queued'}),start:async()=>{throw Object.assign(Error('not startable'),{code:'BENCHMARK_START_REJECTED'});}},
    guard:{acquire:async()=>({release:async()=>events.push('release'),requireRecovery:()=>events.push('recovery')})},
    adapter:{cleanup:async()=>events.push('cleanup')}
  }),/not startable/);
  assert.deepEqual(events,['release']);
});
test('read failure before start safely releases the lease',async()=>{
  const events=[];
  await assert.rejects(executeBenchmark({
    runId:'a',repository:{load:async()=>{throw Error('read failed');}},
    guard:{acquire:async()=>({release:async()=>events.push('release'),requireRecovery:()=>events.push('recovery')})},
    adapter:{cleanup:async()=>events.push('cleanup')}
  }),/read failed/);
  assert.deepEqual(events,['release']);
});

test('pause is durable at a completed checkpoint and resume never repeats completed work',async()=>{
  const plan=buildExecutionPlan({cases:cases.slice(0,3),models:[model]});
  let state={plan,nextIndex:0,status:'queued'},events=[];
  const repository={
    load:async()=>structuredClone(state),
    start:async()=>{state.status='running';},
    checkpoint:async(_,index)=>{assert.equal(index,state.nextIndex);state.nextIndex++;events.push('save'+index);},
    finish:async(_,status)=>{state.status=status;events.push(status);}
  };
  const guard={acquire:async()=>({assertExclusive:async()=>{},release:async()=>events.push('release')})};
  const adapter={execute:async i=>{events.push('run'+i.index);return {};},cleanup:async()=>events.push('cleanup')};
  const paused=await executeBenchmark({runId:'a',repository,guard,adapter,pauseRequested:({nextIndex})=>nextIndex===1});
  assert.deepEqual(paused,{status:'paused',nextIndex:1});
  assert.deepEqual(events,['run0','save0','cleanup','paused','release']);
  events=[];
  const completed=await executeBenchmark({runId:'a',repository,guard,adapter});
  assert.deepEqual(completed,{status:'completed',nextIndex:3});
  assert.deepEqual(events,['run1','save1','run2','save2','cleanup','completed','release']);
});
test('failed pause status persistence does not release the maintenance lock',async()=>{
  const events=[];
  await assert.rejects(executeBenchmark({
    runId:'a',repository:{load:async()=>({plan:[{}],nextIndex:0,status:'queued'}),start:async()=>{},finish:async()=>{throw Error('db failure');},markRecovery:async()=>events.push('mark')},
    guard:{acquire:async()=>({assertExclusive:async()=>{},release:async()=>events.push('release'),requireRecovery:()=>events.push('recovery')})},
    adapter:{cleanup:async()=>events.push('cleanup')},pauseRequested:()=>true
  }),/db failure/);
  assert.deepEqual(events,['cleanup','mark','recovery']);
});
test('abort while the pause request is evaluated never executes a new case',async()=>{
  const controller=new AbortController(),events=[];
  await assert.rejects(executeBenchmark({
    runId:'a',repository:{load:async()=>({plan:[{}],nextIndex:0,status:'queued'}),start:async()=>{},finish:async(_,status)=>events.push(status)},
    guard:{acquire:async()=>({assertExclusive:async()=>{},release:async()=>events.push('release')})},
    adapter:{execute:async()=>events.push('execute'),cleanup:async()=>events.push('cleanup')},
    signal:controller.signal,pauseRequested:()=>{controller.abort(Error('stop'));return true;}
  }),/stop/);
  assert.deepEqual(events,['cleanup','aborted','release']);
});

const sequencePlan=()=>buildExecutionPlan({cases:Array.from({length:100},(_,i)=>({id:"long-"+i,task:"operations"})),models:[{...model,tasks:["operations"]}],mode:"long"});
function sequenceFixture(plan=sequencePlan()){
  const events=[],results=new Map();
  let state={plan,nextIndex:0,status:"queued"};
  const repository={
    load:async()=>structuredClone(state),
    start:async()=>{events.push("start");state.status="running";},
    checkpoint:async(_,index,result)=>{results.set(index,structuredClone(result));state.nextIndex++;},
    checkpointAt:async(_,index)=>results.get(index)??null,
    finish:async(_,status)=>{state.status=status;events.push(status);}
  };
  const guard={acquire:async()=>({assertExclusive:async()=>{},release:async()=>events.push("release")})};
  return {events,results,repository,guard};
}
test("long sequence cannot be silently executed as independent prompts",async()=>{
  const f=sequenceFixture();let calls=0;
  await assert.rejects(executeBenchmark({runId:"a",...f,adapter:{execute:async()=>{calls++;},cleanup:async()=>{}}}),/persistent.*Simulationskontext/);
  assert.equal(calls,0);assert.deepEqual(f.events,["release"]);
});
test("long sequence resumes from the exact previous durable checkpoint",async()=>{
  const f=sequenceFixture(),seen=[];
  const adapter={executeSequenceStep:async(item,{previousContext})=>{
    seen.push([item.sequence.step,previousContext?.step??null]);
    return {result:{completed:true},context:{step:item.sequence.step}};
  },cleanup:async()=>{}};
  const args={runId:"a",...f,adapter};
  await executeBenchmark({...args,pauseRequested:({nextIndex})=>nextIndex===2});
  await executeBenchmark({...args,pauseRequested:({nextIndex})=>nextIndex===3});
  assert.deepEqual(seen,[[0,null],[1,0],[2,1]]);
  assert.equal(f.results.get(2).sequenceCheckpoint.context.step,2);
});
test("missing or corrupted previous context never invokes next sequence step",async()=>{
  const f=sequenceFixture(),seen=[];
  const adapter={executeSequenceStep:async(item)=>{seen.push(item.index);return {result:{},context:{step:0}};},cleanup:async()=>{}};
  const args={runId:"a",...f,adapter};
  await executeBenchmark({...args,pauseRequested:({nextIndex})=>nextIndex===1});
  f.results.delete(0);
  await assert.rejects(executeBenchmark(args),/Vorheriger Simulationskontext/);
  assert.deepEqual(seen,[0]);
});
test("mixed or reordered long plan is rejected before start",async()=>{
  const plan=sequencePlan();plan[1].sequence.step=2;
  const f=sequenceFixture(plan);
  await assert.rejects(executeBenchmark({runId:"a",...f,adapter:{executeSequenceStep:async()=>assert.fail("unexpected"),cleanup:async()=>{}}}),/Inkonsistente/);
  assert.deepEqual(f.events,["release"]);
});

test("unconfirmed Core rollback or model cleanup proof preserves recovery even if cleanup succeeds",async()=>{
  for(const code of ["EINFO_ROLLBACK_UNCONFIRMED","BENCHMARK_APPLICATION_UNCONFIRMED","BENCHMARK_MODEL_UNCONFIRMED"]){
    const events=[];
    await assert.rejects(executeBenchmark({
      runId:"run",repository:{load:async()=>({plan:[{}],nextIndex:0,status:"queued"}),start:async()=>{},finish:async()=>events.push("finish"),markRecovery:async()=>events.push("mark")},
      guard:{acquire:async()=>({assertExclusive:async()=>{},release:async()=>events.push("release"),requireRecovery:()=>events.push("recovery")})},
      adapter:{execute:async()=>{throw Object.assign(Error("proof missing"),{code});},cleanup:async()=>events.push("cleanup")}
    }),{code});
    assert.deepEqual(events,["cleanup","mark","recovery"]);
  }
});
test("test plans reference scan revisions without storing image bytes per model and repetition",()=>{
  const sha=createHash("sha256").update("").digest("hex");
  const scan={id:"scan",task:"scan",fixtureType:"image",version:"v1",image:"large-image",reference:"",review:{approved:true,privacyConfirmed:true,sourceKind:"real-scan",reviewerId:"unit-test",reviewedAt:"2026-12-12T00:00:00Z",imageSha256:sha,referenceSha256:sha}};
  const scanModel={...model,tasks:["scan"]};
  const plan=buildExecutionPlan({cases:[scan],models:[scanModel],repetitions:2});
  assert.equal(plan.length,2);
  assert.ok(plan.every(item=>!("image" in item.fixture)&&item.fixture.review.imageSha256===sha));
  assert.equal(scan.image,"large-image");
  assert.throws(()=>buildExecutionPlan({cases:[{...scan,review:undefined}],models:[scanModel]}),/freigegebene Bildreferenz/);
});
test("duplicate models and oversized plans rejected, quick selection linear",()=>{
  assert.throws(()=>buildExecutionPlan({cases,models:[model,model]}),/Doppelte Modellidentität/);
  const large=Array.from({length:101},(_,i)=>({id:"case-"+i,task:"chat"}));
  assert.throws(()=>buildExecutionPlan({cases:large,models:[model],repetitions:100}),/10000/);
});

test('runner binds start, checkpoint and terminal status to the acquired lease',async()=>{
  const events=[];
  const lease={assertExclusive:async()=>{},release:async()=>events.push('release')};
  const expectLease=(actual,name)=>{assert.equal(actual,lease);events.push(name);};
  await executeBenchmark({
    runId:'a',
    repository:{load:async()=>({plan:[{}],nextIndex:0,status:'queued'}),
      start:async(_,owner)=>expectLease(owner,'start'),
      checkpoint:async(_id,_index,_result,owner)=>expectLease(owner,'checkpoint'),
      finish:async(_id,_status,owner)=>expectLease(owner,'finish')},
    guard:{acquire:async()=>lease},
    adapter:{execute:async()=>({}),cleanup:async()=>{}}
  });
  assert.deepEqual(events,['start','checkpoint','finish','release']);
});
test('runner cannot mark a replacement run as recovery using an old lease',async()=>{
  const events=[];
  const lease={assertExclusive:async()=>{},requireRecovery:()=>events.push('recovery'),release:async()=>events.push('release')};
  await assert.rejects(executeBenchmark({
    runId:'a',
    repository:{load:async()=>({plan:[{}],nextIndex:0,status:'queued'}),
      start:async(_,owner)=>assert.equal(owner,lease),
      markRecovery:async(_id,_reason,owner)=>{assert.equal(owner,lease);events.push('mark');}},
    guard:{acquire:async()=>lease},
    adapter:{execute:async()=>{throw Object.assign(Error('unknown rollback'),{code:'EINFO_ROLLBACK_UNCONFIRMED'});},cleanup:async()=>{}}
  }),/unknown rollback/);
  assert.deepEqual(events,['mark','recovery']);
});

test("explicit parameter profiles create distinct sequential case matrices for the same model",()=>{
  const [base,variant]=candidateProfiles("chat",{temperature:.02,num_ctx:4096},{temperature:[.1],contexts:[]});
  const a={...model,profile:base},b={...model,profile:variant};
  const plan=buildExecutionPlan({cases:cases.slice(0,2),models:[a,b],repetitions:2});
  assert.equal(plan.length,8);
  assert.deepEqual(plan.map(item=>item.model.profile.id),[...Array(4).fill(base.id),...Array(4).fill(variant.id)]);
  assert.deepEqual(plan.slice(0,4).map(item=>item.fixture.id),plan.slice(4).map(item=>item.fixture.id));
  assert.throws(()=>buildExecutionPlan({cases,models:[a,a]}),/Doppelte Modellidentität/);
  assert.throws(()=>buildExecutionPlan({cases,models:[model,a]}),/nicht gemischt/);
  assert.throws(()=>buildExecutionPlan({cases,models:[{...a,tasks:["chat","analysis"]}]}),/genau einer/);
  const different=candidateProfiles("chat",{temperature:.02,num_ctx:8192},{temperature:[],contexts:[]})[0];
  assert.throws(()=>buildExecutionPlan({cases,models:[a,{...b,profile:different}]}),/dieselbe Basiskonfiguration/);
  const [scan]=candidateProfiles("scan",{temperature:0},{temperature:[],contexts:[]});
  assert.throws(()=>buildExecutionPlan({cases,models:[{...model,tasks:["scan"],profile:scan}]}),/nicht unterstütztes/);
});
test("long simulation parameter profiles each retain their own closed 100-step sequence",()=>{
  const profiles=candidateProfiles("operations",{temperature:.02,num_ctx:4096},{temperature:[.1],contexts:[]});
  const plan=buildExecutionPlan({cases:Array.from({length:100},(_,i)=>({id:"ops-"+i,task:"operations"})),
    models:profiles.map(profile=>({...model,tasks:["operations"],profile})),mode:"long"});
  assert.equal(plan.length,200);
  assert.deepEqual(plan[99].sequence,{startIndex:0,step:99,total:100});
  assert.deepEqual(plan[100].sequence,{startIndex:100,step:0,total:100});
  assert.equal(plan[99].model.profile.id,profiles[0].id);
  assert.equal(plan[100].model.profile.id,profiles[1].id);
});

test("next model sequence obtains the original checkpoint even after pause at sequence boundary",async()=>{
  const plan=buildExecutionPlan({cases:Array.from({length:100},(_,i)=>({id:"long-"+i,task:"operations"})),
    models:[{...model,tasks:["operations"]},{...model,name:"another",digest:"other",tasks:["operations"]}],mode:"long"});
  const f=sequenceFixture(plan),baseline={baselineDigest:"original",runId:"a"};
  f.repository.load=async()=>({plan,nextIndex:100,status:"paused"});
  f.results.set(0,{sequenceCheckpoint:{startIndex:0,step:0,total:100,context:baseline}});
  let calls=0;
  const adapter={executeSequenceStep:async(item,{previousContext,referenceContext})=>{
    calls++;assert.equal(item.index,100);assert.equal(previousContext,null);assert.deepEqual(referenceContext,baseline);
    return {result:{},context:{baselineDigest:referenceContext.baselineDigest}};
  },cleanup:async()=>{}};
  await executeBenchmark({runId:"a",...f,adapter,pauseRequested:({nextIndex})=>nextIndex===101});
  assert.equal(calls,1);
  f.results.delete(0);
  await assert.rejects(executeBenchmark({runId:"a",...f,adapter}),/Ursprünglicher Simulationsvergleichskontext/);
  assert.equal(calls,1);
});
