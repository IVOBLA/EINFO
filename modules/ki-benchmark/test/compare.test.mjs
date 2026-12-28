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
  const simulation=rows({task:"operations",baseVersion:"leer-2026-12-21.1",baseDigest:"f".repeat(64),evaluation:{completed:true,qualityPassed:true,firstSchemaValid:true,finalSchemaValid:true,rolesValid:true,factsValid:true,contextValid:true,invalidApplied:0,applicationVerified:false}});
  assert.equal(compare(simulation,simulation).eligibleForManualReview,false);
  const verified=simulation.map(row=>({...row,evaluation:{...row.evaluation,applicationVerified:true,rollbackVerified:true}}));
  assert.equal(compare(verified,verified).eligibleForManualReview,true);
  assert.equal(compare(verified,verified.map(row=>({...row,evaluation:{...row.evaluation,applicationRejected:true}}))).eligibleForManualReview,false);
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

test("mixed OCR prompt revisions compare per case, including repeated checkpoints",()=>{
  const matrix=[{caseId:"date",repetition:0,promptVersion:"date-v1"},
    {caseId:"information",repetition:0,promptVersion:"info-v1"},{caseId:"date",repetition:1,promptVersion:"date-v1"}];
  const baseline=matrix.map(item=>({...base,task:"scan",...item}));
  const candidate=baseline.map(row=>({...row,profileId:"optimized",durationMs:10})).reverse();
  const result=compareProfiles({expectedCases:matrix,baseline,candidate});
  assert.equal(result.comparable,true);assert.equal(result.baseline.promptVersion,null);
  assert.equal(result.eligibleForManualReview,true);assert.equal(result.latencyDeltaMs,-10);
  const keys=matrix.map(({caseId,repetition})=>({caseId,repetition}));
  const mismatch=candidate.map(row=>row.caseId==="information"?{...row,promptVersion:"info-v2"}:row);
  for(const expectedCases of [matrix,keys]){
    const rejected=compareProfiles({expectedCases,baseline,candidate:mismatch});
    assert.equal(rejected.comparable,false);assert.equal(rejected.eligibleForManualReview,false);
    assert.deepEqual(rejected.revisionMismatches,['["information",0]']);
    assert.equal(rejected.latencyDeltaMs,null);
  }
  assert.equal(compareProfiles({expectedCases:matrix,baseline:mismatch,candidate:mismatch}).comparable,false);
  const changedRepeat=candidate.map(row=>row.caseId==="date"&&row.repetition===1?{...row,promptVersion:"date-v2"}:row);
  assert.equal(compareProfiles({expectedCases:keys,baseline:changedRepeat,candidate:changedRepeat}).comparable,false);
  assert.equal(compareProfiles({expectedCases:keys,baseline,candidate:candidate.map(row=>({...row,promptVersion:null}))}).comparable,false);
});

test("exact retrieval requirement is shared by both profiles and independently supplied matrix",async()=>{
  const {retrievalMetrics}=await import("../metrics.mjs");
  const good=rows({task:"rag",evaluation:{completed:true,qualityPassed:true,retrievalExactRequired:true,retrieval:retrievalMetrics(["a"],["a"],1)}});
  const bad=good.map(row=>({...row,evaluation:{...row.evaluation,retrieval:retrievalMetrics(["a"],["a","outside"],1)}}));
  const unknown=rows({task:"rag"});
  const contradicted=good.map(row=>({...row,evaluation:{...row.evaluation,retrieval:{...row.evaluation.retrieval,unexpectedCount:1}}}));
  assert.equal(compare(good,good).eligibleForManualReview,true);
  for(const candidate of [bad,unknown,contradicted])assert.equal(compare(good,candidate).eligibleForManualReview,false);
  assert.equal(compareProfiles({expectedCases:expectedCases.map(item=>({...item,requireExactRetrieval:true})),baseline:unknown,candidate:unknown}).eligibleForManualReview,false);
});

