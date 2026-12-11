import test from 'node:test';
import assert from 'node:assert/strict';
import {standardCases,catalogCoverage} from '../catalog.mjs';
test('catalog identifiers and prompts are unique; no textual OCR substitutes',()=>{
  assert.equal(new Set(standardCases.map(c=>c.id)).size,standardCases.length);
  assert.equal(new Set(standardCases.map(c=>c.prompt)).size,standardCases.length);
  assert.equal(catalogCoverage().find(c=>c.task==='scan').provided,0);
  assert.equal(catalogCoverage().reduce((n,c)=>n+c.required,0),370);
});
