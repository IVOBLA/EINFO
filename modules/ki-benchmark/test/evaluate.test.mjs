import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateCase,summarizeResults} from '../evaluate.mjs';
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
