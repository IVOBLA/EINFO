// Fixed standard cases use the ESAS chat and summarization builders. Reference
// facts and scoring criteria never enter the prompt or the live chat history.
import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {standardCases} from "./catalog.mjs";
import {validatePlannedProfile} from "./profiles.mjs";
import {createProductionPromptPreparer} from "./promptAdapter.mjs";
import {buildSummarizationPromptData} from "../../chatbot/server/disaster_context.js";
import * as promptBuilders from "../../chatbot/server/prompts.js";
import {CONFIG} from "../../chatbot/server/config.js";

export const textTasks=Object.freeze(["chat","summarization"]);
const cases=new Map(textTasks.map(task=>[task,JSON.parse(JSON.stringify(standardCases.filter(c=>c.task===task)))]));
const reject=()=>{throw Object.assign(Error("Unvollständiger oder veränderter Standard-Textlauf"),{status:409});};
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
  if(!standard||!["quick","full"].includes(mode))reject();
  validateStandardBlocks(plan,task,mode,standard);
}
export function validateStandardBlocks(plan,task,mode,standard){
  if(!sha.test(plan[0]?.templateDigest))reject();
  const expected=mode==="quick"?standard.slice(0,10):standard;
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
function resolveContext({fixture}){
  if(!cases.get(fixture.task)?.some(c=>c.id===fixture.id&&isDeepStrictEqual(c,fixture)))reject();
  if(fixture.task==="chat")return {question:fixture.prompt,knowledgeContext:"",disasterContext:"",learnedResponses:"",history:[]};
  return {asOfMs:Date.UTC(2026,5,1,6),summaryInput:{board:[],aufgaben:[],protokoll:[
    {infoTyp:"Lagemeldung",datum:"01.06.2026",zeit:"06:00",information:fixture.prompt,massnahmen:[]}
  ]}};
}
export function createTextProvider({loadTaskConfig,loadTemplates,loadSummaryOverrides}){
  const prepare=createProductionPromptPreparer({promptBuilders,loadTemplates,loadTaskConfig,resolveContext,
    buildSummaryData:buildSummarizationPromptData,loadSummaryOverrides,numBatch:CONFIG.llmNumBatch||512});
  return async args=>{
    const result=await prepare(args);
    if(result.promptVersion!==args.templateDigest||
      !result.messages.some(m=>m.role==="user"&&m.content.includes(args.fixture.prompt)))reject();
    return result;
  };
}
