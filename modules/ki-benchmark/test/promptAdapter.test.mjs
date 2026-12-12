import test from "node:test";
import assert from "node:assert/strict";
import {createProductionPromptPreparer} from "../promptAdapter.mjs";
import {buildSimulationRequest,buildModelRequestOptions} from "../../../chatbot/server/model_request.js";
import {simulationSchema} from "../../../chatbot/server/simulation_contract.js";

const lease={assertExclusive:async()=>{}},model={name:"test",digest:"sha",serverId:"local"};
function setup({context,templates={start:"v1",chat:"v2"}}={}){
  const events=[];let loads=0;
  let loaded=templates;
  const calls=(name,result)=>async(...args)=>{events.push({name,args});return result};
  const builders={
    buildStartPrompts:calls("start",{systemPrompt:"start system",userPrompt:"start user"}),
    buildSystemPrompt:calls("ops-system","ops system"),buildUserPrompt:calls("ops-user","ops user"),
    buildSystemPromptChat:calls("chat-system","chat system"),buildUserPromptChat:calls("chat-user","chat user")
  };
  const task={temperature:.1,numCtx:4096,maxTokens:100,topP:.9,topK:40,repeatPenalty:1.1};
  const prepare=createProductionPromptPreparer({promptBuilders:builders,loadTemplates:async()=>{loads++;return loaded;},
    loadTaskConfig:async()=>task,resolveContext:async()=>context,seed:77,numBatch:256});
  return {prepare,events,task,get loads(){return loads;},replaceTemplates:value=>{loaded=value;}};
}
test("start uses existing prompt builder, shared exact contract and deterministic baseline without changing config",async()=>{
  const context={roles:{active:["S2"]},scenario:{title:"Echte Testlage"}};
  const f=setup({context}),fixture={task:"start",context:{phase:"start"}};
  const result=await f.prepare({fixture,model,lease});
  assert.deepEqual(result.messages,buildSimulationRequest("start system","start user","start").messages);
  assert.deepEqual(result.format,simulationSchema("start"));
  assert.deepEqual(result.options,buildModelRequestOptions(f.task,{seed:77},256));
  assert.equal(f.task.seed,undefined);assert.equal(f.events[0].args[0].allowScenarioFallback,false);
  assert.equal(f.events[0].args[0].scenario,context.scenario);
  assert.equal(f.events[0].args[0].snapshot.experimental,false);
  f.replaceTemplates({start:"modified"});
  const repeat=await f.prepare({fixture,model,lease});
  assert.equal(f.loads,1);assert.equal(repeat.promptVersion,result.promptVersion);
  assert.equal(f.events[1].args[0].snapshot.templates.start,"v1");
});
test("operations uses the real shared contract, case context and explicit experimental template choice",async()=>{
  const ctx={llmInput:{firstStep:false,roles:{active:["S3"]}},compressedBoard:null,compressedAufgaben:"A",compressedProtokoll:"P",knowledgeContext:"K",disasterContext:"D",learnedResponses:"L",memorySnippets:[],applicationContext:{scope:{id:"scope"},context:{stepId:"step"}}};
  const f=setup({context:ctx});
  const result=await f.prepare({fixture:{task:"operations",context:{phase:"experimental"}},model,lease});
  assert.deepEqual(result.format,simulationSchema("experimental"));
  assert.equal(f.events[0].args[0].experimental,true);
  assert.equal(f.events[1].args[0].compressedBoard,null);
  assert.deepEqual(result.applicationContext,ctx.applicationContext);
});
test("chat reuses real history message composition and refuses unavailable production paths",async()=>{
  const f=setup({context:{question:"Lage?",knowledgeContext:"K",disasterContext:"D",learnedResponses:"L",history:[{question:"Vorher",answer:"Antwort"}]}});
  const result=await f.prepare({fixture:{task:"chat"},model,lease});
  assert.deepEqual(result.messages.map(m=>m.role),["system","user","assistant","user"]);
  assert.equal(result.messages[1].content,"Vorher");
  assert.equal(f.events[1].args[0],"Lage?");
  for(const task of ["rag","summarization","analysis","situation-question"])await assert.rejects(f.prepare({fixture:{task},model,lease}),/Promptpfad/);
  const missing=setup({context:{}});await assert.rejects(missing.prepare({fixture:{task:"operations"},model,lease}),/Operationskontext/);
});
