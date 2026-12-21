import test from "node:test";
import assert from "node:assert/strict";
import {makeFixture} from "./support/profileFixture.mjs";
import {selectWinner,verifyModels,profileDecision,changeProfile} from "../profileDecision.mjs";
import {compareRun} from "../runComparison.mjs";
for(const task of ["chat","summarization"])test(task+" validates winner and restores exact previous settings",async()=>{
  const {data,run,rows,client}=await makeFixture(task);
  const choice=selectWinner(run,rows,3);
  assert.throws(()=>selectWinner(run,rows,2),{status:409});
  const verified=await verifyModels(choice,data.llmTasks,"local",()=>client);
  const args={choice,task,data,verified};
  const {preview,next,backup}=profileDecision(args);
  assert.equal(preview.after.model,"fast:latest");
  assert.equal(preview.after.temperature,0);
  assert.equal(preview.deltaMs,-30);
  assert.equal(next.llmTasks.tasks[task].customFlag,true);
  assert.deepEqual(next.llmTasks.tasks.other,data.llmTasks.tasks.other);
  assert.equal(data.llmTasks.tasks[task].model,"base");
  assert.throws(()=>profileDecision({...args,backup}));
  const restored=profileDecision({task,data:next,backup});
  assert.deepEqual(restored.next.llmTasks,data.llmTasks);
  if(task==="summarization")assert.deepEqual(restored.next.aiAnalysis,data.aiAnalysis);
  next.llmTasks.tasks[task].customFlag=false;
  assert.throws(()=>profileDecision({task,data:next,backup}));
  data.promptTemplates.a="changed";
  assert.throws(()=>profileDecision(args));
  await assert.rejects(verifyModels(choice,data.llmTasks,"local",()=>({...client,inventory:async()=>({models:[]})})));
});
test("quick, retry, missing assessment and missing score cannot qualify",async()=>{
  const {rows,run}=await makeFixture();
  const fail=()=>assert.throws(()=>selectWinner(run,rows,3));
  run.plan[0].textMode="quick";fail();
  assert.ok(compareRun(run,rows).every(g=>!g.reviewEligible));
  run.plan[0].textMode="full";run.plan[0].retryOf=run.id;fail();
  delete run.plan[0].retryOf;rows[0].reviewRevision=null;fail();
  rows[0].reviewRevision=2;rows.at(-1).result.evaluation.score=null;fail();
});
test("no arbitrary payload or implicit confirmation",async()=>{
  for(const extra of [{options:{}},{confirmed:true},{confirmation:"a".repeat(64)},{runId:"any"},{task:"operations"}])
    await assert.rejects(changeProfile({request:{rollback:true,task:"chat",...extra}}),{status:400});
});
test("Mehr Qualität trotz längerer Dauer und schwacher Referenz, Sperre bei Rückschritt oder Zeitüberschreitung",async()=>{
  const {run,rows}=await makeFixture();
  const last=rows.at(-1).result;
  for(const row of rows.slice(-rows.length/4))row.result.durationMs=500;
  rows[0].result.evaluation={...rows[0].result.evaluation,score:0,qualityPassed:false,factsValid:false};
  last.evaluation.score=3;
  assert.ok(selectWinner(run,rows,3).deltaMs>0);
  rows.at(-2).result.evaluation.score=0;
  assert.throws(()=>selectWinner(run,rows,3));
  rows.at(-2).result.evaluation.score=2;
  last.durationMs=run.plan.at(-1).model.timeoutMs+1;
  assert.throws(()=>selectWinner(run,rows,3));
});
