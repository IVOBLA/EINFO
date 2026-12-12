import test from 'node:test';
import assert from 'node:assert/strict';
import {buildExecutionPlan,executeBenchmark} from '../runner.mjs';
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
