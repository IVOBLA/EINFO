import {readFile} from "node:fs/promises";
import {test} from "node:test";
import assert from "node:assert/strict";
import {normalizeTaskConfig,applyGlobalModelOverride,applyTaskUpdates,selectTaskConfig,updateTaskConfig} from "../../chatbot/server/config.js";
const seed=JSON.parse(await readFile(new URL("../db/seeds/task-config.json",import.meta.url),"utf8"));

test("LLM admin task overrides preserve unrelated tasks, defaults and partial RAG edits",()=>{
  const defaults=normalizeTaskConfig(seed);
  const changed=applyTaskUpdates(seed,"chat",{...defaults.tasks.chat,model:"new:latest",numGpu:null,rag:{enabled:false}});
  assert.equal(changed.tasks.chat.model,"new:latest");
  assert.equal(changed.tasks.chat.rag.enabled,false);
  assert.deepEqual(changed.tasks.analysis,defaults.tasks.analysis);
  assert.equal(selectTaskConfig(applyGlobalModelOverride(changed,"global:latest"),"chat").model,"global:latest");
  assert.equal(selectTaskConfig(applyGlobalModelOverride(changed,null),"chat").model,"new:latest");
});
test("LLM task validation rejects invalid inputs and direct chatbot writes",async()=>{
  for(const updates of [{timeout:-1},{numCtx:0},{model:""},{foo:1}])
    assert.throws(()=>applyTaskUpdates(seed,"chat",updates),{status:400});
  assert.throws(()=>applyTaskUpdates(seed,"unknown",{temperature:0.1}),{status:400});
  await assert.rejects(updateTaskConfig("chat",{model:"changed"}),{status:403});
});
