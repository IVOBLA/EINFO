// Standard catalog cases "Simulationsstart" and single "Simulationsschritte"
// (work order 3.5). Each case starts in the fixed fictional base inside the
// rolled-back Core probe, plus the fictional additions named by the case
// (online roles, incident i1, open query no. 17). No workspace data.
import {BenchmarkFailure} from "./failureCatalog.mjs";
import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {flattenBoard} from "../../chatbot/server/einfo_io.js";
import {compressBoard,compressProtokoll,compressAufgaben} from "../../chatbot/server/simulation_compression.js";
import * as promptBuilders from "../../chatbot/server/prompts.js";
import {CONFIG,getModelForTask} from "../../chatbot/server/config.js";
import {standardCases} from "./catalog.mjs";
import {validateStandardBlocks,templateDigest} from "./textProvider.mjs";
import {createProductionPromptPreparer} from "./promptAdapter.mjs";

const CASE_TIME="2026-06-01T06:00:00.000Z";
const cases=new Map(standardCases.filter(f=>f.task==="start"||f.task==="operations"&&f.context?.phase==="operations")
  .map(f=>[f.id,JSON.parse(JSON.stringify(f))]));
export const simulationTasks=Object.freeze(["start","operations"]);
const reject=()=>{throw new BenchmarkFailure("PLAN_INVALID","Unvollständiger oder veränderter Simulations-Standardlauf",{status:409});};
export function isStandardSimulationCase(fixture){
  return isDeepStrictEqual(cases.get(fixture?.id),fixture);
}
// The catalog text names i1 and no. 17; they exist only in this seed.
export function seedFor(fixture){
  const c=fixture.context??{},roles=c.activeRoles??[];
  return {onlineRoles:[...roles],
    incidents:(c.incidentIds??[]).map(key=>({key,title:"Einsatzstelle "+key})),
    protocol:(c.protocolNumbers??[]).map(nr=>({nr,sender:roles[0]??"S3",recipient:c.sender??"POL",
      content:"Rückfrage Nr. "+nr+": Bitte bestätigte Lage melden."}))};
}
export function validateStandardSimulationPlan(plan){
  const task=plan[0]?.fixture?.task,mode=plan[0]?.textMode;
  if(!simulationTasks.includes(task)||!["quick","full"].includes(mode))reject();
  validateStandardBlocks(plan,task,mode,[...cases.values()].filter(f=>f.task===task));
}
function scenarioFor(fixture){
  return {title:"Fiktive Übungslage",scenario_context:{event_type:"Übung",region:"Fiktiver Übungsbereich",
    initial_situation:fixture.prompt},simulation:{minutes_per_step:5},
    triggers:[{condition:{type:"time_elapsed",minutes:0},action:{type:"external_message",
      data:{from:fixture.context?.sender??"Einsatzkräfte",information:fixture.prompt}}}]};
}
function resolveContext({fixture,coreSnapshot:s}){
  const {active,missing}=s.roles;
  if(!Array.isArray(active)||!Array.isArray(missing))throw Error("Rollenstand des Ausgangszustands fehlt");
  if(fixture.task==="start")return {roles:{active,missing},scenario:scenarioFor(fixture)};
  const protocol=s.protocol.map(row=>({...row,id:row.nr}));
  return {llmInput:{roles:{active,missing},firstStep:false,elapsedMinutes:0},scenario:scenarioFor(fixture),
    compressedBoard:compressBoard(flattenBoard(s.board)),compressedProtokoll:compressProtokoll(protocol),
    compressedAufgaben:compressAufgaben([],active),knowledgeContext:"",disasterContext:"",learnedResponses:"",memorySnippets:[]};
}
export function createStandardSimulationProvider({probe,resolveScope,loadTemplates=promptBuilders.loadPromptTemplates,
  loadTaskConfig=getModelForTask}){
  if(![probe,probe?.capture,resolveScope].every(fn=>typeof fn==="function"))
    throw TypeError("Simulations-Standardpfad unvollständig");
  const preparePrompt=createProductionPromptPreparer({promptBuilders,loadTemplates,loadTaskConfig,resolveContext,
    numBatch:CONFIG.llmNumBatch||512});
  async function prepare({item,lease,signal}){
    const fixture=item?.fixture;
    if(!isStandardSimulationCase(fixture)||!Number.isSafeInteger(item.index)||item.index<0||
       typeof lease?.operationId!=="string"||item.sequence!==undefined)throw Error("Ungültiger Simulations-Katalogfall");
    await lease.assertExclusive();
    const scope=await resolveScope({item,lease,signal});
    const seed=seedFor(fixture);
    const {snapshot,rollbackVerified,base}=await probe.capture({scope,lease,seed});
    if(rollbackVerified!==true||!isDeepStrictEqual(scope,snapshot?.scope)||typeof base?.version!=="string"||
       !/^[a-f0-9]{64}$/.test(base?.digest??""))
      throw Error("Simulations-Ausgangszustand nicht bestätigt");
    if(item.templateDigest!==undefined&&item.templateDigest!==templateDigest(await loadTemplates()))
      throw new BenchmarkFailure("TEMPLATES_CHANGED","Simulationsvorlagen geändert");
    const prompt=await preparePrompt({fixture,model:item.model,lease,signal,coreSnapshot:structuredClone(snapshot)});
    if(item.templateDigest!==undefined&&prompt.promptVersion!==item.templateDigest)throw new BenchmarkFailure("TEMPLATES_CHANGED","Simulationsvorlagen geändert");
    if(!prompt.messages.some(m=>m.role==="user"&&m.content.includes(fixture.prompt)))
      throw new BenchmarkFailure("TEMPLATE_INVALID","Simulationsvorlage enthält den Testauftrag nicht");
    const fictionalBase={version:base.version,digest:base.digest};
    const promptVersion=createHash("sha256").update(JSON.stringify([prompt.promptVersion,fixture.task,base.version,base.digest])).digest("hex");
    const phase=fixture.task==="start"?"start":"operations";
    return {...prompt,promptVersion,validationContext:snapshot.validationContext,fictionalBase,
      applicationContext:{scope,seed,expectedPhase:phase,fictionalBase,context:{scope,stepId:"standard:"+lease.operationId+":"+item.index,
        capturedAt:CASE_TIME,incidents:{},protocol:{}}}};
  }
  async function apply({scope,seed,expectedPhase,fictionalBase,context,phase,raw,lease}){
    if(phase!==expectedPhase)throw Object.assign(Error("Unzulässige Simulationsphase"),{status:409});
    const proof=await probe({scope,context,raw,phase,lease,seed,baseDigest:fictionalBase?.digest});
    if(proof?.base?.version!==fictionalBase?.version||proof?.base?.digest!==fictionalBase?.digest)
      throw Object.assign(Error("Fiktiver Ausgangszustand während der Prüfung verändert"),{code:"BENCHMARK_APPLICATION_UNCONFIRMED"});
    return proof;
  }
  return Object.freeze({prepare,apply});
}
