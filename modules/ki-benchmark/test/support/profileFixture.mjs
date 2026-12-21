import {createConfiguredRunPlanner} from "../../runPlanning.mjs";
import {templateDigest} from "../../textProvider.mjs";
import {CONFIG} from "../../../../chatbot/server/config.js";
export async function makeFixture(task="chat"){
  const data={llmTasks:{tasks:{[task]:{model:"base",server:"local",temperature:0.2,customFlag:true,think:false},other:{enabled:true}}},
    promptTemplates:{a:"example"},aiAnalysis:{enabled:true,useRagContext:false,contextMode:"llm",intervalMinutes:1,
      llmSummarization:{enabled:true,model:"base",temperature:0.2,maxTokens:400,timeout:10000}}};
  const client={serverFingerprint:"a".repeat(64),inventory:async()=>({version:"test",models:["base","fast"].map((n,i)=>({name:n+":latest",digest:String(i).repeat(64)}))}),
    describeModel:async()=>({capabilities:["completion"]})};
  let run;
  const planner=createConfiguredRunPlanner({repository:{create:async r=>{run=r;},settings:async()=>({enabled:true}),listCustomCases:async()=>[]},
    loadConfiguration:async()=>data.llmTasks,loadSummaryOverrides:async()=>data.aiAnalysis.llmSummarization,
    localBaseUrl:"local",executionTasks:[task],authorize:async()=>true,createClient:()=>client,numBatch:CONFIG.llmNumBatch||512});
  await planner.prepare({actor:"test",request:{mode:"full",tasks:[task],candidates:[{task,serverId:"local",name:"fast"}],
    profileChoices:{temperature:[0],contexts:[]}}});
  run=JSON.parse(JSON.stringify({...run,catalog_version:run.catalogVersion,nextIndex:run.plan.length,status:"completed"}));
  const rows=run.plan.map(item=>{
    item.textMode="full";item.templateDigest=templateDigest(data.promptTemplates);
    const {fixture:f,model:m,index}=item;
    return {case_index:index,reviewRevision:1,result:{task,caseId:f.id,catalogVersion:f.version,serverId:m.serverId,
      repetition:0,modelName:m.name,modelDigest:m.digest,ollamaVersion:m.ollamaVersion,profileId:m.profile.id,
      durationMs:(m.baseline?100:80)+(m.profile.options.temperature?10:0),promptVersion:item.templateDigest,
      evaluation:{score:2,reviewerKind:"mensch",completed:true,factsValid:true,contextValid:true,qualityPassed:true,manualReviewRequired:false}}};
  });
  return {data,run,rows,client};
}
