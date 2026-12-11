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
