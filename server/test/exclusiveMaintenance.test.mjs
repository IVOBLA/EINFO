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

test('overlapping recovery is rejected and cannot release a subsequent lease',async()=>{
  let begin,finish;
  const started=new Promise(resolve=>{begin=resolve});
  const pending=new Promise(resolve=>{finish=resolve});
  const f=fixture({marker:{id:'A',purpose:'test'},verify:async()=>{begin();await pending;}});
  await f.service.restore();
  const first=f.service.recover({actor:'admin'});
  await started;
  await assert.rejects(f.service.recover({actor:'admin'}),/läuft bereits/);
  finish();
  await first;
  const lease=await f.service.acquire({id:'B',purpose:'test',actor:'admin'});
  await lease.assertExclusive();
  assert.equal((await f.repository.read()).id,'B');
  assert.equal(f.closed(),true);
  await lease.release();
});
test('failed verification permits a later recovery attempt',async()=>{
  let attempts=0;
  const f=fixture({marker:{id:'A',purpose:'test'},verify:async()=>{if(++attempts===1)throw Error('uncertain');}});
  await f.service.restore();
  await assert.rejects(f.service.recover({actor:'admin'}),/uncertain/);
  assert.equal(f.closed(),true);
  await f.service.recover({actor:'admin'});
  assert.equal(f.closed(),false);
});

import {assertNoPersistedMaintenance} from '../services/exclusiveMaintenanceRepository.mjs';
test('startup checks fail closed on persisted maintenance or uncertain database read',async()=>{
  await assertNoPersistedMaintenance({read:async()=>null});
  for(const marker of [{id:'run',purpose:'ki-benchmark'},undefined]){
    await assert.rejects(assertNoPersistedMaintenance({read:async()=>marker}),{code:'EINFO_MAINTENANCE_RECOVERY_REQUIRED'});
  }
  await assert.rejects(assertNoPersistedMaintenance({read:async()=>{throw Error('offline')}}),/offline/);
});

test('stale lease cannot assert, release or poison a resumed run with the same ID',async()=>{
  const f=fixture(),request={id:'same',purpose:'test',actor:'admin'};
  const old=await f.service.acquire(request);
  await old.release();
  const current=await f.service.acquire(request);
  await assert.rejects(old.assertExclusive(),/verloren/);
  assert.throws(()=>old.requireRecovery(),/stimmt nicht überein/);
  await assert.rejects(old.release(),/Wiederherstellung/);
  assert.equal(f.service.status().recoveryRequired,false);
  assert.equal((await f.repository.read()).id,'same');
  assert.equal(f.closed(),true);
  await current.assertExclusive();
  await current.release();
  assert.equal(f.closed(),false);
});

test('overlapping release requests cannot remove or poison a later lease',async()=>{
  const f=fixture(),request={id:'same',purpose:'test',actor:'admin'};
  const lease=await f.service.acquire(request);
  const release=f.repository.release;
  let begin,finish,count=0;
  const started=new Promise(resolve=>{begin=resolve});
  const pending=new Promise(resolve=>{finish=resolve});
  f.repository.release=async id=>{count++;begin();await pending;await release(id);};
  const first=lease.release();
  await started;
  await assert.rejects(lease.release(),/bereits geprüft oder freigegeben/);
  await assert.rejects(lease.assertExclusive(),/verloren/);
  assert.throws(()=>lease.requireRecovery(),/stimmt nicht überein/);
  assert.equal(count,1);
  assert.equal(f.service.status().recoveryRequired,false);
  assert.equal(f.closed(),true);
  finish();await first;
  f.repository.release=release;
  const next=await f.service.acquire(request);
  await next.assertExclusive();await next.release();
});

test('a pending assertion blocks release until the durable marker read is finished',async()=>{
  const f=fixture(),lease=await f.service.acquire({id:'run',purpose:'test',actor:'admin'});
  const read=f.repository.read;
  let begin,finish;
  const started=new Promise(resolve=>{begin=resolve});
  const pending=new Promise(resolve=>{finish=resolve});
  f.repository.read=async()=>{begin();await pending;return read();};
  const check=lease.assertExclusive();
  await started;
  await assert.rejects(lease.release(),/bereits geprüft oder freigegeben/);
  assert.equal(f.closed(),true);
  finish();await check;
  f.repository.read=read;
  await lease.release();
  assert.equal(f.closed(),false);
});

test('late assertion after recovery cannot mark a resumed lease as recovery-required',async()=>{
  const f=fixture(),request={id:'same',purpose:'test',actor:'admin'};
  const old=await f.service.acquire(request);
  const read=f.repository.read;
  let begin,finish;
  const started=new Promise(resolve=>{begin=resolve});
  const pending=new Promise(resolve=>{finish=resolve});
  f.repository.read=async()=>{begin();await pending;return read();};
  const check=old.assertExclusive();
  await started;
  old.requireRecovery();
  f.repository.read=read;
  await f.service.recover({actor:'admin'});
  const next=await f.service.acquire(request);
  finish();
  await assert.rejects(check,/verloren/);
  assert.equal(f.service.status().recoveryRequired,false);
  assert.equal(f.closed(),true);
  await next.assertExclusive();await next.release();
});
