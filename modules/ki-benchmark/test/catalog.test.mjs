import test from 'node:test';
import assert from 'node:assert/strict';
import {standardCases,catalogCoverage} from '../catalog.mjs';
test('catalog identifiers and prompts are unique; no textual OCR substitutes',()=>{
  assert.equal(new Set(standardCases.map(c=>c.id)).size,standardCases.length);
  assert.equal(new Set(standardCases.map(c=>c.prompt)).size,standardCases.length);
  assert.equal(catalogCoverage().find(c=>c.task==='scan').provided,0);
  assert.equal(catalogCoverage().reduce((n,c)=>n+c.required,0),250);
});

test('catalog coverage reports missing requirements explicitly',()=>{
  const counts=Object.fromEntries(catalogCoverage().map(row=>[row.task,row]));
  // Seit 28.12.2026 ohne Simulationsfälle: Die Übung rechnet nach dem Drehbuch.
  assert.equal(counts.start,undefined);
  assert.equal(counts.operations,undefined);
  assert.equal(counts.scan.required,50);
  assert.ok(Object.values(counts).some(row=>row.provided<row.required));
});

test('synthetic geo corpora explicitly require the exact result set',()=>{
  const cases=standardCases.filter(c=>c.task==='rag');
  assert.equal(cases.length,50);
  assert.ok(cases.every(c=>c.fixture.corpus.length>0));
  assert.ok(cases.every(c=>c.requireExactRetrieval===true&&Array.isArray(c.expectedIds)));
});

test('all synthetic geo cases exercise production intent, scope and isolated GeoIndex retrieval',async()=>{
  const [{detectIntent,hasGeoContext,IntentTypes},{detectExplicitScope,shouldApplyGeoFence},{GeoIndex}]=await Promise.all([
    import('../../../chatbot/server/rag/query_router.js'),import('../../../chatbot/server/rag/geo_scope.js'),import('../../../chatbot/server/rag/geo_search.js')
  ]);
  const cases=standardCases.filter(c=>c.task==='rag'&&c.fixture?.bbox);
  const errors=[];
  for(const c of cases){
    const intent=detectIntent(c.prompt),scope=detectExplicitScope(c.prompt);
    // The same available geographic bounds must be ignored only when the
    // real production intent resolves a global question.
    const expectedGlobal=c.id.endsWith('-global');
    assert.equal(c.fixture.bbox?.length,4);
    const applyBbox=shouldApplyGeoFence({question:c.prompt,intent:intent.type,hasGeoContext:hasGeoContext(c.prompt),explicitScope:scope});
    if(intent.type!==IntentTypes.GEO_LIST||scope.mode!==(expectedGlobal?'GLOBAL':'LOCAL')||applyBbox===expectedGlobal){
      errors.push({id:c.id,intent:intent.type,scope:scope.mode,applyBbox});continue;
    }
    const geoIndex=new GeoIndex();
    geoIndex.locations=c.fixture.corpus.map(record=>({id:record.id,category_norm:record.category,lat:record.lat,lon:record.lon,doc_type:'poi'}));
    geoIndex.loaded=true; // isolated synthetic corpus, never load production data
    const hits=await geoIndex.findByCategoryNorm(intent.params.categoryNorm,{bbox:applyBbox?c.fixture.bbox:null});
    if(!hits||JSON.stringify(hits.map(hit=>hit.id).sort())!==JSON.stringify([...c.expectedIds].sort()))errors.push({id:c.id,actual:hits.map(hit=>hit.id)});
  }
  assert.deepEqual(errors,[]);
  assert.equal(cases.length,48);
});

test('global inventory scope must not hide an actual operational status question',async()=>{
  const {detectIntent,hasGeoContext,IntentTypes}=await import('../../../chatbot/server/rag/query_router.js');
  const {detectExplicitScope}=await import('../../../chatbot/server/rag/geo_scope.js');
  const inventory='Zeige Krankenhäuser ohne Einschränkung auf den Einsatzbereich.';
  const status='Welche Krankenhäuser sind eingeschränkt oder gesperrt, ohne Einschränkung auf den Einsatzbereich?';
  assert.equal(detectIntent(inventory).type,IntentTypes.GEO_LIST);
  assert.equal(detectExplicitScope(inventory).mode,'GLOBAL');
  assert.notEqual(detectExplicitScope('Zeige Krankenhäuser nicht ohne Einschränkung auf den Einsatzbereich.').mode,'GLOBAL');
  assert.equal(detectExplicitScope('Liste Krankenhäuser im Einsatzbereich, ohne Einschränkung auf den Einsatzbereich.').mode,'LOCAL');
  assert.equal(hasGeoContext(inventory),true);
  assert.equal(detectIntent(status).type,IntentTypes.SESSION);
  assert.equal(hasGeoContext(status),false);
  assert.equal(detectIntent('Welche Schulen sind von Einschränkungen betroffen?').type,IntentTypes.SESSION);
});
