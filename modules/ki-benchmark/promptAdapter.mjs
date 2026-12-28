// Reuse production request construction and the stored template snapshot.
// Context is supplied by the authoritative case/context provider; no generic
// substitute for a missing production path, no audit writes, no model call.
import {BenchmarkFailure} from "./failureCatalog.mjs";
import {createHash} from "node:crypto";
import {snapshotSequenceContext} from "./runner.mjs";
import {sequenceValidationContext} from "./evaluate.mjs";
import {buildModelRequestOptions,buildSimulationRequest} from "../../chatbot/server/model_request.js";
import {buildChatMessages} from "../../chatbot/server/chat_history.js";
import {resolvePlannedProfile,taskConfigurationFingerprint,configTask} from "./profiles.mjs";

const required=(value,label)=>{if(typeof value!=="string"||!value.trim())throw Error(label+" fehlt");return value;};
export function createProductionPromptPreparer({promptBuilders,loadTemplates,loadTaskConfig,resolveContext,buildSummaryData,loadSummaryOverrides,assembleSituationPrompt,seed=12345,numBatch=512}){
  if(![loadTemplates,loadTaskConfig,resolveContext].every(fn=>typeof fn==="function")||
     !["buildStartPrompts","buildSystemPrompt","buildUserPrompt","buildSystemPromptChat","buildUserPromptChat"].every(key=>typeof promptBuilders?.[key]==="function")||
     !Number.isSafeInteger(seed)||seed<0||!Number.isSafeInteger(numBatch)||numBatch<1)
    throw TypeError("Produktive Prompt-Anbindung nicht vollständig konfiguriert");
  let templates,version;
  async function snapshot(experimental){
    if(!templates){
      const loaded=await loadTemplates();
      if(!loaded||typeof loaded!=="object"||Array.isArray(loaded)||Object.values(loaded).some(value=>typeof value!=="string"))
        throw new BenchmarkFailure("TEMPLATE_INVALID","Produktive Promptvorlagen fehlen");
      templates=Object.freeze({...loaded});
      version=createHash("sha256").update(JSON.stringify(Object.entries(templates).sort(([a],[b])=>a.localeCompare(b)))).digest("hex");
    }
    return {templates,experimental};
  }
  return async function prepareCase({fixture,model,lease,signal,coreSnapshot}){
    signal?.throwIfAborted();await lease.assertExclusive();
    if(!["start","operations","chat","summarization","situation-question","analysis","rag"].includes(fixture?.task))throw Error("Produktiver Promptpfad für Aufgabenart fehlt");
    const context=await resolveContext({fixture,model,lease,signal,...(coreSnapshot===undefined?{}:{coreSnapshot})});
    if(!context||typeof context!=="object")throw Error("Produktiver Fallkontext fehlt");
    const task=await loadTaskConfig(configTask(fixture.task));
    if(!task||!Number.isSafeInteger(task.numCtx)||task.numCtx<1||!Number.isSafeInteger(task.maxTokens)||task.maxTokens<1)
      throw new BenchmarkFailure("TASK_CONFIG_CHANGED","Produktive Task-Konfiguration fehlt");
    let options=buildModelRequestOptions(task,{seed},numBatch),summaryConfig=null;
    if(fixture.task==="summarization"){
      if(typeof buildSummaryData!=="function"||typeof loadSummaryOverrides!=="function"||typeof promptBuilders.buildSummarizationPrompts!=="function")
        throw Error("Produktiver Zusammenfassungspfad nicht angebunden");
      const overrides=await loadSummaryOverrides();
      if(!overrides||typeof overrides!=="object")throw new BenchmarkFailure("TASK_CONFIG_CHANGED","Produktive Zusammenfassungsparameter fehlen");
      if(overrides.temperature!=null&&(!Number.isFinite(overrides.temperature)||overrides.temperature<0)||
         overrides.maxTokens!=null&&(!Number.isSafeInteger(overrides.maxTokens)||overrides.maxTokens<1))
        throw new BenchmarkFailure("TASK_CONFIG_CHANGED","Ungültige produktive Zusammenfassungsparameter");
      // The selected benchmark model is independent of the production
      // override model; effective generation parameters are otherwise shared.
      options=buildModelRequestOptions(task,{temperature:overrides.temperature,maxTokens:overrides.maxTokens,seed},numBatch);
      summaryConfig={model:overrides.model,temperature:overrides.temperature,maxTokens:overrides.maxTokens,timeout:overrides.timeout};
    }
    if(model?.taskConfigId!==undefined&&taskConfigurationFingerprint(fixture.task,task,summaryConfig)!==model.taskConfigId)
      throw new BenchmarkFailure("TASK_CONFIG_CHANGED","Produktive Aufgaben-Konfiguration wurde seit der Planung geändert");
    const profile=model?.profile===undefined?null:resolvePlannedProfile(fixture.task,options,model.profile);
    if(profile)options=profile.options;
    const phase=fixture.context?.phase??(fixture.task==="start"?"start":"operations");
    if(fixture.task==="start"&&phase!=="start"||fixture.task==="operations"&&!["operations","experimental"].includes(phase))
      throw Error("Unzulässige Simulationsphase");
    const snap=await snapshot(fixture.task==="operations"&&phase==="experimental");
    let messages,format,knowledgeText;
    if(fixture.task==="start"){
      if(!context.scenario||!Array.isArray(context.roles?.active))throw Error("Produktiver Startkontext fehlt");
      const prompts=await promptBuilders.buildStartPrompts({roles:context.roles,scenario:context.scenario,allowScenarioFallback:false,snapshot:snap});
      ({messages,format}=buildSimulationRequest(required(prompts.systemPrompt,"Systemprompt"),required(prompts.userPrompt,"Benutzerprompt"),phase,context.roles.active));
    }else if(fixture.task==="operations"){
      if(!context.llmInput||context.llmInput.firstStep!==false||!Array.isArray(context.llmInput.roles?.active)||
        !["compressedAufgaben","compressedProtokoll","knowledgeContext","disasterContext","learnedResponses"].every(key=>typeof context[key]==="string")||
        !(context.compressedBoard===null||typeof context.compressedBoard==="string")||!Array.isArray(context.memorySnippets))
        throw Error("Produktiver Operationskontext fehlt");
      const system=await promptBuilders.buildSystemPrompt(snap);
      const user=await promptBuilders.buildUserPrompt({...context,snapshot:snap});
      ({messages,format}=buildSimulationRequest(required(system,"Systemprompt"),required(user,"Benutzerprompt"),phase,context.llmInput.roles.active));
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
        typeof context.buildOperational!=="function"&&!["disasterSummary","ragContext"].every(key=>typeof context[key]==="string"))
        throw Error("Autorisierter generativer Situationsfragekontext fehlt");
      const question=required(context.question,"Situationsfrage");
      if(typeof context.buildOperational==="function"){
        // Same assembly and length limits as the ESAS situation chat, with the
        // context window of the measured profile.
        if(typeof assembleSituationPrompt!=="function")throw Error("Produktiver Lage-Chat nicht angebunden");
        const prompt=await assembleSituationPrompt({role:context.role.toUpperCase(),question,history:context.history,
          task:{rag:task.rag,numCtx:options.num_ctx,maxTokens:options.num_predict},knowledge:context.knowledge,buildOperational:context.buildOperational},snap);
        messages=buildChatMessages(required(prompt.systemPrompt,"Systemprompt"),question,prompt.history,options.num_ctx);
        knowledgeText=prompt.knowledge;
      }else{
      const totalMaxChars=task.rag?.totalMaxChars??12000;
      if(!Number.isSafeInteger(totalMaxChars)||totalMaxChars<0)
        throw Error("Ungültiges produktives RAG-Kontextlimit");
      const system=await promptBuilders.buildSituationQuestionPrompt({
        role:context.role,disasterSummary:context.disasterSummary,ragContext:context.ragContext,totalMaxChars
      },snap);
      messages=buildChatMessages(required(system,"Systemprompt"),question,context.history,options.num_ctx);
      }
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
      ...(knowledgeText!==undefined?{knowledgeText}:{}),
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

// Adapter composition for the real fenced Core replay service. A caller
// must provide the authorized scope, immutable test time and production
// prompt/context resolver. No model or SQL access is granted to the worker.
// phase "experimental" (ScenarioPack course) adds the deterministic world
// messages of each step as an own confirmed Core step before the model runs.
export function createCoreSequenceProvider({probe,preparePrompt,resolveScope,resolveStepTime,phase="operations",worldStep,limits}){
  if(typeof probe!=="function"||typeof probe.captureSequence!=="function"||typeof probe.applySequence!=="function"||
     ![preparePrompt,resolveScope,resolveStepTime].every(fn=>typeof fn==="function")||
     (phase==="experimental"?![worldStep,limits].every(fn=>typeof fn==="function"):phase!=="operations"))
    throw TypeError("Core-Langzeitprovider nicht vollständig konfiguriert");
  const hash=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
  const scopeEqual=(a,b)=>a?.id===b?.id&&a?.generation===b?.generation;
  const invalid=(message,code="APPLICATION_UNCONFIRMED")=>new BenchmarkFailure(code,message,{code:"BENCHMARK_APPLICATION_UNCONFIRMED"});
  const stepId=(runId,item)=>`benchmark:${runId}:${item.sequence.startIndex}:${item.sequence.step}`;
  function binding(lease,item){
    const runId=lease?.operationId,seq=item?.sequence;
    if(typeof runId!=="string"||!/^[-\w]{1,60}$/.test(runId)||item?.fixture?.task!=="operations"||
       (item.fixture.context?.phase==="experimental")!==(phase==="experimental")||!Number.isSafeInteger(seq?.step)||seq.step<0||
       !Number.isSafeInteger(seq.startIndex)||seq.startIndex<0||item.index!==seq.startIndex+seq.step)
      throw invalid("Langzeitschritt ist nicht an den bestätigten Lauf gebunden");
    return runId;
  }
  async function prepareSequenceCase({item,fixture,model,lease,signal,previousContext,referenceContext=null}){
    const runId=binding(lease,item);
    signal?.throwIfAborted();await lease.assertExclusive();
    const scope=await resolveScope({item,lease,signal});
    if(typeof scope?.id!=="string"||!scope.id||!(scope.generation===null||typeof scope.generation==="string"))
      throw invalid("Autoritativer Simulationsarbeitsbereich fehlt");
    const prior=previousContext===null?null:snapshotSequenceContext(previousContext);
    if(item.sequence.step===0?prior!==null:(!prior||prior.version!==1||prior.runId!==runId||
      prior.startIndex!==item.sequence.startIndex||prior.lastPreparedStep!==item.sequence.step-1||
      !scopeEqual(prior.scope,scope)||!hash(prior.baselineDigest)||!hash(prior.stateDigest)||
      !Array.isArray(prior.history)||prior.history.length>item.sequence.step*(worldStep?2:1)))
      throw invalid("Gespeicherter Simulationsverlauf passt nicht zum Lauf","SEQUENCE_INCONSISTENT");
    const reference=referenceContext===null?null:snapshotSequenceContext(referenceContext);
    const needsReference=item.sequence.step===0&&item.sequence.startIndex>0;
    if(needsReference?(!reference||reference.version!==1||reference.runId!==runId||reference.startIndex!==0||
      reference.lastPreparedStep!==0||!scopeEqual(reference.scope,scope)||!hash(reference.baselineDigest)):reference!==null)
      throw invalid("Ursprüngliche Simulationsvergleichsbasis fehlt oder ist inkonsistent","SEQUENCE_INCONSISTENT");
    let history=prior?.history??[];
    const expectedBaseline=prior?.baselineDigest??reference?.baselineDigest;
    const captured=await probe.captureSequence({scope,history,baselineDigest:expectedBaseline,lease});
    const base=captured?.base,expectedBase=prior?.base??reference?.base;
    if(captured?.rollbackVerified!==true||!scopeEqual(captured.snapshot?.scope,scope)||
      !hash(captured.baselineDigest)||!hash(captured.stateDigest)||
      expectedBaseline!==undefined&&expectedBaseline!==captured.baselineDigest||
      prior&&prior.stateDigest!==captured.stateDigest||
      typeof base?.version!=="string"||!hash(base.digest)||
      expectedBase!==undefined&&(expectedBase?.version!==base.version||expectedBase?.digest!==base.digest))
      throw invalid("Wiederaufgenommener Core-Kontext oder fiktiver Ausgangszustand nicht bestätigt");
    const time=await resolveStepTime({fixture,item,lease,signal});
    if(!Number.isSafeInteger(time)||time<0)throw invalid("Unveränderlicher Fallzeitpunkt fehlt");
    const capturedAt=new Date(time).toISOString();
    const id=stepId(runId,item);
    let current=captured,experimental;
    if(worldStep){
      const {rollbackVerified,applicationVerified,acceptedStep,snapshot,stateDigest,base:worldBase}=await probe.applySequence({scope,history,
        baselineDigest:captured.baselineDigest,expectedStateDigest:captured.stateDigest,expectedActiveRoles:captured.snapshot.roles.active,
        stepId:id+":world",capturedAt,raw:await worldStep({fixture,item}),lease});
      if(rollbackVerified!==true||applicationVerified!==true||acceptedStep?.stepId!==id+":world"||!hash(stateDigest)||
        acceptedStep.stateDigest!==stateDigest||!scopeEqual(snapshot?.scope,scope)||worldBase?.version!==base.version||worldBase?.digest!==base.digest)
        throw invalid("Weltfortschreibung nicht bestätigt");
      history=[...history,acceptedStep];
      current={stateDigest,snapshot:{...snapshot,readOnlyTasks:captured.snapshot.readOnlyTasks}};
      experimental=await limits({fixture,item,snapshot});
    }
    const validationContext=sequenceValidationContext(current.snapshot.validationContext);
    const state=snapshotSequenceContext({version:1,runId,startIndex:item.sequence.startIndex,lastPreparedStep:item.sequence.step,
      scope,baselineDigest:captured.baselineDigest,stateDigest:current.stateDigest,history,
      base:{version:base.version,digest:base.digest}});
    // The production prompt resolver may add task, knowledge and scenario
    // projections. It receives the actual snapshot, not invented references.
    const prompt=await preparePrompt({fixture,model,lease,signal,coreSnapshot:structuredClone(current.snapshot)});
    signal?.throwIfAborted();await lease.assertExclusive();
    return {...prompt,sequenceContext:state,validationContext,fictionalBase:state.base,applicationContext:{scope,context:{scope,stepId:id,capturedAt},
      sequence:{history,baselineDigest:state.baselineDigest,expectedStateDigest:state.stateDigest,
        expectedActiveRoles:validationContext.activeRoles,stepId:id,capturedAt,...(experimental?{phase,experimental}:{})}}};
  }
  async function applySimulationProbe({scope,context,sequence,phase:requested,raw,lease}){
    if(sequence===undefined)return probe({scope,context,phase:requested,raw,lease});
    if(requested!==phase||sequence.stepId!==context?.stepId||sequence.capturedAt!==context?.capturedAt||
       !scopeEqual(scope,context.scope))
      throw invalid("Unzulässige Langzeitanwendung");
    return probe.applySequence({...sequence,scope,raw,lease});
  }
  async function advanceSequenceContext({item,context,proof,lease,signal}){
    const runId=binding(lease,item),accepted=proof?.acceptedStep;
    signal?.throwIfAborted();await lease.assertExclusive();
    if(context.runId!==runId||context.lastPreparedStep!==item.sequence.step||
      proof?.applicationVerified!==true||proof?.rollbackVerified!==true||
      !scopeEqual(proof.snapshot?.scope,context.scope)||proof.baselineDigest!==context.baselineDigest||
      !hash(proof.stateDigest)||accepted?.stepId!==stepId(runId,item)||accepted.stateDigest!==proof.stateDigest||
      proof.base?.version!==context.base?.version||proof.base?.digest!==context.base?.digest)
      throw invalid("Fortgeschriebener Core-Kontext nicht bestätigt");
    return snapshotSequenceContext({...context,stateDigest:proof.stateDigest,history:[...context.history,accepted]});
  }
  return Object.freeze({prepareSequenceCase,applySimulationProbe,advanceSequenceContext});
}
