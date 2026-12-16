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
  const verified=simulation.map(row=>({...row,evaluation:{...row.evaluation,applicationVerified:true,rollbackVerified:true}}));
  assert.equal(compare(verified,verified).eligibleForManualReview,true);
  for(const rollbackVerified of [undefined,false,null]){
    const unverified=verified.map(row=>({...row,evaluation:{...row.evaluation,rollbackVerified}}));
    assert.equal(compare(verified,unverified).eligibleForManualReview,false);
  }
  assert.equal(compare(verified,verified.map(row=>({...row,evaluation:{...row.evaluation,invalidApplied:1}}))).eligibleForManualReview,false);
});
test("absent time remains unknown and duplicate reference matrix is rejected",()=>{
  assert.equal(compare(rows(),rows({durationMs:null})).latencyDeltaMs,null);
  assert.throws(()=>compareProfiles({expectedCases:[expectedCases[0],expectedCases[0]],baseline:rows(),candidate:rows()}));
});

test("distinct custom revisions match by case and repetition, not by group",()=>{
  const matrix=[{caseId:"a",repetition:0,catalogVersion:"custom-a"},
    {caseId:"b",repetition:0,catalogVersion:"custom-b"},
    {caseId:"a",repetition:1,catalogVersion:"custom-a"}];
  const baseline=matrix.map(item=>({...base,...item}));
  const candidate=baseline.map(row=>({...row,profileId:"candidate",durationMs:10})).reverse();
  const result=compareProfiles({expectedCases:matrix,baseline,candidate});
  assert.equal(result.comparable,true);
  assert.equal(result.baseline.catalogVersion,null);
  assert.equal(result.eligibleForManualReview,true);
  assert.equal(result.latencyDeltaMs,-10);
  // Older callers without revisions in the expected matrix remain supported.
  const keys=matrix.map(({caseId,repetition})=>({caseId,repetition}));
  assert.equal(compareProfiles({expectedCases:keys,baseline,candidate}).comparable,true);
  const revised=candidate.map(row=>row.caseId==="b"?{...row,catalogVersion:"custom-b-new"}:row);
  for(const expectedCases of [matrix,keys]){
    const mismatch=compareProfiles({expectedCases,baseline,candidate:revised});
    assert.equal(mismatch.comparable,false);
    assert.deepEqual(mismatch.revisionMismatches,['["b",0]']);
    assert.equal(mismatch.eligibleForManualReview,false);
    assert.equal(mismatch.latencyDeltaMs,null);
  }
  // Both profiles may agree yet still violate the declared matrix.
  assert.equal(compareProfiles({expectedCases:matrix,baseline:revised,candidate:revised}).comparable,false);
  const inconsistent=candidate.map(row=>row.caseId==="a"&&row.repetition===1?{...row,catalogVersion:"another"}:row);
  assert.equal(compareProfiles({expectedCases:keys,baseline:inconsistent,candidate:inconsistent}).comparable,false);
  const unknown=candidate.map(row=>({...row,catalogVersion:undefined}));
  assert.equal(compareProfiles({expectedCases:keys,baseline:unknown,candidate:unknown}).comparable,false);
});
