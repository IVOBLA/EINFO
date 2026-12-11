import test from 'node:test';
import assert from 'node:assert/strict';
import {exportCsv,exportJson} from '../export.mjs';
test('exports omit raw operational data and prevent formula injection',()=>{
 const rows=[{caseId:'=1+1',task:'chat',raw:'secret operational data',evaluation:{completed:true}}];
 assert.ok(exportCsv(rows).includes("'=1+1"));assert.ok(!exportCsv(rows).includes('secret'));
 assert.equal(JSON.parse(exportJson(rows)).results[0].completed,true);
 assert.ok(!exportJson(rows).includes('secret'));
});
