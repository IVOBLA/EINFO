import test from 'node:test';
import assert from 'node:assert/strict';
import {createExclusiveMaintenance} from '../utils/exclusiveMaintenance.mjs';
function fixture({marker=null,precondition=async()=>{},verify=async()=>{}}={}){
  let closed=false;
  const gate={enter:async()=>{if(closed)throw Error('locked');closed=true;},leave:()=>{closed=false;}};
  const repository={read:async()=>marker,acquire:async m=>{if(marker)throw Error('exists');marker=m;return m},release:async id=>{if(marker?.id!==id)throw Error('wrong id');marker=null;}};
  return {gate,repository,closed:()=>closed,service:createExclusiveMaintenance({gate,repository,checkPreconditions:precondition,verifyRecovery:verify})};
}
test('checks preconditions while gate is closed; normal release clears persistent marker',async()=>{
  const f=fixture();
  const lease=await f.service.acquire({id:'run',purpose:'test',actor:'admin'});
  assert.equal(f.closed(),true);await lease.assertExclusive();
  await lease.release();assert.equal(f.closed(),false);assert.equal(await f.repository.read(),null);
});
test('failed precondition leaves normal operation available',async()=>{
  const f=fixture({precondition:async()=>{throw Error('staff active')}});
  await assert.rejects(f.service.acquire({id:'run',purpose:'test',actor:'admin'}));
  assert.equal(f.closed(),false);
});
test('restart with durable marker requires verified recovery before release',async()=>{
  const f=fixture({marker:{id:'run',purpose:'test'},verify:async()=>{throw Error('uncertain')}});
  assert.equal(await f.service.restore(),true);assert.equal(f.closed(),true);
  await assert.rejects(f.service.recover({actor:'admin'}));assert.equal(f.closed(),true);
});
import {createExclusiveMaintenanceRepository} from '../services/exclusiveMaintenanceRepository.mjs';
test('database repository uses a singleton and parameterized conditional release',async()=>{
  const calls=[];
  const repository=createExclusiveMaintenanceRepository({transaction:async fn=>fn({query:async(sql,params)=>{calls.push({sql,params});return {rows:[{id:'run'}],rowCount:1}}})});
  await repository.acquire({id:'run',purpose:'test',actor:'admin'});
  await repository.release('run');
  assert.match(calls[0].sql,/ON CONFLICT\(singleton\) DO NOTHING/);
  assert.deepEqual(calls[0].params,['run','test','admin']);
  assert.match(calls[1].sql,/operation_id=\$1::uuid/);
});
test('failed release is uncertain and requires recovery',async()=>{
  const f=fixture();
  const lease=await f.service.acquire({id:'run',purpose:'test',actor:'admin'});
  const release=f.repository.release;f.repository.release=async()=>{throw Error('connection lost')};
  await assert.rejects(lease.release());assert.equal(f.closed(),true);assert.equal(f.service.status().recoveryRequired,true);
  f.repository.release=release;await f.service.recover({actor:'admin'});assert.equal(f.closed(),false);
});
test('worker can require recovery without releasing durable marker',async()=>{
  const f=fixture();
  const lease=await f.service.acquire({id:'run',purpose:'test',actor:'admin'});
  lease.requireRecovery();
  assert.equal(f.service.status().recoveryRequired,true);
  await assert.rejects(lease.release(),/Wiederherstellung/);
  assert.equal(f.closed(),true);
  assert.equal((await f.repository.read()).id,'run');
  await f.service.recover({actor:'admin'});
  assert.equal(f.closed(),false);
});
