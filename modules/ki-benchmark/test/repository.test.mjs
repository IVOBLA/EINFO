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
