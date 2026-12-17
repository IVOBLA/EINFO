import test from 'node:test';
import assert from 'node:assert/strict';
import {standardCases,catalogCoverage} from '../catalog.mjs';
test('catalog identifiers and prompts are unique; no textual OCR substitutes',()=>{
  assert.equal(new Set(standardCases.map(c=>c.id)).size,standardCases.length);
  assert.equal(new Set(standardCases.map(c=>c.prompt)).size,standardCases.length);
  assert.equal(catalogCoverage().find(c=>c.task==='scan').provided,0);
  assert.equal(catalogCoverage().reduce((n,c)=>n+c.required,0),370);
});

test('catalog coverage reports missing requirements explicitly',()=>{
  const counts=Object.fromEntries(catalogCoverage().map(row=>[row.task,row]));
  assert.equal(counts.start.required,20);
  assert.equal(counts.operations.required,100);
  assert.equal(counts.scan.required,50);
  assert.ok(Object.values(counts).some(row=>row.provided<row.required));
});

test('synthetic geo corpora explicitly require the exact result set',()=>{
  const cases=standardCases.filter(c=>c.task==='rag'&&c.fixture?.corpus);
  assert.equal(cases.length,48);
  assert.ok(cases.every(c=>c.requireExactRetrieval===true&&Array.isArray(c.expectedIds)));
});
