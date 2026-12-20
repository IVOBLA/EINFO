// Internal composition only. No listener or startup side effects. Admission,
// actor, scope and SQL probe are supplied by Core, never by HTTP parameters.
import {isDeepStrictEqual} from "node:util";
import {validatePlannedProfile} from "./profiles.mjs";
import {createBenchmarkManager} from "./manager.mjs";
import {createConfiguredRunPlanner} from "./runPlanning.mjs";
import {createBenchmarkProcessAdapter} from "./processAdapter.mjs";
import {createExerciseProvider} from "./exerciseProvider.mjs";
import {exerciseTime} from "./longExercise.mjs";
import {normalizeTaskConfig,selectTaskConfig,resolveLlmServerUrl} from "../../server/utils/llmTaskConfig.mjs";
import {CONFIG} from "../../chatbot/server/config.js";

export function createExerciseManager({repository,maintenance,authorize,loadConfiguration,localBaseUrl,
  resolveScope,probe,loadTemplates,readBehavior}){
  const planner=createConfiguredRunPlanner({repository,authorize,loadConfiguration,localBaseUrl,
    executionTasks:["operations"],numBatch:CONFIG.llmNumBatch||512});
  const reject=()=>{throw Object.assign(Error("Nur vollständige Hochwasserübungen sind zulässig"),{status:409});};
  // Validate the actual plan under the runner's lease, including resume.
  // Never start or change the status of an unrelated queued job.
  const guardedRepository={...repository,async load(id){
    const run=await repository.load(id);
    if(!Array.isArray(run?.plan)||!run.plan.length||run.plan.length>10000||run.plan.length%100)reject();
    for(const [index,item] of run.plan.entries()){
      if(!item?.sequence||!item.model?.profile?.id||!item.model.taskConfigId)reject();
      if(index%100===0){
        if(!/^[a-f0-9]{64}$/i.test(item.model.serverFingerprint??"")||!item.model.ollamaVersion||
           !/^[a-f0-9]{64}$/i.test(item.model.taskConfigId))reject();
        validatePlannedProfile("operations",item.model.profile);
      }else if(!isDeepStrictEqual(item.model,run.plan[index-index%100].model))reject();
      exerciseTime({item,fixture:item.fixture});
    }
    return run;
  }};
  return createBenchmarkManager({repository:guardedRepository,maintenance,authorize,
    planner:{prepare(args){
      if(args.request?.mode!=="long")reject();
      return planner.prepare(args);
    }},
    createAdapter(){
      // Each request checks current ESAS settings against the persisted plan.
      const snapshot=async()=>normalizeTaskConfig(await loadConfiguration());
      const provider=createExerciseProvider({probe,resolveScope,loadTemplates,readBehavior,
        loadTaskConfig:async task=>selectTaskConfig(await snapshot(),task)});
      return createBenchmarkProcessAdapter({...provider,prepareCase:reject,resolveServerUrl:async serverId=>{
        if(serverId==="local")return localBaseUrl;
        const url=resolveLlmServerUrl(await snapshot(),serverId);
        if(!url)throw Error("Konfigurierter Modellserver fehlt");
        return url;
      }});
    }
  });
}
