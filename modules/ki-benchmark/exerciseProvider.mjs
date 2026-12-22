// Fixed exercise without external weather, knowledge, learned answers or
// task writes. Only the current dispatch and the fenced projections enter
// the prompt. Never expose the reference answer or future dispatches.
import {BenchmarkFailure} from "./failureCatalog.mjs";
import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {flattenBoard} from "../../chatbot/server/einfo_io.js";
import {compressBoard,compressProtokoll,compressAufgaben} from "../../chatbot/server/simulation_compression.js";
import * as promptBuilders from "../../chatbot/server/prompts.js";
import {CONFIG,getModelForTask} from "../../chatbot/server/config.js";
import {runWithChatbotBehavior} from "../../chatbot/server/chatbot_behavior_db.js";
import {exerciseTime,exerciseScenario} from "./longExercise.mjs";
import {createCoreSequenceProvider,createProductionPromptPreparer} from "./promptAdapter.mjs";

function resolveContext({fixture,coreSnapshot:s}){
  if(!s?.board?.columns||!Array.isArray(s.readOnlyTasks)||!Array.isArray(s.protocol)||!Array.isArray(s.roles?.active)||
     !isDeepStrictEqual(s.roles.active,s.validationContext.activeRoles))
    throw Error("Unvollständiger oder widersprüchlicher Übungsstand");
  // A replay allocates new SQL UUIDs. The public reference for the model
  // is the persistent business number, also used by the strict validator.
  const protocol=s.protocol.map(row=>{
    if(!Number.isSafeInteger(row.nr)||row.nr<1)throw Error("Geschäftszahl fehlt");
    return {...row,id:row.nr};
  });
  return {llmInput:{roles:s.roles,firstStep:false,elapsedMinutes:fixture.context.elapsedMinutes},
    scenario:exerciseScenario(fixture),compressedBoard:compressBoard(flattenBoard(s.board)),
    compressedProtokoll:compressProtokoll(protocol),compressedAufgaben:compressAufgaben(s.readOnlyTasks,s.roles.active),
    knowledgeContext:"",disasterContext:"",learnedResponses:"",memorySnippets:[]};
}
export function createExerciseProvider({probe,resolveScope,loadTemplates=promptBuilders.loadPromptTemplates,
  loadTaskConfig=getModelForTask,readBehavior}){
  const prepare=createProductionPromptPreparer({promptBuilders,loadTemplates,loadTaskConfig,
    resolveContext,numBatch:CONFIG.llmNumBatch||512});
  const core=createCoreSequenceProvider({probe,resolveScope,resolveStepTime:exerciseTime,preparePrompt:prepare});
  return Object.freeze({...core,prepareSequenceCase:args=>runWithChatbotBehavior(async()=>{
    const result=await core.prepareSequenceCase(args);
    if(!result.messages.some(m=>m.role==="user"&&m.content.includes(args.fixture.prompt)))
      throw new BenchmarkFailure("TEMPLATE_INVALID","Operationsvorlage enthält die aktuelle Übungsmeldung nicht");
    const {maxBoardItems,maxProtokollItems,maxAufgabenItems}=CONFIG.prompt;
    const exerciseDigest=createHash("sha256").update(JSON.stringify([
      args.fixture.version,result.promptVersion,result.validationContext.activeRoles,maxBoardItems,maxProtokollItems,maxAufgabenItems,
      result.fictionalBase.version,result.fictionalBase.digest
    ])).digest("hex");
    const previous=args.previousContext??args.referenceContext;
    if(previous&&previous.exerciseDigest!==exerciseDigest)
      throw new BenchmarkFailure("TEMPLATES_CHANGED","Vorlagen, Rollen oder Kontextgrenzen der Hochwasserübung wurden geändert");
    result.sequenceContext={...result.sequenceContext,exerciseDigest};
    result.promptVersion=exerciseDigest;
    return result;
  },readBehavior)});
}
