import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateCase,summarizeResults,sequenceValidationContext} from '../evaluate.mjs';
test('matching words is not evidence of full professional correctness',()=>{
  const result=evaluateCase({task:'chat',expectedFacts:['S3']},{raw:'S3',done:true});
  assert.equal(result.lexicalFactCoverage,1);
  assert.equal(result.qualityPassed,null);
  assert.equal(result.manualReviewRequired,true);
});
test('truncated JSON cannot pass simulation',()=>{
  const result=evaluateCase({task:'operations'},{raw:'{}',done:true,doneReason:'length'});
  assert.equal(result.completed,false);assert.equal(result.finalSchemaValid,false);assert.equal(result.invalidApplied,0);
});
test('summary separates model digest and task',()=>{
  const rows=summarizeResults([{task:'chat',modelDigest:'a',durationMs:10,evaluation:{completed:true,manualReviewRequired:true}},{task:'scan',modelDigest:'a',durationMs:20,evaluation:{completed:true}}]);
  assert.equal(rows.length,2);assert.equal(rows[0].pendingReview,1);
});
test('initial reference fixtures supply phase, roles and protocol references',async()=>{
  const {standardCases}=await import('../catalog.mjs');
  const get=id=>standardCases.find(c=>c.id===id);
  const response={operations:{board:{createIncidentSites:[],updateIncidentSites:[]},protokoll:{create:[{information:'B94 ab km 12 gesperrt',infoTyp:'Rueckmeldung',anvon:'POL',richtung:'ein',ergehtAn:['S3'],bezugNr:17}]}}};
  assert.equal(evaluateCase(get('operations-request-police'),{raw:JSON.stringify(response),done:true}).finalSchemaValid,true);
  assert.deepEqual(get('start-power-island').context.activeRoles,['S3','S4']);
  assert.deepEqual(get('operations-active-s2').context.incidentIds,['i1']);
  assert.equal(get('operations-experimental-only').context.phase,'experimental');
});

test('even complete JSON marked truncated is invalid for simulation',()=>{
  const raw=JSON.stringify({operations:{board:{createIncidentSites:[],updateIncidentSites:[]},protokoll:{create:[]}}});
  const result=evaluateCase({task:'operations'},{raw,done:true,doneReason:'length'});
  assert.equal(result.firstSchemaValid,false);assert.equal(result.finalSchemaValid,false);
  assert.equal(result.applicationVerified,false);
});
test('summary does not mix server, profile, catalog or prompt identities',()=>{
  const base={task:'operations',modelDigest:'sha',serverId:'nuc',profileId:'base',catalogVersion:'v1',promptVersion:'p1',ollamaVersion:'0.15',durationMs:10,evaluation:{completed:true,firstSchemaValid:true,finalSchemaValid:true,qualityPassed:null}};
  const variants=['serverId','profileId','catalogVersion','promptVersion','ollamaVersion'].map(key=>({...base,[key]:'different'}));
  const groups=summarizeResults([base,{...base,durationMs:null,evaluation:{completed:true,firstSchemaValid:false,finalSchemaValid:true,qualityPassed:false}},...variants]);
  assert.equal(groups.length,6);
  assert.equal(groups[0].comparisonIdentityComplete,true);
  assert.deepEqual(groups[0].firstSchemaPass,{count:2,rate:.5});
  assert.deepEqual(groups[0].finalSchemaPass,{count:2,rate:1});
  assert.equal(groups[0].latency.count,1);
  assert.equal(groups[0].failures,1);
  assert.equal(summarizeResults([{task:'chat',modelDigest:'sha'}])[0].comparisonIdentityComplete,false);
});

test('aggregate measured timings and residency snapshots without inventing missing hardware or timings',()=>{
  const base={task:'scan',modelDigest:'sha',serverId:'nuc',profileId:'p1',catalogVersion:'v1',promptVersion:'p1',ollamaVersion:'0.15'};
  const [g]=summarizeResults([
    {...base,durationMs:20,loadMs:0,generationMs:10,tokensPerSecond:100,outputTokens:1,residentVramBytes:100,warmModel:true,
      evaluation:{completed:true,ocr:{charErrors:1,wordErrors:1,referenceCharacters:10,referenceWords:5,exact:false,falseFill:false,omitted:false}}},
    {...base,durationMs:30,loadMs:5,generationMs:20,tokensPerSecond:50,outputTokens:1,residentVramBytes:200,warmModel:false,
      evaluation:{completed:true,ocr:{charErrors:2,wordErrors:1,referenceCharacters:0,referenceWords:0,exact:false,falseFill:true,omitted:false}}},
    {...base,durationMs:null,loadMs:null,generationMs:null,tokensPerSecond:null,residentVramBytes:null}
  ]);
  assert.deepEqual(g.timings.loadMs,{count:2,p50:0,p95:5});
  assert.deepEqual(g.timings.ttftMs,{count:0,p50:null,p95:null});
  assert.deepEqual(g.throughput.tokensPerSecond,{count:2,p50:50,p95:100});
  assert.deepEqual(g.residencySnapshots.residentVramBytes,{count:2,maxObserved:200});
  assert.deepEqual(g.residencySnapshots.residentModelBytes,{count:0,maxObserved:null});
  assert.deepEqual(g.warmModel,{count:2,rate:.5});
  assert.deepEqual(g.ocr.cer,{count:2,errors:3,reference:10,rate:.3});
  assert.deepEqual(g.ocr.wer,{count:2,errors:2,reference:5,rate:.4});
  assert.deepEqual(g.ocr.falseFill,{count:2,rate:.5});
  assert.equal(g.failureRate,1/3);
  assert.deepEqual(g.schemaRecovered,{count:0,rate:null});
});

