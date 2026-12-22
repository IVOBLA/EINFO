// Fixed standard cases use the ESAS chat, summarization, situation question
// and analysis builders. Reference
// facts and scoring criteria never enter the prompt or the live chat history.
import {BenchmarkFailure} from "./failureCatalog.mjs";
import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {standardCases} from "./catalog.mjs";
import {validatePlannedProfile} from "./profiles.mjs";
import {createProductionPromptPreparer} from "./promptAdapter.mjs";
import {buildSummarizationPromptData} from "../../chatbot/server/disaster_context.js";
import * as promptBuilders from "../../chatbot/server/prompts.js";
import {CONFIG} from "../../chatbot/server/config.js";
import {retrieveGeo} from "./geoProvider.mjs";
import {validKnowledgeFingerprint} from "./knowledgeProvider.mjs";

export const textTasks=Object.freeze(["chat","summarization","situation-question","analysis"]);
// Geo-Suche runs with the chat model and the chat template, as in production.
// It is no text task: own cases need a corpus, so there is no custom mode.
export const standardTextTasks=Object.freeze([...textTasks,"rag"]);
// Stabschat with knowledge base: separate groups, so runs without it stay
// comparable. The suffix names the same quick/full scope.
export const knowledgeModes=Object.freeze(["knowledge-quick","knowledge-full"]);
export const isFullTextMode=mode=>mode==="full"||mode==="knowledge-full";
const cases=new Map(standardTextTasks.map(task=>[task,JSON.parse(JSON.stringify(standardCases.filter(c=>c.task===task)))]));
const reject=()=>{throw new BenchmarkFailure("PLAN_INVALID","Unvollständiger oder veränderter Standard-Textlauf",{status:409});};
const sha=/^[a-f0-9]{64}$/;
export function templateDigest(templates){
  if(!templates||typeof templates!=="object"||Array.isArray(templates)||!Object.keys(templates).length||
    Object.values(templates).some(v=>typeof v!=="string"))reject();
  return createHash("sha256").update(JSON.stringify(Object.entries(templates).sort(([a],[b])=>a.localeCompare(b)))).digest("hex");
}
// Reconstruct whole blocks, not just the first row. No mixed tasks, partial
// sets or custom requests can be substituted on resume.
export function validateTextPlan(plan){
  const task=plan[0]?.fixture?.task,standard=cases.get(task),mode=plan[0]?.textMode;
  const knowledge=knowledgeModes.includes(mode);
  if(!standard||!knowledge&&!["quick","full"].includes(mode)||knowledge&&task!=="chat")reject();
  // One fingerprint for the whole plan; never on groups without knowledge.
  if(knowledge?!validKnowledgeFingerprint(plan[0].knowledge)||plan.some(item=>!isDeepStrictEqual(item.knowledge,plan[0].knowledge)):
    plan.some(item=>item.knowledge!==undefined))reject();
  validateStandardBlocks(plan,task,mode,standard);
}
export function validateStandardBlocks(plan,task,mode,standard){
  if(!sha.test(plan[0]?.templateDigest))reject();
  const expected=mode==="quick"||mode==="knowledge-quick"?standard.slice(0,10):standard;
  if(!expected.length||plan.length%expected.length)reject();
  let model,repetition;
  const seen=new Set();
  for(const [index,item] of plan.entries()){
    const step=index%expected.length;
    if(item?.sequence!==undefined||item?.index!==index||item.textMode!==mode||item.templateDigest!==plan[0].templateDigest||
      !isDeepStrictEqual(item.fixture,expected[step]))reject();
    if(step===0){
      if(!model||!isDeepStrictEqual(item.model,model)){
        model=item.model;repetition=0;
        if(!isDeepStrictEqual(model?.tasks,[task])||!sha.test(model.serverFingerprint)||!sha.test(model.taskConfigId)||
          !model.ollamaVersion||!model.name||!model.serverId||!model.digest)reject();
        validatePlannedProfile(task,model.profile);
        const key=JSON.stringify([model.serverId,model.name,model.profile.id]);
        if(seen.has(key)||seen.size>=128)reject();
        seen.add(key);
      }else repetition++;
    }
    if(repetition>=100||item.repetition!==repetition||!isDeepStrictEqual(model,item.model))reject();
  }
}
const FICTIONAL_SITUATION="Fiktive Übungslage, Stand 01.06.2026 06:00. Keine weiteren Lagedaten verfügbar.";
// Custom text cases (3.5): immutable admin revisions, verified against the
// Config catalog when a run is loaded. Only the case text enters the prompt.
export function isCustomTextCase(fixture){
  return textTasks.includes(fixture?.task)&&typeof fixture.version==="string"&&fixture.version.startsWith("custom-")&&
    (fixture.context===undefined||isDeepStrictEqual(fixture.context,{}))&&typeof fixture.prompt==="string"&&!!fixture.prompt.trim();
}
function resolveContext(retrieved,{fixture}){
  if(!cases.get(fixture.task)?.some(c=>c.id===fixture.id&&isDeepStrictEqual(c,fixture))&&!isCustomTextCase(fixture))reject();
  if(fixture.task==="rag"&&!retrieved)reject();
  if(fixture.task==="chat"||fixture.task==="rag")return {question:fixture.prompt,knowledgeContext:retrieved?.context??"",disasterContext:"",learnedResponses:"",history:[]};
  // 3.5: isolated fictional context. No workspace lookup, weather, gauges,
  // knowledge index, chat history or learned answers: only the catalog text.
  if(fixture.task==="situation-question")return {route:"generative",role:"LTSTB",question:fixture.prompt,
    disasterSummary:FICTIONAL_SITUATION,ragContext:"",history:[]};
  if(fixture.task==="analysis")return {analysisScope:"shared",roles:Object.keys(promptBuilders.ROLE_DESCRIPTIONS),
    disasterSummary:FICTIONAL_SITUATION+"\n"+fixture.prompt,weatherBrief:"",pegelBrief:"",excludeContext:"",ragContext:""};
  return {asOfMs:Date.UTC(2026,5,1,6),summaryInput:{board:[],aufgaben:[],protokoll:[
    {infoTyp:"Lagemeldung",datum:"01.06.2026",zeit:"06:00",information:fixture.prompt,massnahmen:[]}
  ]}};
}
export function createTextProvider({loadTaskConfig,loadTemplates,loadSummaryOverrides,knowledge}){
  const retrieved=new WeakMap(); // by fixture object of the current request
  const prepare=createProductionPromptPreparer({promptBuilders,loadTemplates,loadTaskConfig,
    resolveContext:args=>resolveContext(retrieved.get(args.fixture),args),
    buildSummaryData:buildSummarizationPromptData,loadSummaryOverrides,numBatch:CONFIG.llmNumBatch||512});
  return async args=>{
    let retrieval=null;
    if(args.knowledge!==undefined){
      if(args.fixture?.task!=="chat"||typeof knowledge?.retrieve!=="function")reject();
      retrieval=await knowledge.retrieve({question:args.fixture.prompt,expected:args.knowledge,
        taskConfig:await loadTaskConfig("chat"),signal:args.signal});
      retrieved.set(args.fixture,retrieval);
    }
    if(args.fixture?.task==="rag"){
      if(args.knowledge!==undefined)reject();
      retrieval=await retrieveGeo({fixture:args.fixture,taskConfig:await loadTaskConfig("chat")});
      retrieved.set(args.fixture,retrieval);
    }
    const result=await prepare(args);
    if(result.promptVersion!==args.templateDigest)
      throw new BenchmarkFailure("TEMPLATES_CHANGED","Vorlagen wurden seit der Planung geändert",{status:409});
    if(!result.messages.some(m=>m.role==="user"&&m.content.includes(args.fixture.prompt)))
      throw new BenchmarkFailure("TEMPLATE_INVALID","Vorlage enthält den Testauftrag nicht",{status:409});
    if(!retrieval)return result;
    // An edited template without {{knowledgeContext}} would measure nothing.
    if(retrieval.context.trim()&&!result.messages.some(m=>m.role==="user"&&m.content.includes(retrieval.context.trim())))
      throw new BenchmarkFailure("TEMPLATE_INVALID","Chat-Vorlage übernimmt den Suchkontext nicht",{status:409});
    if(retrieval.geo)return {...result,geo:retrieval.geo};
    const {context,...evidence}=retrieval;
    return {...result,knowledge:evidence};
  };
}

