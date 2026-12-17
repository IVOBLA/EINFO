import test from 'node:test';
import assert from 'node:assert/strict';
import {createBenchmarkManager} from '../manager.mjs';
import {createOperationalMaintenance} from '../../../server/services/operationalMaintenance.mjs';
import {createRestoreGate} from '../../../server/utils/restoreGate.mjs';
const id='00000000-0000-4000-8000-000000000001';
const other='00000000-0000-4000-8000-000000000002';
const idle={staffActive:false,masterUnlocked:true,simulationActive:false,scanActive:false,otherOperationActive:false,externalWritersActive:false};
function fixture({enabled=true,execute,readState=async()=>idle,finishError=false}={}){
  const events=[],gate=createRestoreGate();
  let marker=null,state={id,status:'queued',nextIndex:0,plan:[{index:0},{index:1}]};
  const authorize=async actor=>actor==='admin';
  const maintenance=createOperationalMaintenance({gate,authorize:({actor})=>authorize(actor),readState,verifyRecovery:async()=>true,
    repository:{read:async()=>marker,acquire:async value=>marker=value,release:async(id,leaseId)=>{assert.equal(marker.id,id);assert.equal(marker.leaseId,leaseId);events.push('release');marker=null;}}});
  const repository={settings:async()=>({enabled}),load:async()=>structuredClone(state),start:async()=>{state.status='running';},
    checkpoint:async(_,index)=>{assert.equal(index,state.nextIndex);state.nextIndex++;events.push('checkpoint:'+index);},
    finish:async(_,status)=>{if(finishError)throw Error('db failure');state.status=status;events.push(status);},markRecovery:async()=>{}};
  const manager=createBenchmarkManager({repository,maintenance,authorize,createAdapter:async()=>({
    execute:async(item,context)=>{events.push('case:'+item.index);assert.equal(gate.active,true);return execute?execute(item,context):{};},
    cleanup:async()=>events.push('cleanup')
  })});
  return {manager,gate,maintenance,events,state};
}
test('disabled module and unauthorized calls do not enter the Core gate',async()=>{
  const f=fixture({enabled:false});
  await assert.rejects(f.manager.start({runId:id,actor:'admin'}),/nicht aktiviert/);
  await assert.rejects(f.manager.start({runId:id,actor:'user'}),{status:403});
  await assert.rejects(f.manager.status('user'),{status:403});
  assert.equal(f.gate.active,false);
});
test('manager uses Core admission; active staff prevents even the first case',async()=>{
  const f=fixture({readState:async()=>({...idle,staffActive:true})});
  await f.manager.start({runId:id,actor:'admin'});
  const status=await f.manager.settle();
  assert.equal(status.phase,'failed');
  assert.match(status.error,/Stabsbetrieb/);
  assert.deepEqual(f.events,[]);
  assert.equal(f.gate.active,false);
});
test('single active job, pause at checkpoint and resume with the same run',async()=>{
  let begin,release;
  const started=new Promise(resolve=>begin=resolve),pending=new Promise(resolve=>release=resolve);
  const f=fixture({execute:async item=>{if(item.index===0){begin();await pending;}return {};}});
  await f.manager.start({runId:id,actor:'admin'});
  await started;
  await assert.rejects(f.manager.start({runId:other,actor:'admin'}),/bereits aktiv/);
  await assert.rejects(f.manager.pause({runId:id,actor:'user'}),{status:403});
  await f.manager.pause({runId:id,actor:'admin'});
  release();
  assert.equal((await f.manager.settle()).phase,'paused');
  assert.deepEqual(f.events,['case:0','checkpoint:0','cleanup','paused','release']);
  await f.manager.start({runId:id,actor:'admin'});
  assert.equal((await f.manager.settle()).phase,'completed');
  assert.deepEqual(f.events.slice(5),['case:1','checkpoint:1','cleanup','completed','release']);
});
test('abort does not release the gate until adapter cancellation and cleanup finish',async()=>{
  let begin;
  const started=new Promise(resolve=>begin=resolve);
  const f=fixture({execute:(_item,{signal})=>new Promise((_,reject)=>{begin();signal.addEventListener('abort',()=>reject(signal.reason),{once:true});})});
  await f.manager.start({runId:id,actor:'admin'});
  await started;
  await f.manager.abort({runId:id,actor:'admin'});
  assert.equal((await f.manager.settle()).phase,'aborted');
  assert.deepEqual(f.events,['case:0','cleanup','aborted','release']);
  assert.equal(f.gate.active,false);
});
test('uncertain final status is exposed as recovery and keeps the Core gate closed',async()=>{
  const f=fixture({finishError:true});
  await f.manager.start({runId:id,actor:'admin'});
  assert.equal((await f.manager.settle()).phase,'recovery');
  assert.equal(f.maintenance.status().recoveryRequired,true);
  assert.equal(f.gate.active,true);
});
