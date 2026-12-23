import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {makeFixture} from "./support/profileFixture.mjs";
import {reviewPackage} from "../reviewPackage.mjs";
import {describeRunFile,kindTitle,modelInfo} from "../runDescription.mjs";
import {runTitle} from "../../../client/src/components/benchmarkRunView.js";

test("Titel im Export entsprechen der Laufliste",()=>{
  for(const task of ["start","operations","chat","situation-question","analysis","summarization","scan","rag"])
    for(const mode of ["quick","full","knowledge-quick","knowledge-full","custom","long","experimental","pack-course","scan"])
      assert.equal(kindTitle(task+"/"+mode),runTitle({kind:task+"/"+mode}));
});
test("Prüfpaket nennt je Modellvariante alle gesendeten Parameter, die Prüfsumme der Bewertung bleibt gleich",async()=>{
  const {run,rows}=await makeFixture("analysis");
  for(const {result} of rows)result.raw="Antwort";
  run.created_at="2026-12-23T06:55:00Z";
  const packet=reviewPackage(run,rows),{run:info,measurements,descriptionSha256,packageSha256,...data}=packet;
  assert.equal(packageSha256,createHash("sha256").update(JSON.stringify(data)).digest("hex"),"ältere Prüfpakete bleiben importierbar");
  assert.equal(descriptionSha256.length,64);
  assert.equal(info.createdAt,"2026-12-23T06:55:00.000Z");
  assert.equal(info.test.title,"Lageanalyse · alle Fälle");
  assert.equal(info.test.parameterComparison,true);
  assert.equal(info.models.length,4);
  assert.equal(info.models.reduce((sum,m)=>sum+m.steps,0),run.plan.length);
  for(const m of info.models){
    for(const key of ["temperature","num_ctx","num_predict","top_p","top_k","repeat_penalty","seed"])assert.ok(Object.hasOwn(m.options,key),key);
    assert.equal(m.serverLabel,"Lokal");assert.equal(m.think,false);assert.ok(m.timeoutMs>0);
  }
  assert.equal(measurements[0].durationMs,rows[0].result.durationMs);
  // Runs planned by an earlier version still open, marked as incomplete.
  for(const item of run.plan)delete item.model.info;
  const older=describeRunFile(run);
  assert.equal(older.settingsComplete,false);
  assert.equal(older.models[0].options.temperature,info.models[0].options.temperature);
});
test("Unvollständiger alter Plan verhindert den Export nicht",()=>{
  const run=describeRunFile({id:"x",status:"completed",nextIndex:1,catalog_version:"alt",plan:[{fixture:{id:"f",task:"chat",version:"alt"}}]});
  assert.deepEqual([run.test.title,run.settingsComplete,run.models[0].name,run.models[0].options],["Stabschat",false,null,null]);
});
test("Scan-Läufe nennen die Parameter der Handschrifterkennung, Vorgaben des Modellpakets sind getrennt",()=>{
  const info=modelInfo({task:"scan",taskConfig:{temperature:0.1,numCtx:4096,maxTokens:1024,topP:0.9,topK:40,repeatPenalty:1,think:true},timeoutMs:600000,serverLabel:"Server1",
    installed:{size:5,quantization:"Q4_K_M"},described:{capabilities:["completion","vision"],modelDefaults:{presence_penalty:0}}});
  assert.deepEqual(info.settings.options,{temperature:0.1,num_ctx:4096,num_predict:1024,top_p:0.9,top_k:40,repeat_penalty:1});
  assert.equal(info.settings.think,false,"Modell ohne Denkmodus");
  assert.deepEqual(info.modelDefaults,{presence_penalty:0});
});
