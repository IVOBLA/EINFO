import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createExclusiveMaintenance} from '../utils/exclusiveMaintenance.mjs';
function fixture({marker=null,precondition=async()=>{},verify=async()=>{}}={}){
  let closed=false;
  if(marker)marker={...marker,leaseId:marker.leaseId??randomUUID()};
  const gate={enter:async()=>{if(closed)throw Error('locked');closed=true;},leave:()=>{closed=false;}};
  const repository={read:async()=>marker,acquire:async m=>{if(marker)throw Error('exists');marker=m;return m},release:async(id,leaseId)=>{if(marker?.id!==id||marker.leaseId!==leaseId)throw Error('wrong marker');marker=null;}};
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
  const leaseId=randomUUID();
  await repository.acquire({id:'run',purpose:'test',actor:'admin',leaseId});
  await repository.release('run',leaseId);
  await assert.rejects(repository.release('run'),/kennung/);
  await assert.rejects(repository.acquire({id:'run',purpose:'test',actor:'admin'}),/kennung/);
  assert.match(calls[0].sql,/ON CONFLICT\(singleton\) DO NOTHING/);
  assert.deepEqual(calls[0].params,['run','test','admin',leaseId]);
  assert.match(calls[0].sql,/lease_id::text AS "leaseId"/);
  assert.match(calls[1].sql,/operation_id=\$1::uuid AND lease_id=\$2::uuid/);
  assert.deepEqual(calls[1].params,['run',leaseId]);
  assert.equal(calls.length,2);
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
  f.repository.release=async(id,leaseId)=>{count++;begin();await pending;await release(id,leaseId);};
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

// Separate local gates model two workers sharing the same durable singleton.
// Replacing a marker here simulates independently verified recovery; it is
// deliberately not a production marker-removal API.
function twoWorkers(){
  let marker=null;
  const repository={
    read:async()=>marker?{...marker}:null,
    acquire:async request=>{
      if(marker)throw Error('exists');
      marker={...request};
      return {...marker};
    },
    release:async(id,leaseId)=>{
      if(marker?.id!==id||marker.leaseId!==leaseId)throw Error('wrong marker');
      marker=null;
    }
  };
  const worker=()=>{
    let closed=false;
    const gate={enter:async()=>{if(closed)throw Error('locked');closed=true;},leave:()=>{closed=false;}};
    return {closed:()=>closed,service:createExclusiveMaintenance({gate,repository,checkPreconditions:async()=>{},verifyRecovery:async()=>{}})};
  };
  return {repository,first:worker(),second:worker(),replace:async()=>{
    const old=await repository.read();
    await repository.release(old.id,old.leaseId);
  }};
}

test('a different worker resuming the same run invalidates the old durable lease',async()=>{
  const f=twoWorkers(),request={id:'same',purpose:'test',actor:'admin'};
  const old=await f.first.service.acquire(request);
  await f.replace();
  const next=await f.second.service.acquire(request);
  await assert.rejects(old.assertExclusive(),/verloren/);
  assert.equal(f.first.closed(),true);
  assert.equal(f.first.service.status().recoveryRequired,true);
  await next.assertExclusive();await next.release();
});

test('a stale worker cannot release the new durable marker with the same run ID',async()=>{
  const f=twoWorkers(),request={id:'same',purpose:'test',actor:'admin'};
  const old=await f.first.service.acquire(request);
  await f.replace();
  const next=await f.second.service.acquire(request),marker=await f.repository.read();
  await assert.rejects(old.release());
  assert.deepEqual(await f.repository.read(),marker);
  assert.equal(f.first.closed(),true);
  assert.equal(f.second.closed(),true);
  await next.assertExclusive();await next.release();
});

test('stale recovery cannot clear another worker marker for the same run ID',async()=>{
  const f=twoWorkers(),request={id:'same',purpose:'test',actor:'admin'};
  const old=await f.first.service.acquire(request);
  old.requireRecovery();
  await f.replace();
  const next=await f.second.service.acquire(request),marker=await f.repository.read();
  await assert.rejects(f.first.service.recover({actor:'admin'}),/Andere Wartungsverriegelung/);
  assert.deepEqual(await f.repository.read(),marker);
  assert.equal(f.first.closed(),true);
  await next.assertExclusive();await next.release();
});

test('failed acquisition does not adopt a different worker generation for recovery',async()=>{
  const f=twoWorkers(),request={id:'same',purpose:'test',actor:'admin'};
  const first=await f.first.service.acquire(request);
  const marker=await f.repository.read();
  await assert.rejects(f.second.service.acquire(request),/exists/);
  assert.equal(f.second.closed(),true);
  await assert.rejects(f.second.service.recover({actor:'admin'}),/Andere Wartungsverriegelung/);
  assert.deepEqual(await f.repository.read(),marker);
  await first.assertExclusive();await first.release();
  // Verified recovery can now clear the failed acquisition's own local gate.
  await f.second.service.recover({actor:'admin'});
  assert.equal(f.second.closed(),false);
});

test('marker replacement between recovery read and conditional delete is fail-closed',async()=>{
  const f=twoWorkers(),request={id:'same',purpose:'test',actor:'admin'};
  const first=await f.first.service.acquire(request);
  first.requireRecovery();
  const release=f.repository.release;
  let entered,continueRelease;
  const waiting=new Promise(resolve=>{entered=resolve;});
  const pending=new Promise(resolve=>{continueRelease=resolve;});
  f.repository.release=async(id,leaseId)=>{entered();await pending;await release(id,leaseId);};
  const recovery=f.first.service.recover({actor:'admin'});
  await waiting;
  f.repository.release=release;
  await f.replace();
  const next=await f.second.service.acquire(request),marker=await f.repository.read();
  continueRelease();
  await assert.rejects(recovery,/wrong marker/);
  assert.deepEqual(await f.repository.read(),marker);
  assert.equal(f.first.closed(),true);
  await next.assertExclusive();await next.release();
});

test('transaction fence pins the exact marker on the transaction client before work',async()=>{
  const f=fixture(),lease=await f.service.acquire({id:'run',purpose:'test',actor:'admin'});
  const marker=await f.repository.read(),client={},events=[];
  f.repository.lockMarker=async(c,id,leaseId)=>{
    assert.equal(c,client);assert.equal(id,marker.id);assert.equal(leaseId,marker.leaseId);
    events.push('row-locked');return true;
  };
  let savedCheck;
  const result=await lease.withTransactionFence(async work=>{
    events.push('begin');
    const value=await work(client);
    events.push('rollback');
    return value;
  },async(c,assertHeld)=>{
    assert.equal(c,client);await assertHeld();savedCheck=assertHeld;events.push('work');return 'proof';
  });
  assert.equal(result,'proof');
  assert.deepEqual(events,['begin','row-locked','work','rollback']);
  await assert.rejects(async()=>savedCheck(),/verloren/);
  await lease.release();
});

test('missing or replaced marker never enters transaction work and requires recovery',async()=>{
  const f=fixture(),lease=await f.service.acquire({id:'run',purpose:'test',actor:'admin'});
  f.repository.lockMarker=async()=>false;
  await assert.rejects(lease.withTransactionFence(fn=>fn({}),()=>assert.fail('work without marker')),/verloren/);
  assert.equal(f.service.status().recoveryRequired,true);
  assert.equal(f.closed(),true);
  await assert.rejects(lease.release(),/Wiederherstellung/);
});

test('release and local recovery stay blocked until the entire rollback transaction settles',async()=>{
  const f=fixture(),lease=await f.service.acquire({id:'run',purpose:'test',actor:'admin'});
  f.repository.lockMarker=async()=>true;
  let entered,finish;
  const began=new Promise(resolve=>{entered=resolve;});
  const pending=new Promise(resolve=>{finish=resolve;});
  const probe=lease.withTransactionFence(async work=>{
    const value=await work({});
    entered();
    await pending; // rollback may still be pending after the application callback returned
    return value;
  },async()=>42);
  await began;
  await assert.rejects(lease.release(),/bereits geprüft oder freigegeben/);
  lease.requireRecovery();
  await assert.rejects(f.service.recover({actor:'admin'}),/Transaktionsprüfung/);
  assert.equal(f.closed(),true);
  finish();
  await assert.rejects(probe,/verloren/);
  await f.service.recover({actor:'admin'});
  assert.equal(f.closed(),false);
});

test('a known transactional domain rejection does not poison the marker; unconfirmed rollback does',async()=>{
  const f=fixture(),lease=await f.service.acquire({id:'run',purpose:'test',actor:'admin'});
  f.repository.lockMarker=async()=>true;
  await assert.rejects(lease.withTransactionFence(fn=>fn({}),()=>{throw Object.assign(Error('stale operation'),{status:409});}),/stale operation/);
  assert.equal(f.service.status().recoveryRequired,false);
  await assert.rejects(lease.withTransactionFence(async fn=>{
    await fn({});
    throw Object.assign(Error('rollback unknown'),{code:'EINFO_ROLLBACK_UNCONFIRMED'});
  },async()=>{}),{code:'EINFO_ROLLBACK_UNCONFIRMED'});
  assert.equal(f.service.status().recoveryRequired,true);
  assert.equal(f.closed(),true);
});

test('transaction marker lock query requires the expected generation and a positive boolean proof',async()=>{
  const calls=[],leaseId=randomUUID(),id=randomUUID();
  const client={query:async(sql,params)=>{calls.push({sql,params});return {rows:[{locked:true}]};}};
  const repository=createExclusiveMaintenanceRepository({transaction:()=>assert.fail('must reuse transaction client')});
  assert.equal(await repository.lockMarker(client,id,leaseId),true);
  assert.match(calls[0].sql,/public\.lock_exclusive_maintenance\(\$1::uuid,\$2::uuid\)/);
  assert.deepEqual(calls[0].params,[id,leaseId]);
  for(const rows of [[],[{locked:false}],[{locked:'true'}],[{locked:true},{locked:true}]]){
    assert.equal(await repository.lockMarker({query:async()=>({rows})},id,leaseId),false);
  }
  await assert.rejects(repository.lockMarker(client,id,undefined),/kennung/);
});

test('overlapping transaction fences and lost lock queries fail closed',async()=>{
  const f=fixture(),lease=await f.service.acquire({id:'run',purpose:'test',actor:'admin'});
  let entered,finish;
  const started=new Promise(resolve=>{entered=resolve;});
  const pending=new Promise(resolve=>{finish=resolve;});
  f.repository.lockMarker=async()=>{entered();await pending;return true;};
  const first=lease.withTransactionFence(fn=>fn({}),async()=>1);
  await started;
  await assert.rejects(lease.withTransactionFence(fn=>fn({}),()=>assert.fail('second work')),/läuft bereits/);
  finish();assert.equal(await first,1);
  f.repository.lockMarker=async()=>{throw Error('SQL connection lost');};
  await assert.rejects(lease.withTransactionFence(fn=>fn({}),()=>assert.fail('work without SQL proof')),/SQL connection lost/);
  assert.equal(f.service.status().recoveryRequired,true);
  assert.equal(f.closed(),true);
});

test('only rollback probes use the restricted permission on the same client and generation',async()=>{
  const f=fixture(),lease=await f.service.acquire({id:'run',purpose:'test',actor:'admin'});
  const marker=await f.repository.read(),client={},calls=[];
  f.repository.lockMarker=async()=>{calls.push('marker');return true;};
  await assert.rejects(lease.withTransactionFence(fn=>fn(client),()=>assert.fail('unprotected write'),{rollbackOnly:true}),/nicht konfiguriert/);
  f.repository.lockProbe=async(c,id,leaseId)=>{
    assert.equal(c,client);
    assert.equal(id,marker.id);
    assert.equal(leaseId,marker.leaseId);
    calls.push('probe');
    return true;
  };
  await lease.withTransactionFence(fn=>fn(client),()=>calls.push('checkpoint'));
  await lease.withTransactionFence(fn=>fn(client),()=>calls.push('write'),{rollbackOnly:true});
  assert.deepEqual(calls,['marker','checkpoint','probe','write']);
  await lease.release();
});

test('refused probe permission never falls back to a normal marker lock',async()=>{
  const f=fixture(),lease=await f.service.acquire({id:'run',purpose:'test',actor:'admin'});
  f.repository.lockMarker=async()=>assert.fail('unexpected fallback');
  f.repository.lockProbe=async()=>false;
  await assert.rejects(lease.withTransactionFence(fn=>fn({}),()=>assert.fail('unprotected write'),{rollbackOnly:true}),/verloren/);
  assert.equal(f.service.status().recoveryRequired,true);
  await assert.rejects(lease.release(),/Wiederherstellung/);
});

test('a coordinated admission rechecks authoritative state after closing all writer gates',async()=>{
  let checks=0;
  const f=fixture({precondition:async()=>{if(++checks===2)throw Error('Stab inzwischen aktiv');}});
  f.repository.checkPeers=async id=>assert.equal(id,null);
  await assert.rejects(f.service.acquire({id:'run',purpose:'test',actor:'admin'}),/inzwischen aktiv/);
  assert.equal(checks,2);
  assert.equal(await f.repository.read(),null);
  assert.equal(f.closed(),false);
});

test('loss of a peer barrier prevents release and refuses startup even without a Core marker',async()=>{
  const f=fixture();
  let granted=true;
  f.repository.checkPeers=async leaseId=>{
    if(!granted)throw Error('Geo unbekannt');
    assert.equal(leaseId,(await f.repository.read()).leaseId);
  };
  const lease=await f.service.acquire({id:'run',purpose:'test',actor:'admin'});
  await lease.assertExclusive();
  granted=false;
  await assert.rejects(lease.assertExclusive(),/Geo unbekannt/);
  await assert.rejects(lease.release(),/Wiederherstellung/);
  assert.equal(f.closed(),true);
  await assert.rejects(assertNoPersistedMaintenance({read:async()=>null,checkPeers:f.repository.checkPeers}),/Geo unbekannt/);
});

test('coordinated repository never silently accepts a single companion database',()=>{
  for(const key of ['configTransaction','geoTransaction'])
    assert.throws(()=>createExclusiveMaintenanceRepository({transaction:()=>{},[key]:()=>{}}),/gemeinsam/);
});

test('restart refuses an orphaned peer without taking ownership or silently declaring recovery complete',async()=>{
  const f=fixture();
  let idle=false;
  f.repository.checkPeers=async id=>{assert.equal(id,null);if(!idle)throw Error('Geo gesperrt');};
  await assert.rejects(f.service.restore(),/Geo gesperrt/);
  assert.equal(f.service.status(),null);
  await assert.rejects(f.service.recover({actor:'admin'}),/Keine Wiederherstellung/);
  idle=true;
  assert.equal(await f.service.restore(),false);
});
