import test from 'node:test';
import assert from 'node:assert/strict';
import {changeBenchmarkInstallation} from '../lifecycle.mjs';
test('installation/removal blocks persisted exclusive maintenance before DDL',async()=>{
  let statements=0;
  const core={query:async()=>{statements++;return {rows:[{operation_id:'run'}]}}};
  await assert.rejects(changeBenchmarkInstallation({core,config:{},action:'remove',verifyStopped:async()=>{}}),/Wartung/);
  assert.equal(statements,1);
});
test('unverified service stop never touches databases',async()=>{
  let statements=0;
  const core={query:async()=>{statements++;return {rows:[]}}};
  await assert.rejects(changeBenchmarkInstallation({core,config:{},action:'install',verifyStopped:async()=>{throw Error('active')}}),/active/);
  assert.equal(statements,0);
});
