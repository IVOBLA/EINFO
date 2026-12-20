// Independent ScenarioPack catalog cases. No task delta, world tick, open
// question, external context or write to the live ScenarioPack engine.
import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {standardCases} from "./catalog.mjs";
import {createProductionPromptPreparer} from "./promptAdapter.mjs";
import {validateSimulationResponse} from "../../chatbot/server/simulation_contract.js";
import {buildScenarioControl} from "../../chatbot/server/experimental_szenariopack/api/scenario_control.js";
import * as promptBuilders from "../../chatbot/server/prompts.js";
import {getModelForTask,CONFIG} from "../../chatbot/server/config.js";

const cases=new Map(standardCases.filter(f=>f.context?.phase==="experimental").map(f=>[f.id,f]));
export function createExperimentalProvider({probe,resolveScope,loadLimits,loadTemplates=promptBuilders.loadPromptTemplates,
  loadTaskConfig=getModelForTask}){
  if(![probe,probe?.capture,resolveScope,loadLimits].every(fn=>typeof fn==="function"))
    throw TypeError("Experimenteller Prüfpfad unvollständig");
  const preparePrompt=createProductionPromptPreparer({promptBuilders,loadTemplates,loadTaskConfig,
    numBatch:CONFIG.llmNumBatch||512,resolveContext:({coreSnapshot})=>coreSnapshot});
  async function prepare({item,lease,signal}){
    const fixture=cases.get(item?.fixture?.id);
    if(!fixture||!isDeepStrictEqual(fixture,item.fixture)||!Number.isSafeInteger(item.index)||item.index<0||
       !lease?.operationId||item.sequence!==undefined)throw Error("Ungültiger experimenteller Katalogfall");
    await lease.assertExclusive();
    const scope=await resolveScope({item,lease,signal});
    const {snapshot,rollbackVerified}=await probe.capture({scope,lease});
    if(rollbackVerified!==true||!isDeepStrictEqual(scope,snapshot?.scope)||!Array.isArray(snapshot?.roles?.active))
      throw Error("Experimenteller Core-Kontext nicht bestätigt");
    const {min,max}=await loadLimits({fixture,lease,signal});
    if(!Number.isSafeInteger(min)||!Number.isSafeInteger(max)||min<0||max<min||max>500)
      throw Error("Ungültiges ScenarioPack-Meldungslimit");
    const activeRoles=[...new Set([...snapshot.roles.active,...(fixture.context.activeRoles??[])])];
    const validationContext={activeRoles,incidentIds:[],protocolNumbers:[],taskIds:[]};
    const scenarioControl=buildScenarioControl({worldNow:{lage:fixture.prompt},worldDelta:{},forecast:[],
      activeEffects:[],taskDeltaSummary:[],budgets:{},llmProtokollMin:min,llmProtokollMax:max});
    const prompt=await preparePrompt({fixture,model:item.model,lease,signal,coreSnapshot:{
      llmInput:{roles:{active:activeRoles},firstStep:false,elapsedMinutes:0,scenarioControl,
        llmProtokollMin:min,llmProtokollMax:max},compressedBoard:"[]",compressedAufgaben:"[]",compressedProtokoll:"[]",
      memorySnippets:[],knowledgeContext:"",disasterContext:"",learnedResponses:""}});
    if(!prompt.messages.some(m=>m.role==="user"&&m.content.includes(scenarioControl)))
      throw Error("Experimentelle Vorlage enthält keine vollständige Szenario-Steuerung");
    const promptVersion=createHash("sha256").update(JSON.stringify([prompt.promptVersion,"experimental",activeRoles,min,max])).digest("hex");
    return {...prompt,promptVersion,validationContext,applicationContext:{scope,validationContext,min,context:{
      scope,stepId:"experimental:"+lease.operationId+":"+item.index,capturedAt:"2026-06-01T06:00:00.000Z",
      incidents:{},protocol:{},activeRoles:snapshot.roles.active,protocolMin:min,protocolLimit:max}}};
  }
  async function apply({scope,validationContext,min,context,phase,raw,lease}){
    const validated=validateSimulationResponse(raw,"experimental",{activeRoles:validationContext.activeRoles,
      protocolNumbers:new Set(),taskIds:new Set()});
    const count=validated.parsed?.operations.protokoll.create.length;
    if(phase!=="experimental"||!validated.valid||count<min||count>context.protocolLimit)
      throw Object.assign(Error("Experimentelle Meldungen außerhalb des erlaubten Rahmens"),{status:409});
    return probe({scope,context,raw,phase,lease});
  }
  return Object.freeze({prepare,apply});
}
