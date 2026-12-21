import test from "node:test";
import assert from "node:assert/strict";
import {exerciseEvidence} from "../targetEvidence.mjs";
import {loadExerciseCases} from "../longExercise.mjs";
import {exportJson} from "../export.mjs";
const input=()=>JSON.parse(exportJson(loadExerciseCases().map((c,i)=>({
  caseId:c.id,catalogVersion:c.version,simulationPhase:"operations",task:"operations",raw:"PRIVATE",
  serverId:"local",modelName:"fixture",modelDigest:"a".repeat(64),profileId:"b".repeat(64),promptVersion:"c".repeat(64),baseVersion:"leer-2026-12-21.1",baseDigest:"d".repeat(64),
  ollamaVersion:"fixture",repetition:0,durationMs:i,ttftMs:i?null:0,
  evaluation:{completed:true,firstSchemaValid:true,finalSchemaValid:true,rolesValid:true,
    invalidApplied:0,applicationVerified:true,rollbackVerified:true}})),
  {catalogVersion:"catalog",runId:"aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb",total:100,nextIndex:100,status:"completed"}));
test("offline report keeps unknown metrics separate and never approves models",()=>{
  const data=input(),report=exerciseEvidence(data);
  assert.equal(report.technicalChecksPassed,true);
  assert.equal(report.modelApproval,false);assert.equal(report.originVerified,false);
  assert.deepEqual(report.groups[0].metrics.ttftMs,{count:1,p50:0,p95:0});
  assert.equal(report.groups[0].metrics.durationMs.p95,94);
  assert.equal(report.groups[0].metrics.hostGpuPercentMax.p50,null);
  assert.doesNotMatch(JSON.stringify(report),/PRIVATE/);
});
test("no incomplete, repeated, mixed or reordered sequences",()=>{
  for(const mutate of [x=>x.status="aborted",x=>delete x.status,x=>x.nextIndex--,x=>x.results.pop(),
    x=>x.results.reverse(),x=>x.results[20].modelDigest="c".repeat(64),x=>x.results[30].baseDigest="e".repeat(64),x=>{for(const r of x.results)delete r.baseDigest;},x=>x.results[5].repetition=1,
    x=>{x.results.push(...x.results);x.total=x.nextIndex=200;}]){
    const data=input();mutate(data);assert.throws(()=>exerciseEvidence(data));
  }
});
test("first answer, proof and timing failures remain visible even after repair",()=>{
  const data=input();
  Object.assign(data.results[1],{firstSchemaValid:false,invalidApplied:1,rollbackVerified:null,durationMs:null});
  const report=exerciseEvidence(data);
  assert.equal(report.technicalChecksPassed,false);
  assert.deepEqual(report.groups[0].failed,[{caseId:"hochwasser-002",missing:["firstSchemaValid","rollbackVerified","invalidApplied","durationMs"]}]);
});
