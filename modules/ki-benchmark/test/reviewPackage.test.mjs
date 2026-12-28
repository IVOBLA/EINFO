import assert from "node:assert/strict";
import test from "node:test";
import {makeFixture} from "./support/profileFixture.mjs";
import {reviewPackage,validateReviews} from "../reviewPackage.mjs";

test("Prüfpaket bindet alle Antworten und lässt interne Felder weg",async()=>{
  const {run,rows}=await makeFixture();
  for(const {result} of rows)Object.assign(result,{raw:"Übung",messages:["intern"],sequenceCheckpoint:{context:"intern"}});
  const packet=reviewPackage(run,rows);
  assert.doesNotMatch(JSON.stringify(packet),/intern/);
  const body={runId:run.id,packageSha256:packet.packageSha256,cases:packet.cases.map(({index,answerSha256})=>({
    index,answerSha256,factsValid:true,contextValid:true,score:3,note:"vollständig"}))};
  assert.equal(validateReviews(packet,body).length,rows.length);
  for(const patch of [{index:1},{answerSha256:"falsch"},{score:4},{score:0.5},{note:"X".repeat(1001)}])
    assert.throws(()=>validateReviews(packet,{...body,cases:[{...body.cases[0],...patch},...body.cases.slice(1)]}));
  for(const patch of [{runId:"falsch"},{packageSha256:"falsch"},{cases:body.cases.slice(1)}])
    assert.throws(()=>validateReviews(packet,{...body,...patch}));
  rows[0].result.raw="andere Antwort";
  assert.throws(()=>validateReviews(reviewPackage(run,rows),body));
  run.plan[0].fixture.prompt="verändert";
  assert.throws(()=>reviewPackage(run,rows));
});

test("Für gespeicherte Simulationsläufe gibt es kein Prüfpaket mehr",()=>{
  for(const [task,extra] of [["start",{textMode:"quick"}],["operations",{textMode:"full"}],["operations",{sequence:{startIndex:0,step:0,total:1}}]]){
    const fixture={id:"alt",task,version:"alt",prompt:"p"};
    const run={id:"r",status:"completed",nextIndex:1,catalog_version:"alt",plan:[{index:0,fixture,model:{},...extra}]};
    assert.throws(()=>reviewPackage(run,[{case_index:0,result:{}}]),{status:409,message:/älteren Katalog/});
  }
});
