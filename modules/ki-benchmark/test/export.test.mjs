import test from 'node:test';
import assert from 'node:assert/strict';
import {exportCsv,exportJson} from '../export.mjs';
test('exports omit raw operational data and prevent formula injection',()=>{
 const rows=[{caseId:'=1+1',task:'chat',raw:'secret operational data',evaluation:{completed:true}}];
 assert.ok(exportCsv(rows).includes("'=1+1"));assert.ok(!exportCsv(rows).includes('secret'));
 assert.equal(JSON.parse(exportJson(rows)).results[0].completed,true);
 assert.ok(!exportJson(rows).includes('secret'));
});

test('exports retain comparison identity without exposing raw inputs',()=>{
 const rows=[{caseId:'c',task:'chat',modelDigest:'sha',serverId:'nuc',profileId:'baseline',catalogVersion:'v1',promptVersion:'p1',raw:'secret'}];
 const json=JSON.parse(exportJson(rows));
 assert.equal(json.formatVersion,2);
 assert.equal(json.results[0].serverId,'nuc');
 assert.equal(json.results[0].profileId,'baseline');
 assert.equal(json.results[0].catalogVersion,'v1');
 assert.equal(json.results[0].promptVersion,'p1');
 assert.ok(exportCsv(rows).includes('"profileId"'));
 assert.ok(!exportCsv(rows).includes('secret'));
});

test("exports include actual residency and timing fields; unknown metrics remain null",()=>{
 const json=JSON.parse(exportJson([{caseId:"case",loadMs:0,residentVramBytes:300,warmModel:false,evaluation:{rollbackVerified:true}}])).results[0];
 assert.equal(json.loadMs,0);assert.equal(json.warmModel,false);assert.equal(json.residentVramBytes,300);
 assert.equal(json.residentModelBytes,null);assert.equal(json.rollbackVerified,true);
});