// Structural check of a stored custom text run; content is verified against
// the stored immutable revisions by verifyCustomTextPlan before execution.
export function validateCustomTextPlan(plan){
  const task=plan[0]?.fixture?.task;
  if(!textTasks.includes(task)||!plan.length||!sha.test(plan[0]?.templateDigest))reject();
  for(const [index,item] of plan.entries()){
    if(item?.index!==index||item.textMode!=="custom"||item.sequence!==undefined||item.templateDigest!==plan[0].templateDigest||
      item.fixture?.task!==task||!isCustomTextCase(item.fixture)||!Number.isSafeInteger(item.repetition)||item.repetition<0||
      !isDeepStrictEqual(item.model?.tasks,[task])||!sha.test(item.model?.serverFingerprint??"")||!sha.test(item.model?.taskConfigId??"")||
      !item.model.ollamaVersion||!item.model.name||!item.model.serverId||!item.model.digest)reject();
    validatePlannedProfile(task,item.model.profile);
  }
}
export async function verifyCustomTextPlan(plan,repository){
  const ids=[...new Set(plan.filter(item=>item?.fixture?.version?.startsWith?.("custom-")).map(item=>item.fixture.id))];
  for(const id of ids){
    const row=await repository.loadCustomCase(id);
    const {image,...stored}=row?.definition??{};
    if(!row||plan.some(item=>item.fixture.id===id&&!isDeepStrictEqual(item.fixture,stored)))
      throw new BenchmarkFailure("CUSTOM_CASE_CHANGED","Eigener Testfall wurde geändert oder entfernt",{status:409});
  }
}
