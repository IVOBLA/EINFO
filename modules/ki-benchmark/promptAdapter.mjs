// Reuse production request construction and the stored template snapshot.
// Context is supplied by the authoritative case/context provider; no generic
// substitute for a missing production path, no audit writes, no model call.
import {createHash} from "node:crypto";
import {buildModelRequestOptions,buildSimulationRequest} from "../../chatbot/server/model_request.js";
import {buildChatMessages} from "../../chatbot/server/chat_history.js";
import {resolvePlannedProfile,taskConfigurationFingerprint} from "./profiles.mjs";

const required=(value,label)=>{if(typeof value!=="string"||!value.trim())throw Error(label+" fehlt");return value;};
export function createProductionPromptPreparer({promptBuilders,loadTemplates,loadTaskConfig,resolveContext,buildSummaryData,loadSummaryOverrides,seed=12345,numBatch=512}){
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
    if(!["start","operations","chat","summarization","situation-question","analysis"].includes(fixture?.task))throw Error("Produktiver Promptpfad für Aufgabenart fehlt");
    const context=await resolveContext({fixture,model,lease,signal});
    if(!context||typeof context!=="object")throw Error("Produktiver Fallkontext fehlt");
    const task=await loadTaskConfig(fixture.task);
    if(!task||!Number.isSafeInteger(task.numCtx)||task.numCtx<1||!Number.isSafeInteger(task.maxTokens)||task.maxTokens<1)
      throw Error("Produktive Task-Konfiguration fehlt");
    let options=buildModelRequestOptions(task,{seed},numBatch),summaryConfig=null;
    if(fixture.task==="summarization"){
      if(typeof buildSummaryData!=="function"||typeof loadSummaryOverrides!=="function"||typeof promptBuilders.buildSummarizationPrompts!=="function")
        throw Error("Produktiver Zusammenfassungspfad nicht angebunden");
      const overrides=await loadSummaryOverrides();
      if(!overrides||typeof overrides!=="object")throw Error("Produktive Zusammenfassungsparameter fehlen");
      if(overrides.temperature!=null&&(!Number.isFinite(overrides.temperature)||overrides.temperature<0)||
         overrides.maxTokens!=null&&(!Number.isSafeInteger(overrides.maxTokens)||overrides.maxTokens<1))
        throw Error("Ungültige produktive Zusammenfassungsparameter");
      // The selected benchmark model is independent of the production
      // override model; effective generation parameters are otherwise shared.
      options=buildModelRequestOptions(task,{temperature:overrides.temperature,maxTokens:overrides.maxTokens,seed},numBatch);
      summaryConfig={model:overrides.model,temperature:overrides.temperature,maxTokens:overrides.maxTokens,timeout:overrides.timeout};
    }
    if(model?.taskConfigId!==undefined&&taskConfigurationFingerprint(fixture.task,task,summaryConfig)!==model.taskConfigId)
      throw Error("Produktive Aufgaben-Konfiguration wurde seit der Planung geändert");
    const profile=model?.profile===undefined?null:resolvePlannedProfile(fixture.task,options,model.profile);
    if(profile)options=profile.options;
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
    }else if(fixture.task==="summarization"){
      const input=context.summaryInput;
      if(!input||!["board","protokoll","aufgaben"].every(key=>Array.isArray(input[key]))||
        !Number.isSafeInteger(context.asOfMs)||context.asOfMs<0)
        throw Error("Isolierter Zusammenfassungskontext mit Fallzeitpunkt fehlt");
      const data=await buildSummaryData(input,context.asOfMs);
      const prompts=await promptBuilders.buildSummarizationPrompts(data,snap);
      messages=buildChatMessages(required(prompts.systemPrompt,"Systemprompt"),required(prompts.userPrompt,"Benutzerprompt"),undefined,options.num_ctx);
    }else if(fixture.task==="analysis"){
      if(typeof promptBuilders.buildSituationAnalysisPrompts!=="function"||typeof promptBuilders.buildAnalysisEvidenceSummary!=="function")
        throw Error("Produktiver Analyse-Promptpfad nicht angebunden");
      const roles=Object.keys(promptBuilders.ROLE_DESCRIPTIONS??{});
      const isolated=context.analysisScope==="isolated";
      // Match the real multi-role/single-role branches, not an arbitrary
      // ad-hoc role subset. The provider owns visibility and must supply
      // the complete, scoped context without live lookup or side effects.
      if(!Array.isArray(context.roles)||!roles.length||
        (isolated?context.roles.length!==1||!roles.includes(context.roles[0]):
          context.analysisScope!=="shared"||context.roles.length!==roles.length||roles.some((role,index)=>context.roles[index]!==role))||
        !["disasterSummary","weatherBrief","pegelBrief","excludeContext","ragContext"].every(key=>typeof context[key]==="string"))
        throw Error("Autorisierter Analysekontext fehlt");
      const disasterSummary=promptBuilders.buildAnalysisEvidenceSummary(context);
      const prompts=await promptBuilders.buildSituationAnalysisPrompts({
        roles:context.roles,disasterSummary,excludeContext:context.excludeContext,ragContext:context.ragContext,isolated
      },snap);
      messages=buildChatMessages(required(prompts.systemPrompt,"Systemprompt"),required(prompts.userPrompt,"Benutzerprompt"),undefined,options.num_ctx);
      format="json"; // callLLMForChat's production analysis path
    }else if(fixture.task==="situation-question"){
      if(typeof promptBuilders.buildSituationQuestionPrompt!=="function")
        throw Error("Produktiver Situationsfrage-Promptpfad nicht angebunden");
      // Only a context provider that has explicitly resolved the generative
      // branch may use this adapter. Direct Geo-DB responses need a separate
      // execution path and must not be reduced to model guesses.
      if(context.route!=="generative"||typeof context.role!=="string"||
        !Object.hasOwn(promptBuilders.ROLE_DESCRIPTIONS??{},context.role.toUpperCase())||
        !["disasterSummary","ragContext"].every(key=>typeof context[key]==="string"))
        throw Error("Autorisierter generativer Situationsfragekontext fehlt");
      const question=required(context.question,"Situationsfrage");
      const totalMaxChars=task.rag?.totalMaxChars??12000;
      if(!Number.isSafeInteger(totalMaxChars)||totalMaxChars<0)
        throw Error("Ungültiges produktives RAG-Kontextlimit");
      const system=await promptBuilders.buildSituationQuestionPrompt({
        role:context.role,disasterSummary:context.disasterSummary,ragContext:context.ragContext,totalMaxChars
      },snap);
      messages=buildChatMessages(required(system,"Systemprompt"),question,context.history,options.num_ctx);
    }else{
      const question=required(context.question,"Chatfrage");
      if(!["knowledgeContext","disasterContext","learnedResponses"].every(key=>typeof context[key]==="string"))throw Error("Produktiver Chatkontext fehlt");
      const system=await promptBuilders.buildSystemPromptChat(snap);
      const user=await promptBuilders.buildUserPromptChat(question,context.knowledgeContext,context.disasterContext,context.learnedResponses,snap);
      messages=buildChatMessages(required(system,"Systemprompt"),required(user,"Benutzerprompt"),context.history,options.num_ctx);
    }
    signal?.throwIfAborted();await lease.assertExclusive();
    return {messages,format,options,profileId:profile?.label??"production-baseline-fixed-seed",promptVersion:version,
      ...(profile?.think!==undefined?{think:profile.think}:{}),
      ...(context.applicationContext?{applicationContext:context.applicationContext}:{})};
  };
}

// Load actual production modules only when the optional benchmark is wired.
// Importing a test helper does not initialize production database pools.
export async function createConfiguredProductionPromptPreparer({resolveContext,seed}){
  const [promptBuilders,config,disaster]=await Promise.all([import("../../chatbot/server/prompts.js"),import("../../chatbot/server/config.js"),import("../../chatbot/server/disaster_context.js")]);
  return createProductionPromptPreparer({promptBuilders,loadTemplates:promptBuilders.loadPromptTemplates,
    loadTaskConfig:config.getModelForTask,resolveContext,buildSummaryData:disaster.buildSummarizationPromptData,loadSummaryOverrides:disaster.readSummarizationOverrides,seed,numBatch:config.CONFIG.llmNumBatch||512});
}
