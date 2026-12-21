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

test("Prüfpaket für Hochwasserübung und ScenarioPack nur mit nachgewiesenem fiktivem Ausgangszustand",async()=>{
  const {standardCases}=await import("../catalog.mjs");
  const {loadExerciseCases}=await import("../longExercise.mjs");
  const {FICTIONAL_BASE}=await import("../fictionalBase.mjs");
  const model={name:"m",digest:"1".repeat(64),serverId:"local",profile:{id:"2".repeat(64)}};
  const base={version:FICTIONAL_BASE.version,digest:"f".repeat(64)};
  const make=(fixtures,phase,sequence)=>{
    const plan=fixtures.map((fixture,index)=>({index,fixture,model,repetition:0,
      ...(sequence?{sequence:{startIndex:0,step:index,total:fixtures.length}}:{})}));
    const rows=plan.map(({fixture:f,index})=>({case_index:index,result:{caseId:f.id,task:f.task,catalogVersion:f.version,
      modelDigest:model.digest,modelName:model.name,profileId:model.profile.id,serverId:"local",repetition:0,
      raw:"{\"operations\":{}}",simulationPhase:phase,promptVersion:"p",baseVersion:base.version,baseDigest:base.digest,
      ...(sequence?{modelContextSha256:"a".repeat(64),sequenceCheckpoint:{context:{private:"INTERN",history:[{
        stepId:`benchmark:r:0:${index}`,raw:JSON.stringify({operations:{board:{},protokoll:{create:[{nr:index+1}]}}})
      }]}}}:{}),
      evaluation:{completed:true,applicationVerified:true,rollbackVerified:true}}}));
    return {run:{id:"r",status:"completed",nextIndex:plan.length,plan,catalog_version:"c"},rows};
  };
  for(const [fixtures,phase,sequence] of [[standardCases.filter(f=>f.context?.phase==="experimental"),"experimental",false],
    [loadExerciseCases(),"operations",true]]){
    const {run,rows}=make(fixtures,phase,sequence);
    const packet=reviewPackage(run,rows);
    assert.deepEqual(packet.base,base);
    assert.equal(packet.cases.length,fixtures.length);
    if(sequence){
      assert.doesNotMatch(JSON.stringify(packet),/INTERN|sequenceCheckpoint/);
      assert.equal(packet.cases[1].modelContextSha256,"a".repeat(64));
      assert.deepEqual(packet.cases[1].appliedOperations,{board:{},protokoll:{create:[{nr:2}]}});
      const changed=structuredClone(rows);
      changed[1].result.sequenceCheckpoint=changed[0].result.sequenceCheckpoint;
      assert.throws(()=>reviewPackage(run,changed),/Übungsoperationen fehlen/);
      changed[1].result.evaluation.applicationVerified=false;
      assert.equal(reviewPackage(run,changed).cases[1].appliedOperations,null);
      delete changed[1].result.modelContextSha256;
      assert.throws(()=>reviewPackage(run,changed),/Übungskontexts/);
    }
    // Missing, foreign or mixed starting states are refused with the reason.
    for(const patch of [{baseDigest:undefined},{baseVersion:"leer-alt"},{baseDigest:"e".repeat(64)}]){
      const changed=structuredClone(rows);Object.assign(changed.at(-1).result,patch);
      assert.throws(()=>reviewPackage(run,changed),/Fiktiver Ausgangszustand nicht nachgewiesen/);
    }
  }
  // A start case without Core probe base stays excluded.
  const start=standardCases.find(f=>f.task==="start");
  const {run,rows}=make([start],"start",false);
  delete rows[0].result.baseDigest;
  assert.throws(()=>reviewPackage(run,rows),/Fiktiver Ausgangszustand nicht nachgewiesen/);
});

test("Prüfpaket für Simulationsstart und Einzelschritte mit Ausgangszustand je Fall",async()=>{
  const {standardCases}=await import("../catalog.mjs");
  const {FICTIONAL_BASE}=await import("../fictionalBase.mjs");
  const model={name:"m",digest:"1".repeat(64),serverId:"local",profile:{id:"2".repeat(64)}};
  for(const task of ["start","operations"]){
    const fixtures=standardCases.filter(f=>f.task===task&&f.context?.phase!=="experimental").slice(0,10);
    const plan=fixtures.map((fixture,index)=>({index,fixture,model,repetition:0}));
    const rows=plan.map(({fixture:f,index})=>({case_index:index,result:{caseId:f.id,task:f.task,catalogVersion:f.version,
      modelDigest:model.digest,modelName:model.name,profileId:model.profile.id,serverId:"local",repetition:0,raw:"{}",
      simulationPhase:task==="start"?"start":"operations",baseVersion:FICTIONAL_BASE.version,baseDigest:String(index%10).repeat(64),
      evaluation:{completed:true}}}));
    const run={id:"r",status:"completed",nextIndex:plan.length,plan,catalog_version:"c"};
    const packet=reviewPackage(run,rows);
    assert.equal(packet.base,undefined);
    assert.ok(packet.cases.every((c,i)=>c.base.digest===rows[i].result.baseDigest));
    rows[3].result.baseVersion="leer-alt";
    assert.throws(()=>reviewPackage(run,rows),/Fiktiver Ausgangszustand nicht nachgewiesen/);
  }
});
