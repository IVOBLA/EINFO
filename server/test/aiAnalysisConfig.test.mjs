import test from "node:test";
import assert from "node:assert/strict";
import {createAiAnalysisConfigStore} from "../services/aiAnalysisConfigStore.mjs";
import {validateFilteringRules} from "../utils/filteringRulesConfig.mjs";
test("AI partial updates preserve nested settings and reject unsafe timer overflow",async()=>{
  let settings={enabled:true,intervalMinutes:30,useRagContext:true,contextMode:"rules",llmSummarization:{enabled:false,model:"local",maxTokens:1500,temperature:0.3,timeout:60000}};
  const store=createAiAnalysisConfigStore({
    get:async()=>structuredClone(settings),
    update:async(fn,actor)=>{assert.equal(actor,42);settings=fn(structuredClone(settings));return settings;},
  });
  await store.save({intervalMinutes:0,llmSummarization:{temperature:0}},42);
  assert.equal((await store.get()).llmSummarization.model,"local");
  assert.equal((await store.get()).llmSummarization.temperature,0);
  assert.equal((await store.get()).intervalMinutes,0);
  await assert.rejects(store.save({intervalMinutes:35792},42),{status:400});
  await assert.rejects(store.save({llmSummarization:{model:""}},42),{status:400});
});
test("filter rules cannot be reduced to a malformed policy",()=>{
  assert.throws(()=>validateFilteringRules({version:"1",rules:{R5:null},limits:{}}),{status:400});
  assert.throws(()=>validateFilteringRules({version:"1",rules:[],limits:{}}),{status:400});
  assert.deepEqual(validateFilteringRules({version:"1",rules:{R5:{enabled:false}},limits:{}}).rules.R5,{enabled:false});
});
