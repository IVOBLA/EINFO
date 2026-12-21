import test from 'node:test';
import assert from 'node:assert/strict';
import {changeBenchmarkInstallation} from '../lifecycle.mjs';
test('installation/removal blocks persisted exclusive maintenance before DDL',async()=>{
  let statements=0;
  const core={query:async()=>{statements++;return {rows:[{operation_id:'run'}]}}};
  await assert.rejects(changeBenchmarkInstallation({core,config:{},action:'remove',verifyStopped:async()=>true}),/Wartung/);
  assert.equal(statements,1);
});
test('unverified service stop never touches databases',async()=>{
  let statements=0;
  const core={query:async()=>{statements++;return {rows:[]}}};
  await assert.rejects(changeBenchmarkInstallation({core,config:{},action:'install',verifyStopped:async()=>{throw Error('active')}}),/active/);
  assert.equal(statements,0);
});


test('false, undefined and non-boolean stop confirmation fail closed',async()=>{
  let statements=0;
  const core={query:async()=>{statements++;return {rows:[]}}};
  for(const value of [false,undefined,null,{stopped:true}]){
    await assert.rejects(changeBenchmarkInstallation({core,config:{},action:'install',verifyStopped:async()=>value}),/nicht bestätigt/);
  }
  await assert.rejects(changeBenchmarkInstallation({core,config:{},action:'remove'}),/nicht bestätigt/);
  assert.equal(statements,0);
});
test('removal refuses running or recovery-marked benchmarks before DDL',async()=>{
  const statements=[];
  const core={query:async(sql,params)=>{
    statements.push(sql);
    if(sql.includes('exclusive_maintenance'))return {rows:[]};
    if(sql.includes('pg_class'))return {rows:params[0].filter(name=>name!=="ki_benchmark_reviews").map(relname=>({relname}))};
    if(sql.includes('SELECT version'))return {rows:[{version:1}]};
    if(sql.includes('SELECT EXISTS'))return {rows:[{active:true}]};
    throw Error('Unexpected SQL '+sql);
  }};
  const config={query:async(sql)=>{assert.match(sql,/pg_class/);return {rows:[]}}};
  await assert.rejects(changeBenchmarkInstallation({core,config,action:'remove',verifyStopped:async()=>true}),/Recovery aktiv/);
  assert.equal(statements.some(sql=>/BEGIN|DROP TABLE/.test(sql)),false);
});
test('a changed stop confirmation rejects before the first schema transaction',async()=>{
  let confirmations=0;
  const statements=[];
  const db={query:async(sql)=>{statements.push(sql);return {rows:[]};}};
  await assert.rejects(changeBenchmarkInstallation({core:db,config:db,action:'install',verifyStopped:async()=>++confirmations===1}),/während Moduländerung/);
  assert.equal(confirmations,2);
  assert.equal(statements.some(sql=>/BEGIN|CREATE TABLE|GRANT/.test(sql)),false);
});
