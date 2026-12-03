import {test} from "node:test";
import assert from "node:assert/strict";
import {restWartezeitBisLaufende} from "../../e2e/support/laufzeit.mjs";

test("Frühe Rollen warten bis zum gemeinsamen Ende statt vorzeitig nach zehn Minuten abzubrechen",()=>{
  const start=10000, duration=1341, grace=600000;
  assert.equal(restWartezeitBisLaufende(start,start,duration,grace),1941000);
  assert.equal(restWartezeitBisLaufende(start,start+318000,duration,grace),1623000);
  assert.equal(restWartezeitBisLaufende(start,start+1341000,duration,grace),600000);
  assert.equal(restWartezeitBisLaufende(start,start+1941000,duration,grace),0);
  assert.equal(restWartezeitBisLaufende(start,start+2000000,duration,grace),0);
  assert.equal(restWartezeitBisLaufende(start,start,0,90000),90000);
});
