import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ocrMetrics, retrievalMetrics, latencySummary, simulationGate } from '../metrics.mjs';

test('OCR: Unicode, Leerfelder und Auslassungen', () => {
  assert.equal(ocrMetrics('Öl', 'O\u0308l').cer, 0);
  assert.equal(ocrMetrics('Stab', 'Star').cer, .25);
  assert.equal(ocrMetrics('', '123').falseFill, true);
  assert.equal(ocrMetrics('', '123').cer, null);
  assert.equal(ocrMetrics('Meldung', '').omitted, true);
});
test('RAG: keine doppelte Trefferzählung, Rang und fehlende Referenz', () => {
  assert.deepEqual(retrievalMetrics(['a','b'], ['x','a','a'], 3), { recallAtK: .5, reciprocalRank: .5 });
  assert.equal(retrievalMetrics([], ['a'], 1).recallAtK, null);
});
test('Perzentile: fehlende Messungen nicht als Nullzeit ausgeben', () => {
  assert.deepEqual(latencySummary([]), {count:0,p50:null,p95:null});
  assert.deepEqual(latencySummary([4,1,3,2]), {count:4,p50:2,p95:4});
  assert.throws(() => latencySummary([NaN]));
});
test('Simulation: Reparaturen und Rollenverletzungen sind K.-o.-Kriterien', () => {
  const good = {mandatory:true, invalidApplied:0, firstSchemaValid:true,finalSchemaValid:true,rolesValid:true,factsValid:true,contextValid:true,completed:true,applicationVerified:true,rollbackVerified:true};
  assert.equal(simulationGate([good]).eligible,true);
  assert.equal(simulationGate([{...good,applicationRejected:true}]).eligible,false);
  assert.equal(simulationGate([{...good,applicationRejected:false}]).eligible,true);
  assert.equal(simulationGate([{...good, firstSchemaValid:false}]).eligible,false);
  assert.equal(simulationGate([good,{...good, mandatory:false,invalidApplied:1}]).eligible,false);
  assert.equal(simulationGate([]).eligible,false);
  assert.equal(simulationGate([{...good, rolesValid:false}]).eligible,false);
  for(const field of ['applicationVerified','rollbackVerified','invalidApplied']){
    assert.equal(simulationGate([{...good,[field]:undefined}]).eligible,false);
  }
  assert.equal(simulationGate([{...good,rollbackVerified:false}]).eligible,false);
  const unknown=simulationGate([good,{...good,mandatory:false,invalidApplied:undefined}]);
  assert.equal(unknown.invalidApplied,null);
  assert.equal(unknown.eligible,false);
});