test("normale Operationsfälle und frühere ScenarioPack-Läufe dürfen keine gemeinsame Freigabe erhalten",async()=>{
  const {compareRun}=await import("../runComparison.mjs");
  const ordinary=rows({task:"operations",simulationPhase:"operations"});
  const experimental=rows({task:"operations",simulationPhase:"experimental"});
  assert.equal(compare(ordinary,experimental).comparable,false);
  assert.equal(compare(ordinary,[ordinary[0],experimental[1]]).comparable,false);
  const plan=[ordinary[0],experimental[1]].map((r,index)=>({index,repetition:0,
    fixture:{id:r.caseId,version:r.catalogVersion,task:r.task,context:{phase:r.simulationPhase}},
    model:{name:"model",digest:r.modelDigest,serverId:r.serverId,baseline:true}}));
  const results=[ordinary[0],experimental[1]].map((r,case_index)=>({case_index,result:{...r,modelName:"model"}}));
  const run={plan,status:"completed",nextIndex:2};
  assert.deepEqual(compareRun(run,results).map(g=>[g.simulationPhase,g.recorded]),[["operations",1],["experimental",1]]);
  results[1].result.simulationPhase="operations";
  assert.throws(()=>compareRun(run,results),/konsistent/);
});
test("Simulationsergebnisse sind nur bei gleichem fiktivem Ausgangszustand vergleichbar",()=>{
  const proof={baseVersion:"leer-2026-12-21.1",baseDigest:"f".repeat(64)};
  assert.equal(compare(rows(proof),rows({...proof,profileId:"candidate"})).comparable,true);
  for(const patch of [{baseDigest:"e".repeat(64)},{baseVersion:"leer-alt"},{baseVersion:undefined,baseDigest:undefined}]){
    const result=compare(rows(proof),rows({...proof,...patch,profileId:"candidate"}));
    assert.equal(result.comparable,false);assert.equal(result.baseMismatches.length,2);
  }
  // Different cases may have different seeded bases (standard start/steps),
  // but the same case must keep its base across repetitions.
  const perCase=rows(proof);perCase[1]={...perCase[1],baseDigest:"e".repeat(64)};
  const same=compare(perCase,perCase.map(r=>({...r,profileId:"candidate"})));
  assert.equal(same.comparable,true);assert.deepEqual(same.baseMismatches,[]);
  const repeated=[{caseId:"a",repetition:0},{caseId:"a",repetition:1}];
  const rep=patch=>repeated.map((item,i)=>({...base,...proof,...item,...(i?patch:{})}));
  const drift=compareProfiles({expectedCases:repeated,baseline:rep(),candidate:rep({baseDigest:"e".repeat(64)})});
  assert.equal(drift.candidate.consistent,false);assert.equal(drift.comparable,false);
});
test("Simulationsvergleich ohne Ausgangszustandsnachweis ist gesperrt, Textvergleich bleibt möglich",()=>{
  const sim=patch=>rows({task:"operations",evaluation:{completed:true,qualityPassed:true,firstSchemaValid:true,finalSchemaValid:true,
    rolesValid:true,factsValid:true,contextValid:true,invalidApplied:0,applicationVerified:true,rollbackVerified:true},...patch});
  const proof={baseVersion:"leer-2026-12-21.1",baseDigest:"f".repeat(64)};
  assert.equal(compare(sim(proof),sim({...proof,profileId:"c"})).comparable,true);
  const historical=compare(sim(),sim({profileId:"c"}));
  assert.equal(historical.comparable,false);assert.equal(historical.eligibleForManualReview,false);
  assert.equal(compare(rows(),rows({profileId:"c"})).comparable,true);
});
test("Vollständiger Simulations-Standardlauf: höhere Punktzahl ersetzt keinen technischen Anwendungsnachweis",async()=>{
  const {compareRun}=await import("../runComparison.mjs");
  const proof={baseVersion:"leer-2026-12-21.1",baseDigest:"f".repeat(64)};
  const ok={completed:true,firstSchemaValid:true,finalSchemaValid:true,rolesValid:true,factsValid:true,contextValid:true,
    applicationVerified:true,rollbackVerified:true,invalidApplied:0,qualityPassed:true};
  const models=[{name:"base",digest:"1".repeat(64),serverId:"nuc",baseline:true,timeoutMs:1000},
    {name:"cand",digest:"2".repeat(64),serverId:"nuc",timeoutMs:1000}];
  const plan=[],results=[];
  for(const model of models)for(const caseId of ["a","b"]){
    const index=plan.length;
    plan.push({index,repetition:0,textMode:"full",fixture:{id:caseId,version:"v1",task:"operations",context:{phase:"operations"},mandatory:true},model});
    results.push({case_index:index,result:{...base,...proof,task:"operations",simulationPhase:"operations",caseId,repetition:0,
      modelName:model.name,modelDigest:model.digest,serverId:"nuc",profileId:"baseline",durationMs:100,
      evaluation:{...ok,score:model.baseline?2:3}}});
  }
  const run={plan,status:"completed",nextIndex:4};
  const candidate=()=>compareRun(run,results).find(g=>g.modelName==="cand");
  assert.equal(candidate().reviewEligible,true);
  results[3].result.evaluation={...results[3].result.evaluation,applicationRejected:true,applicationVerified:false};
  assert.equal(candidate().reviewEligible,false);
  results[3].result.evaluation={...ok,score:3};
  results[0].result.evaluation={...results[0].result.evaluation,rollbackVerified:false};
  assert.equal(candidate().reviewEligible,false);
});
