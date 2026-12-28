import {test} from "node:test";
import assert from "node:assert/strict";
import {CATALOG_VERSION} from "../catalog.mjs";
import {buildRetryPlan,prepareRetry,validateRetry} from "../retryPlan.mjs";
const id="aaaaaaaa-2222-4444-8888-111111111111";
function fixture(){
  const count=10;
  const model={name:"model",digest:"digest",serverId:"local",profile:{id:"profile"},ollamaVersion:"v1"};
  const plan=Array.from({length:count},(_,index)=>({index,model,fixture:{id:String(index),task:"chat",version:"v1"},repetition:0}));
  const run={id,status:"completed",catalog_version:CATALOG_VERSION,plan,nextIndex:count};
  const rows=plan.map(item=>({case_index:item.index,result:{caseId:item.fixture.id,task:item.fixture.task,
    catalogVersion:"v1",repetition:item.repetition,profileId:model.profile.id,modelName:model.name,modelDigest:model.digest,
    serverId:"local",ollamaVersion:"v1",evaluation:{completed:true,qualityPassed:null}}}));
  const repository={load:async()=>run,comparisonRows:async()=>rows,settings:async()=>({enabled:true})};
  return {repository,run,rows};
}
const validate=run=>assert.equal(run.id,id);
test("Erstfehler und Fachfehler ergeben getrennte Fälle ohne Veränderung des Ursprungslaufs",async()=>{
  const {repository,run,rows}=fixture();
  await assert.rejects(buildRetryPlan(repository,id,validate),/Keine fehlgeschlagenen/);
  rows[2].result.evaluation.firstSchemaValid=false;
  rows[7].result.evaluation.qualityPassed=false;
  const plan=await buildRetryPlan(repository,id,validate);
  assert.deepEqual(plan.map(i=>[i.index,i.originalIndex]),[[0,2],[1,7]]);
  assert.equal(run.plan[2].index,2);
  assert.equal(run.plan[2].retryOf,undefined);
  await validateRetry(repository,plan,validate);
  rows[7].result.evaluation.qualityPassed=true;
  await assert.rejects(validateRetry(repository,plan,validate),/geändert/);
});
test("Fehlender Checkpoint zählt nur beim fehlgeschlagenen Lauf, nicht bei Abbruch oder Recovery",async()=>{
  const {repository,run,rows}=fixture();
  rows.length=run.nextIndex=2;
  for(const status of ["completed","aborted","running","recovery","paused"]){
    run.status=status;await assert.rejects(buildRetryPlan(repository,id,validate));
  }
  run.status="failed";
  assert.deepEqual((await buildRetryPlan(repository,id,validate)).map(i=>i.originalIndex),[2]);
  rows[0].result.modelDigest="foreign";
  await assert.rejects(buildRetryPlan(repository,id,validate),/Ergebnis/);
});
test("Weder geänderte Auswahl noch Verlust der Freigabe kann einen Wiederholungslauf anlegen",async()=>{
  const {repository,rows}=fixture();
  rows[1].result.evaluation.completed=false;
  repository.create=assert.fail;
  const args={repository,authorize:async()=>false,actor:"admin",validateOriginal:validate};
  await assert.rejects(prepareRetry({...args,request:{retryOf:id,tasks:["chat"]}}),/ausschließlich/);
  await assert.rejects(prepareRetry({...args,request:{retryOf:id}}),/Freigabe/);
});
