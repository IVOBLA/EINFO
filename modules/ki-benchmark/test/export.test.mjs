import test from 'node:test';
import assert from 'node:assert/strict';
import {exportCsv,exportJson,exportPdf,benchmarkReportSections} from '../export.mjs';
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

test('OCR quality metrics export scalars without exposing reference or field contents',()=>{
 const rows=[{caseId:'scan',task:'scan',scanAttempts:2,scanField:'datum',raw:'secret',reference:'secret-ref',evaluation:{ocr:{cer:0,wer:0,exact:true,falseFill:false,omitted:false}}},{caseId:'chat',task:'chat'}];
 const results=JSON.parse(exportJson(rows)).results;
 assert.equal(results[0].cer,0);assert.equal(results[0].wer,0);assert.equal(results[0].ocrExact,true);assert.equal(results[0].ocrFalseFill,false);assert.equal(results[0].ocrOmitted,false);assert.equal(results[0].scanAttempts,2);assert.equal(results[1].cer,null);
 assert.ok(exportCsv(rows).includes('"ocrFalseFill"'));assert.ok(!exportCsv(rows).includes('secret'));assert.ok(!exportJson(rows).includes('secret'));
});

test("CSV and JSON preserve each repetition and Ollama version",()=>{
 const rows=[0,1].map(repetition=>({caseId:"same",repetition,ollamaVersion:"0.15.1",raw:"secret"}));
 const json=JSON.parse(exportJson(rows)).results;
 assert.deepEqual(json.map(({caseId,repetition,ollamaVersion})=>({caseId,repetition,ollamaVersion})),
   rows.map(({caseId,repetition,ollamaVersion})=>({caseId,repetition,ollamaVersion})));
 const [header,...lines]=exportCsv(rows).trim().split("\r\n").map(line=>line.split(";"));
 assert.deepEqual(lines.map(line=>line[header.indexOf('"repetition"')]),['"0"','"1"']);
 assert.ok(lines.every(line=>line[header.indexOf('"ollamaVersion"')]==='"0.15.1"'));
 assert.ok(!exportCsv(rows).includes("secret"));
 assert.equal(JSON.parse(exportJson([{caseId:"legacy"}])).results[0].repetition,null);
});

test("scalar export preserves reproducible error counts, timings, retrieval K and simulation proof",()=>{
 const row={caseId:"test",generationMs:0,ttftMs:null,quantization:"Q4",evaluation:{
   rolesValid:true,factsValid:false,contextValid:true,invalidApplied:0,rollbackVerified:false,
   ocr:{charErrors:1,wordErrors:1,referenceCharacters:10,referenceWords:2},
   retrieval:{k:5,recallAtK:0,reciprocalRank:0}}};
 const [header,line]=exportCsv([row]).trim().split("\r\n").map(line=>line.split(";"));
 const result=JSON.parse(exportJson([row])).results[0];
 for(const [key,value] of Object.entries({generationMs:0,ttftMs:null,quantization:"Q4",rolesValid:true,factsValid:false,
   contextValid:true,invalidApplied:0,rollbackVerified:false,charErrors:1,wordErrors:1,referenceCharacters:10,
   referenceWords:2,retrievalK:5,recallAtK:0,reciprocalRank:0})){
    assert.equal(result[key],value);
    assert.equal(line[header.indexOf('"'+key+'"')],'"'+(value??'')+'"');
 }
});


test("PDF reports group aggregates, coverage and unknown measurements without raw material",async()=>{
 const {summarizeResults}=await import("../evaluate.mjs");
 const base={task:"operations",modelName:"test-model",modelDigest:"digest",serverId:"test-server",profileId:"baseline",
  catalogVersion:"r1",promptVersion:"p1",ollamaVersion:"fixture",raw:"SENSITIVE RAW",prompt:"SENSITIVE PROMPT",reference:"SENSITIVE REF",
  evaluation:{completed:true,firstSchemaValid:true,finalSchemaValid:true,rolesValid:true,factsValid:true,contextValid:true,applicationVerified:true,rollbackVerified:true,invalidApplied:0}};
 const rows=[{...base,durationMs:0},{...base,modelName:"second-name",durationMs:20,evaluation:{...base.evaluation,rollbackVerified:false}}];
 const meta={runId:"test",catalogVersion:"r1",status:"completed",nextIndex:2,total:2};
 const sections=benchmarkReportSections(summarizeResults(rows),meta);
 const content=JSON.stringify(sections);
 assert.match(content,/Gespeicherte Ergebnisse: 2; Vergleichsgruppen: 1/);
 assert.match(content,/Modellname\(n\): second-name, test-model/);
 assert.match(content,/Laufzeit: p50 0, p95 20 \(ms; n=2\)/);
 assert.match(content,/TTFT: p50 nicht gemessen, p95 nicht gemessen \(ms; n=0\)/);
 assert.match(content,/Vollständiger Simulationsnachweis \(inkl\. Rückrollung\): 1 \/ 2/);
 assert.doesNotMatch(content,/SENSITIVE/);
 const pdf=await exportPdf(rows,meta);
 assert.ok(Buffer.isBuffer(pdf));assert.equal(pdf.subarray(0,5).toString(),"%PDF-");
 assert.match(pdf.subarray(-30).toString(),/%%EOF/);
 const empty=await exportPdf([],meta);
 assert.equal(empty.subarray(0,5).toString(),"%PDF-");
 const tooMany=Array.from({length:251},(_,i)=>({...base,modelDigest:String(i)}));
 await assert.rejects(exportPdf(tooMany,meta),error=>error.status===413);
});

test('exports distinguish rejected applications from missing proof and reproduce report failures',async()=>{
 const {summarizeResults}=await import('../evaluate.mjs');
 const base={task:'operations',evaluation:{completed:true,firstSchemaValid:true,finalSchemaValid:true,qualityPassed:null,applicationVerified:false}};
 const rows=[
   {...base,caseId:'rejected',evaluation:{...base.evaluation,applicationRejected:true}},
   {...base,caseId:'unknown'},
   {...base,caseId:'not-rejected',evaluation:{...base.evaluation,applicationRejected:false}},
 ];
 const json=JSON.parse(exportJson(rows)).results;
 assert.deepEqual(json.map(row=>row.applicationRejected),[true,null,false]);
 const [header,...lines]=exportCsv(rows).trim().split('\r\n').map(line=>line.split(';'));
 assert.deepEqual(lines.map(line=>line[header.indexOf('"applicationRejected"')]),['"true"','""','"false"']);
 const report=benchmarkReportSections(summarizeResults(rows));
 assert.match(JSON.stringify(report),/fehlgeschlagen: 1 \(33,33 %\)/);
});
