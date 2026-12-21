// Internal composition only. No listener or startup side effects. Admission,
// actor, scope and SQL probe are supplied by Core, never by HTTP parameters.
import {isDeepStrictEqual} from "node:util";
import {validatePlannedProfile} from "./profiles.mjs";
import {createBenchmarkManager} from "./manager.mjs";
import {createConfiguredRunPlanner} from "./runPlanning.mjs";
import {createBenchmarkProcessAdapter} from "./processAdapter.mjs";
import {createExerciseProvider} from "./exerciseProvider.mjs";
import {createTextProvider,textTasks,templateDigest,validateTextPlan} from "./textProvider.mjs";
import {prepareRetry,validateRetry} from "./retryPlan.mjs";
import {exerciseTime} from "./longExercise.mjs";
import {normalizeTaskConfig,selectTaskConfig,resolveLlmServerUrl} from "../../server/utils/llmTaskConfig.mjs";
import {CONFIG} from "../../chatbot/server/config.js";

export function createExerciseManager({repository,maintenance,authorize,loadConfiguration,localBaseUrl,
  resolveScope,probe,loadTemplates,readBehavior,loadSummaryOverrides}){
  const planner=createConfiguredRunPlanner({repository,authorize,loadConfiguration,localBaseUrl,
    executionTasks:["operations"],numBatch:CONFIG.llmNumBatch||512});
  const textPlanner=textMode=>createConfiguredRunPlanner({repository:{...repository,async create(data){
    const digest=templateDigest(await loadTemplates());
    const task=data.plan[0]?.fixture?.task;
    if(!textTasks.includes(task))throw Error("Textaufgabe fehlt");
    const plan=JSON.parse(JSON.stringify(data.plan.map(item=>({...item,templateDigest:digest,textMode}))));
    validateTextPlan(plan);
    return repository.create({...data,plan});
  }},authorize,loadConfiguration,localBaseUrl,executionTasks:textTasks,loadSummaryOverrides,numBatch:CONFIG.llmNumBatch||512});
  const reject=()=>{throw Object.assign(Error("Nur vollständige Hochwasserübungen und unterstützte Standard-Textläufe sind zulässig"),{status:409});};
  // Validate the actual plan under the runner's lease, including resume.
  // Never start or change the status of an unrelated queued job.
  function validateOriginal(run){
    if(!Array.isArray(run?.plan)||!run.plan.length||run.plan.length>10000)reject();
    if(textTasks.includes(run.plan[0]?.fixture?.task)){
      validateTextPlan(run.plan);
      return run;
    }
    if(run.plan.length%100)reject();
    for(const [index,item] of run.plan.entries()){
      if(!item?.sequence||!item.model?.profile?.id||!item.model.taskConfigId||item.index!==index||
        item.sequence.startIndex!==index-index%100||item.sequence.step!==index%100)reject();
      if(index%100===0){
        if(!/^[a-f0-9]{64}$/i.test(item.model.serverFingerprint??"")||!item.model.ollamaVersion||
           !/^[a-f0-9]{64}$/i.test(item.model.taskConfigId))reject();
        validatePlannedProfile("operations",item.model.profile);
      }else if(!isDeepStrictEqual(item.model,run.plan[index-index%100].model))reject();
      exerciseTime({item,fixture:item.fixture});
    }
    return run;
  }
  const guardedRepository={...repository,async load(id){
    const run=await repository.load(id);
    if(run?.plan?.[0]?.retryOf!==undefined){
      await validateRetry(repository,run.plan,validateOriginal);
      return run;
    }
    return validateOriginal(run);
  }};
  return createBenchmarkManager({repository:guardedRepository,maintenance,authorize,
    planner:{prepare(args){
      const request=args.request;
      if(request?.retryOf!==undefined)return prepareRetry({repository,authorize,actor:args.actor,request,validateOriginal});
      if(["full","quick"].includes(request?.mode)&&request.tasks?.length===1&&textTasks.includes(request.tasks[0])&&
        request.includeStandard!==false&&request.customCaseIds===undefined)return textPlanner(request.mode).prepare(args);
      if(request?.mode!=="long")reject();
      return planner.prepare(args);
    }},
    createAdapter(){
      // Each request checks current ESAS settings against the persisted plan.
      const snapshot=async()=>normalizeTaskConfig(await loadConfiguration());
      const provider=createExerciseProvider({probe,resolveScope,loadTemplates,readBehavior,
        loadTaskConfig:async task=>selectTaskConfig(await snapshot(),task)});
      const prepareCase=createTextProvider({loadTemplates,loadSummaryOverrides,
        loadTaskConfig:async task=>selectTaskConfig(await snapshot(),task)});
      return createBenchmarkProcessAdapter({...provider,prepareCase,resolveServerUrl:async serverId=>{
        if(serverId==="local")return localBaseUrl;
        const url=resolveLlmServerUrl(await snapshot(),serverId);
        if(!url)throw Error("Konfigurierter Modellserver fehlt");
        return url;
      }});
    }
  });
}
