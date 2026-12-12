import test from "node:test";
import assert from "node:assert/strict";
import {compareProfiles} from "../compare.mjs";
const expectedCases=[{caseId:"a",repetition:0},{caseId:"b",repetition:0}];
const base={task:"chat",modelDigest:"digest",serverId:"nuc",profileId:"baseline",catalogVersion:"v1",promptVersion:"p1",ollamaVersion:"0.15",durationMs:20,evaluation:{completed:true,qualityPassed:true}};
const rows=(patch={})=>expectedCases.map(item=>({...base,...item,...patch}));
const compare=(baseline,candidate)=>compareProfiles({expectedCases,baseline,candidate});
test("matched profiles require complete checkpoints and expose latency without auto-adoption",()=>{
  const result=compare(rows(),rows({profileId:"candidate",durationMs:10}));
  assert.equal(result.comparable,true);assert.equal(result.latencyDeltaMs,-10);
  assert.equal(result.eligibleForManualReview,true);assert.equal(result.automaticAdoption,false);
});
test("missing, duplicate, unexpected, or inconsistent checkpoints cannot qualify",()=>{
  const good=rows();
  for(const other of [[good[0]],[...good,good[0]],[good[0],{...good[1],caseId:"c"}],[good[0],{...good[1],ollamaVersion:"changed"}]]){
    const result=compare(good,other);
    assert.equal(result.comparable,false);assert.equal(result.eligibleForManualReview,false);assert.equal(result.latencyDeltaMs,null);
  }
  assert.equal(compare(good,rows({promptVersion:"other"})).comparable,false);
  assert.equal(compare(good,rows({ollamaVersion:undefined})).comparable,false);
});
test("unreviewed quality and missing application verification cannot qualify",()=>{
  assert.equal(compare(rows(),rows({evaluation:{completed:true,qualityPassed:null}})).eligibleForManualReview,false);
  const simulation=rows({task:"operations",evaluation:{completed:true,qualityPassed:true,firstSchemaValid:true,finalSchemaValid:true,rolesValid:true,factsValid:true,contextValid:true,invalidApplied:0,applicationVerified:false}});
  assert.equal(compare(simulation,simulation).eligibleForManualReview,false);
  const verified=simulation.map(row=>({...row,evaluation:{...row.evaluation,applicationVerified:true}}));
  assert.equal(compare(verified,verified).eligibleForManualReview,true);
  assert.equal(compare(verified,verified.map(row=>({...row,evaluation:{...row.evaluation,invalidApplied:1}}))).eligibleForManualReview,false);
});
test("absent time remains unknown and duplicate reference matrix is rejected",()=>{
  assert.equal(compare(rows(),rows({durationMs:null})).latencyDeltaMs,null);
  assert.throws(()=>compareProfiles({expectedCases:[expectedCases[0],expectedCases[0]],baseline:rows(),candidate:rows()}));
});
