// Reuse production request construction and the stored template snapshot.
// Context is supplied by the authoritative case/context provider; no generic
// substitute for a missing production path, no audit writes, no model call.
import {createHash} from "node:crypto";
import {buildModelRequestOptions,buildSimulationRequest} from "../../chatbot/server/model_request.js";
import {buildChatMessages} from "../../chatbot/server/chat_history.js";

const required=(value,label)=>{if(typeof value!=="string"||!value.trim())throw Error(label+" fehlt");return value;};
export function createProductionPromptPreparer({promptBuilders,loadTemplates,loadTaskConfig,resolveContext,seed=12345,numBatch=512}){
  if(![loadTemplates,loadTaskConfig,resolveContext].every(fn=>typeof fn==="function")||
     !["buildStartPrompts","buildSystemPrompt","buildUserPrompt","buildSystemPromptChat","buildUserPromptChat"].every(key=>typeof promptBuilders?.[key]==="function")||
     !Number.isSafeInteger(seed)||seed<0||!Number.isSafeInteger(numBatch)||numBatch<1)
    throw TypeError("Produktive Prompt-Anbindung nicht vollständig konfiguriert");
  let templates,version;
  async function snapshot(experimental){
    if(!templates){
      const loaded=await loadTemplates();
      if(!loaded||typeof loaded!=="object"||Array.isArray(loaded)||Object.values(loaded).some(value=>typeof value!=="string"))
        throw Error("Produktive Promptvorlagen fehlen");
      templates=Object.freeze({...loaded});
      version=createHash("sha256").update(JSON.stringify(Object.entries(templates).sort(([a],[b])=>a.localeCompare(b)))).digest("hex");
    }
    return {templates,experimental};
  }
  return async function prepareCase({fixture,model,lease,signal}){
    signal?.throwIfAborted();await lease.assertExclusive();
    if(!["start","operations","chat"].includes(fixture?.task))throw Error("Produktiver Promptpfad für Aufgabenart fehlt");
    const context=await resolveContext({fixture,model,lease,signal});
    if(!context||typeof context!=="object")throw Error("Produktiver Fallkontext fehlt");
    const task=await loadTaskConfig(fixture.task);
    if(!task||!Number.isSafeInteger(task.numCtx)||task.numCtx<1||!Number.isSafeInteger(task.maxTokens)||task.maxTokens<1)
      throw Error("Produktive Task-Konfiguration fehlt");
    const options=buildModelRequestOptions(task,{seed},numBatch);
    const phase=fixture.context?.phase??(fixture.task==="start"?"start":"operations");
    if(fixture.task==="start"&&phase!=="start"||fixture.task==="operations"&&!["operations","experimental"].includes(phase))
      throw Error("Unzulässige Simulationsphase");
    const snap=await snapshot(fixture.task==="operations"&&phase==="experimental");
    let messages,format;
    if(fixture.task==="start"){
      if(!context.scenario||!Array.isArray(context.roles?.active))throw Error("Produktiver Startkontext fehlt");
      const prompts=await promptBuilders.buildStartPrompts({roles:context.roles,scenario:context.scenario,allowScenarioFallback:false,snapshot:snap});
      ({messages,format}=buildSimulationRequest(required(prompts.systemPrompt,"Systemprompt"),required(prompts.userPrompt,"Benutzerprompt"),phase));
    }else if(fixture.task==="operations"){
      if(!context.llmInput||context.llmInput.firstStep!==false||!Array.isArray(context.llmInput.roles?.active)||
        !["compressedAufgaben","compressedProtokoll","knowledgeContext","disasterContext","learnedResponses"].every(key=>typeof context[key]==="string")||
        !(context.compressedBoard===null||typeof context.compressedBoard==="string")||!Array.isArray(context.memorySnippets))
        throw Error("Produktiver Operationskontext fehlt");
      const system=await promptBuilders.buildSystemPrompt(snap);
      const user=await promptBuilders.buildUserPrompt({...context,snapshot:snap});
      ({messages,format}=buildSimulationRequest(required(system,"Systemprompt"),required(user,"Benutzerprompt"),phase));
    }else{
      const question=required(context.question,"Chatfrage");
      if(!["knowledgeContext","disasterContext","learnedResponses"].every(key=>typeof context[key]==="string"))throw Error("Produktiver Chatkontext fehlt");
      const system=await promptBuilders.buildSystemPromptChat(snap);
      const user=await promptBuilders.buildUserPromptChat(question,context.knowledgeContext,context.disasterContext,context.learnedResponses,snap);
      messages=buildChatMessages(required(system,"Systemprompt"),required(user,"Benutzerprompt"),context.history,task.numCtx);
    }
    signal?.throwIfAborted();await lease.assertExclusive();
    return {messages,format,options,profileId:"production-baseline-fixed-seed",promptVersion:version,
      ...(context.applicationContext?{applicationContext:context.applicationContext}:{})};
  };
}

// Load actual production modules only when the optional benchmark is wired.
// Importing a test helper does not initialize production database pools.
export async function createConfiguredProductionPromptPreparer({resolveContext,seed}){
  const [promptBuilders,config]=await Promise.all([import("../../chatbot/server/prompts.js"),import("../../chatbot/server/config.js")]);
  return createProductionPromptPreparer({promptBuilders,loadTemplates:promptBuilders.loadPromptTemplates,
    loadTaskConfig:config.getModelForTask,resolveContext,seed,numBatch:config.CONFIG.llmNumBatch||512});
}
