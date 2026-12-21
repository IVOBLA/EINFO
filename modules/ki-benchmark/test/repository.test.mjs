import test from 'node:test';
import assert from 'node:assert/strict';
import {createBenchmarkRepository} from '../repository.mjs';
import {createExclusiveMaintenance} from '../../../server/utils/exclusiveMaintenance.mjs';
import {createRestoreGate} from '../../../server/utils/restoreGate.mjs';
const leaseFor=id=>({operationId:id,withTransactionFence:(transaction,work)=>transaction(client=>work(client,()=>{}))});
test('checkpoint uses one transaction and compares previous index before storing result',async()=>{
  const statements=[];let transactions=0;
  const repo=createBenchmarkRepository({coreTransaction:async fn=>{transactions++;return fn({query:async(sql,params)=>{statements.push({sql,params});return {rowCount:1}}})}});
  await repo.checkpoint('id',3,{score:1},leaseFor('id'));
  assert.equal(transactions,1);
  assert.match(statements[0].sql,/next_index=\$2/);
  assert.deepEqual(statements[1].params,['id',3,'{"score":1}']);
});
test('stale checkpoint never inserts a result',async()=>{
  let statements=0;
  const repo=createBenchmarkRepository({coreTransaction:fn=>fn({query:async()=>{statements++;return {rowCount:0}}})});
  await assert.rejects(repo.checkpoint('id',0,{},leaseFor('id')),/Checkpoint/);
  assert.equal(statements,1);
});

test('start exposes confirmed no-op only after successful transaction',async()=>{
  const repo=createBenchmarkRepository({coreTransaction:fn=>fn({query:async()=>({rowCount:0})})});
  await assert.rejects(repo.start('id',leaseFor('id')),{code:'BENCHMARK_START_REJECTED',status:409});
});
test('start transaction failure is not misclassified as a confirmed rejection',async()=>{
  const repo=createBenchmarkRepository({coreTransaction:async fn=>{await fn({query:async()=>({rowCount:0})});throw Error('commit lost');}});
  await assert.rejects(repo.start('id',leaseFor('id')),error=>error.message==='commit lost'&&!error.code);
});

test("single sequence checkpoint is scoped by run ID and index",async()=>{
  let query;
  const repo=createBenchmarkRepository({coreTransaction:fn=>fn({query:async(sql,params)=>{query={sql,params};return {rows:[{result:{sequenceCheckpoint:{step:4}}}]};}})});
  assert.deepEqual(await repo.checkpointAt("id",4),{sequenceCheckpoint:{step:4}});
  assert.deepEqual(query.params,["id",4]);
  assert.match(query.sql,/WHERE run_id=\$1::uuid AND case_index=\$2/);
});

test("custom edits atomically retain immutable prior definition and reject stale/disabled version",async()=>{
  const calls=[];let rowCount=1,transactions=0;
  const repo=createBenchmarkRepository({configTransaction:async fn=>{transactions++;return fn({query:async(sql,params)=>{if(sql.includes("pg_advisory_xact_lock_shared"))return {};
    if(sql.includes("has_column_privilege"))return {rows:[{settings:{}}]};
    calls.push({sql,params});return {rowCount,rows:[]}}})}});
  await repo.replaceCustomCase({id:"old",expectedVersion:"v1",nextId:"new",definition:{version:"v2"}});
  assert.equal(transactions,1);assert.match(calls[0].sql,/SET enabled=false/);assert.match(calls[1].sql,/INSERT INTO/);
  rowCount=0;await assert.rejects(repo.replaceCustomCase({id:"old",expectedVersion:"v1",nextId:"new",definition:{version:"v2"}}),/geändert/);
  assert.equal(calls.length,3);
  await repo.listCustomCases();assert.match(calls[3].sql,/definition-'image'/);
});

test('all execution mutations require the matching run lease before starting SQL',async()=>{
  let statements=0;
  const repo=createBenchmarkRepository({coreTransaction:fn=>fn({query:async()=>{statements++;return {rowCount:1}}})});
  const mutations=[
    lease=>repo.start('id',lease),
    lease=>repo.checkpoint('id',0,{},lease),
    lease=>repo.finish('id','paused',lease),
    lease=>repo.markRecovery('id','reason',lease)
  ];
  for(const mutate of mutations){
    await assert.rejects(async()=>mutate(undefined),/Wartungsverriegelung/);
    await assert.rejects(async()=>mutate(leaseFor('other')),/Wartungsverriegelung/);
  }
  assert.equal(statements,0);
});
test('a replaced durable generation cannot write any run-state transition',async()=>{
  const mutations=[
    (repo,lease)=>repo.start('id',lease),
    (repo,lease)=>repo.checkpoint('id',0,{},lease),
    (repo,lease)=>repo.finish('id','paused',lease),
    (repo,lease)=>repo.markRecovery('id','reason',lease)
  ];
  for(const mutate of mutations){
    let marker=null,statements=0,locks=0;
    const client={query:async()=>{statements++;return {rowCount:1}}};
    const markerRepo={
      read:async()=>marker,
      acquire:async request=>marker=request,
      lockMarker:async(actual,id,leaseId)=>{
        assert.equal(actual,client);locks++;
        return marker?.id===id&&marker?.leaseId===leaseId;
      },
      release:async(id,leaseId)=>{
        assert.equal(id,marker.id);assert.equal(leaseId,marker.leaseId);marker=null;
      }
    };
    const newGuard=()=>createExclusiveMaintenance({gate:createRestoreGate(),repository:markerRepo,
      checkPreconditions:async()=>{},verifyRecovery:async()=>{}});
    const oldGuard=newGuard();
    const oldLease=await oldGuard.acquire({id:'id',purpose:'ki-benchmark',actor:'admin'});
    await oldLease.assertExclusive();
    // Simulate an independently verified release and reacquisition by another
    // process after the original point-in-time lease check.
    marker=null;
    const resumedGuard=newGuard();
    const resumedLease=await resumedGuard.acquire({id:'id',purpose:'ki-benchmark',actor:'admin'});
    const repo=createBenchmarkRepository({coreTransaction:async fn=>fn(client)});
    await assert.rejects(async()=>mutate(repo,oldLease),/Betriebsverriegelung verloren/);
    assert.equal(statements,0);
    assert.equal(locks,1);
    assert.equal(oldGuard.status().recoveryRequired,true);
    await mutate(repo,resumedLease);
    assert.ok(statements>0);
    assert.equal(locks,2);
    await resumedLease.release();
  }
});

test("deactivation masks execution without modifying the separate runtime grant",async()=>{
  const db={query:async sql=>{
    assert.match(sql,/SELECT enabled,settings/);
    return {rows:[{enabled:true,settings:{moduleDisabled:true}}]};
  }};
  const repo=createBenchmarkRepository({configTransaction:fn=>fn(db)});
  assert.equal((await repo.settings()).enabled,false);
});
