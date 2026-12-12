import test from 'node:test';
import assert from 'node:assert/strict';
import {createBenchmarkRepository} from '../repository.mjs';
test('checkpoint uses one transaction and compares previous index before storing result',async()=>{
  const statements=[];let transactions=0;
  const repo=createBenchmarkRepository({coreTransaction:async fn=>{transactions++;return fn({query:async(sql,params)=>{statements.push({sql,params});return {rowCount:1}}})}});
  await repo.checkpoint('id',3,{score:1});
  assert.equal(transactions,1);
  assert.match(statements[0].sql,/next_index=\$2/);
  assert.deepEqual(statements[1].params,['id',3,'{"score":1}']);
});
test('stale checkpoint never inserts a result',async()=>{
  let statements=0;
  const repo=createBenchmarkRepository({coreTransaction:fn=>fn({query:async()=>{statements++;return {rowCount:0}}})});
  await assert.rejects(repo.checkpoint('id',0,{}),/Checkpoint/);
  assert.equal(statements,1);
});

test('start exposes confirmed no-op only after successful transaction',async()=>{
  const repo=createBenchmarkRepository({coreTransaction:fn=>fn({query:async()=>({rowCount:0})})});
  await assert.rejects(repo.start('id'),{code:'BENCHMARK_START_REJECTED',status:409});
});
test('start transaction failure is not misclassified as a confirmed rejection',async()=>{
  const repo=createBenchmarkRepository({coreTransaction:async fn=>{await fn({query:async()=>({rowCount:0})});throw Error('commit lost');}});
  await assert.rejects(repo.start('id'),error=>error.message==='commit lost'&&!error.code);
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
  const repo=createBenchmarkRepository({configTransaction:async fn=>{transactions++;return fn({query:async(sql,params)=>{calls.push({sql,params});return {rowCount,rows:[]}}})}});
  await repo.replaceCustomCase({id:"old",expectedVersion:"v1",nextId:"new",definition:{version:"v2"}});
  assert.equal(transactions,1);assert.match(calls[0].sql,/SET enabled=false/);assert.match(calls[1].sql,/INSERT INTO/);
  rowCount=0;await assert.rejects(repo.replaceCustomCase({id:"old",expectedVersion:"v1",nextId:"new",definition:{version:"v2"}}),/geändert/);
  assert.equal(calls.length,3);
  await repo.listCustomCases();assert.match(calls[3].sql,/definition-'image'/);
});