test('retrieval summaries separate K and exclude unknown scores; schema recovery has explicit coverage',()=>{
  const base={task:'rag'};
  const make=(k,expectedIds,rankedIds)=>({...base,evaluation:evaluateCase({task:'rag',k,expectedIds},{raw:'',done:true,rankedIds})});
  const [g]=summarizeResults([
    make(2,['a','b'],['x','a']),make(2,['a'],['a']),make(2,[],['a']),make(1,['a'],['x','a']),
    {...base,evaluation:{completed:true,retrieval:{recallAtK:1,reciprocalRank:1}}},
  ]);
  assert.deepEqual(g.retrieval.map(({k,recallAtK,reciprocalRank})=>({k,recallAtK,reciprocalRank})),[{k:1,recallAtK:{count:1,mean:0},reciprocalRank:{count:1,mean:0}},
    {k:2,recallAtK:{count:2,mean:.75},reciprocalRank:{count:2,mean:.75}}]);
  assert.deepEqual(g.retrieval[1].precisionAtK,{count:3,mean:.5});
  assert.deepEqual(g.retrieval[1].exactSet,{count:3,rate:1/3});
  assert.deepEqual(g.retrieval[1].unexpectedCount,{count:3,total:2});
  const [sim]=summarizeResults([
    {task:'operations',evaluation:{firstSchemaValid:false,finalSchemaValid:true}},
    {task:'operations',evaluation:{firstSchemaValid:true,finalSchemaValid:true}},
    {task:'operations',evaluation:{firstSchemaValid:false}}
  ]);
  assert.deepEqual(sim.schemaRecovered,{count:2,rate:.5});
  const [blank]=summarizeResults([{task:'scan',evaluation:{ocr:{charErrors:1,referenceCharacters:0}}}]);
  assert.deepEqual(blank.ocr.cer,{count:1,errors:1,reference:0,rate:null});
});

test('summary counts explicitly rejected simulation applications as failures but not missing proof',()=>{
  const base={task:'operations'};
  const evaluation={completed:true,firstSchemaValid:true,finalSchemaValid:true,qualityPassed:null,manualReviewRequired:true,applicationVerified:false};
  const [g]=summarizeResults([
    {...base,evaluation:{...evaluation,applicationRejected:true}},
    {...base,evaluation:{...evaluation}},
    {...base,evaluation:{...evaluation,applicationRejected:false}},
    {...base,evaluation:{...evaluation,applicationRejected:true,qualityPassed:false}},
  ]);
  assert.equal(g.failures,2);
  assert.equal(g.failureRate,.5);
  assert.equal(g.pendingReview,3);
  assert.deepEqual(g.finalSchemaPass,{count:4,rate:1});
  assert.deepEqual(g.simulationProof,{count:4,passed:0});
});

test('exact retrieval criteria reject false positives even outside K, without declaring unknown proof a failure',()=>{
  const base={task:'rag',expectedIds:['in'],requireExactRetrieval:true,k:1};
  const item=(rankedIds)=>({task:'rag',evaluation:evaluateCase(base,{done:true,rankedIds})});
  const rows=[item(['in','out']),item(['in']),item(undefined),{task:'rag',evaluation:evaluateCase({...base,requireExactRetrieval:false},{done:true,rankedIds:['in','out']})}];
  assert.equal(rows[0].evaluation.retrieval.recallAtK,1);
  assert.equal(rows[0].evaluation.retrieval.exactSet,false);
  assert.equal(rows[0].evaluation.retrievalExactRequired,true);
  assert.equal(rows[2].evaluation.retrievalExactRequired,true);
  assert.equal(rows[2].evaluation.retrieval,undefined);
  assert.equal(rows[1].evaluation.qualityPassed,null);
  assert.equal(summarizeResults(rows)[0].failures,1);
});

test("Langzeit-Validierungssnapshot is an isolated minimal projection",()=>{
  const input={activeRoles:["S1"],incidentIds:["new","new"],protocolNumbers:[17],taskIds:[],privateMarker:"CORE_ONLY"};
  const snapshot=sequenceValidationContext(input);
  assert.deepEqual(snapshot,{activeRoles:["S1"],incidentIds:["new"],protocolNumbers:[17],taskIds:[]});
  input.incidentIds.push("later");
  assert.deepEqual(snapshot.incidentIds,["new"]);
  assert.throws(()=>sequenceValidationContext({...input,activeRoles:[null]}),/activeRoles/);
  assert.throws(()=>sequenceValidationContext({...input,incidentIds:new Array(1)}),/incidentIds/);
  assert.throws(()=>sequenceValidationContext({...input,protocolNumbers:[0]}),/protocolNumbers/);
});
