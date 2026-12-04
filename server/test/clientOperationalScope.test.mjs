import test from "node:test";
import assert from "node:assert/strict";
import {attachOperationalScope,operationalHeaders,withOperationalRevision,sameOperationalScope,operationalScopeHeader} from "../../client/src/utils/operationalScope.js";
const a={id:"normal",generation:null}, b={id:"alarm",generation:"generation"};
const headers=scope=>new Headers({[operationalScopeHeader]:JSON.stringify(scope)});
test("a dialog or drag keeps its displayed scope after a later board refresh",()=>{
  const first=attachOperationalScope({columns:{neu:{items:[{id:"card",revision:2}]}}},headers(a));
  const dialog=structuredClone(first.columns.neu.items[0]);
  const fresh=attachOperationalScope({columns:{neu:{items:[{id:"card",revision:1}]}}},headers(b));
  assert.equal(sameOperationalScope(dialog,fresh),false);
  assert.deepEqual(operationalHeaders(dialog),{[operationalScopeHeader]:JSON.stringify(a)});
  assert.deepEqual(withOperationalRevision({title:"edit"},dialog),{title:"edit",revision:2});
});
test("committed board responses and resource snapshots carry the scope without changing HTTP payloads",()=>{
  const result=attachOperationalScope({card:{id:"card",revision:3}},headers(b));
  const vehicles=attachOperationalScope([{id:"vehicle"}],headers(b));
  assert.equal(sameOperationalScope(result.card,vehicles[0]),true);
  assert.deepEqual(operationalHeaders(vehicles[0]),{[operationalScopeHeader]:JSON.stringify(b)});
  assert.deepEqual(withOperationalRevision({title:"edit"},result.card),{title:"edit",revision:3});
  const legacy={card:{id:"x"}};
  assert.equal(attachOperationalScope(legacy,new Headers()),legacy);
  assert.deepEqual(operationalHeaders(legacy.card),{});
});
