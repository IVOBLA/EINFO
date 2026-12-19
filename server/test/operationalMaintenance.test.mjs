import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createRestoreGate} from '../utils/restoreGate.mjs';
import {createOperationalMaintenance} from '../services/operationalMaintenance.mjs';
const idle=Object.freeze({staffActive:false,masterUnlocked:true,simulationActive:false,scanActive:false,otherOperationActive:false,externalWritersActive:false});
function fixture({state=idle,marker=null,authorize=async({actor})=>actor==='admin',verifyRecovery=async()=>true}={}){
  const gate=createRestoreGate();
  let writes=0;
  if(marker)marker={...marker,leaseId:marker.leaseId??randomUUID()};
  const repository={
    read:async()=>marker,
    acquire:async data=>{assert.equal(gate.active,true);assert.equal(gate.inflight,0);writes++;return marker=data;},
    release:async(id,leaseId)=>{assert.equal(marker.id,id);assert.equal(marker.leaseId,leaseId);marker=null;}
  };
  const service=createOperationalMaintenance({gate,repository,authorize,verifyRecovery,
    readState:async()=>{assert.equal(gate.active,true);assert.equal(gate.inflight,0);return state;}});
  return {gate,repository,service,writes:()=>writes};
}
const request={id:'run',purpose:'exclusive-test',actor:'admin'};
test('admission drains the application gate before checking preconditions and persists the marker',async()=>{
  const f=fixture();
  const release=f.gate.begin();
  const pending=f.service.acquire(request);
  assert.equal(f.gate.active,true);
  assert.equal(f.gate.begin(),null);
  assert.equal(f.writes(),0);
  release();
  const lease=await pending;
  await lease.assertExclusive();
  assert.equal(f.writes(),1);
  assert.equal(f.gate.begin(),null);
  await lease.release();
  assert.equal(f.gate.active,false);
});
test('all admission conditions must be explicitly confirmed, no mutation on rejection',async()=>{
  for(const key of Object.keys(idle)){
    for(const value of [!idle[key],undefined]){
      const f=fixture({state:{...idle,[key]:value}});
      await assert.rejects(f.service.acquire(request));
      assert.equal(f.writes(),0);
      assert.equal(f.gate.active,false);
    }
  }
});
test('non-admin cannot acquire the lease',async()=>{
  const f=fixture();
  await assert.rejects(f.service.acquire({...request,actor:'user'}),{status:403});
  assert.equal(f.writes(),0);
  assert.equal(f.gate.active,false);
});
test('restart recovery requires administrator and affirmative integrity verification',async()=>{
  let verified=false;
  const f=fixture({marker:request,verifyRecovery:async()=>verified});
  await f.service.restore();
  await assert.rejects(f.service.recover({actor:'user'}),{status:403});
  await assert.rejects(f.service.recover({actor:'admin'}),/nicht nachgewiesen/);
  assert.equal(f.gate.active,true);
  assert.equal((await f.repository.read()).id,'run');
  verified=true;
  await f.service.recover({actor:'admin'});
  assert.equal(f.gate.active,false);
  assert.equal(await f.repository.read(),null);
});
