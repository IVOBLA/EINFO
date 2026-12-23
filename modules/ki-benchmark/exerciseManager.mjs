// Internal composition only. No listener or startup side effects. Admission,
// actor, scope and SQL probe are supplied by Core, never by HTTP parameters.
import {BenchmarkFailure} from "./failureCatalog.mjs";
import {isDeepStrictEqual} from "node:util";
import {validatePlannedProfile} from "./profiles.mjs";
import {createBenchmarkManager} from "./manager.mjs";
import {createConfiguredRunPlanner} from "./runPlanning.mjs";
import {createBenchmarkProcessAdapter} from "./processAdapter.mjs";
import {createExerciseProvider} from "./exerciseProvider.mjs";
import {createExperimentalProvider,validateExperimentalPlan} from "./experimentalProvider.mjs";
import {createTextProvider,textTasks,standardTextTasks,templateDigest,validateTextPlan,validateCustomTextPlan,verifyCustomTextPlan,isCustomTextCase,knowledgeModes,operationalModes} from "./textProvider.mjs";
import {casesFor} from "./catalog.mjs";
import {createStandardSimulationProvider,simulationTasks,validateStandardSimulationPlan} from "./standardSimulation.mjs";
import {createKnowledgeProvider} from "./knowledgeProvider.mjs";
import {isOutdatedRun,CATALOG_OUTDATED} from "./runOverview.mjs";
import {prepareRetry,validateRetry} from "./retryPlan.mjs";
import {createReviewedScanLoader,isRunnableScanCase,validateScanPlan} from "./ocrFixtures.mjs";
import {createPackCourseProvider,isPackCourse,loadPackCourse,packCourseTime,PACK_COURSE_STEPS} from "./packCourse.mjs";
import {exerciseTime} from "./longExercise.mjs";
import {normalizeTaskConfig,selectTaskConfig,resolveLlmServerUrl} from "../../server/utils/llmTaskConfig.mjs";
import {CONFIG} from "../../chatbot/server/config.js";

export function createExerciseManager({repository,maintenance,authorize,loadConfiguration,localBaseUrl,
  resolveScope,probe,loadTemplates,readBehavior,loadSummaryOverrides,report,
  knowledge=createKnowledgeProvider({loadConfiguration,localBaseUrl,readBehavior})}){
  const planner=createConfiguredRunPlanner({repository,authorize,loadConfiguration,localBaseUrl,
    executionTasks:["operations"],numBatch:CONFIG.llmNumBatch||512});
  const standardPlanner=textMode=>createConfiguredRunPlanner({repository:{...repository,async create(data){
    const digest=templateDigest(await loadTemplates());
    const task=data.plan[0]?.fixture?.task;
    if(textMode==="experimental"?task!=="operations":!standardTextTasks.includes(task)&&!simulationTasks.includes(task))reject();
    // Bound at planning: the start and every case verify the same index.
    const fingerprint=knowledgeModes.includes(textMode)?await knowledge.fingerprint():undefined;
    const plan=JSON.parse(JSON.stringify(data.plan.map(item=>({...item,templateDigest:digest,textMode,...(fingerprint?{knowledge:fingerprint}:{})}))));
    if(textMode==="experimental")validateExperimentalPlan(plan);
    else if(simulationTasks.includes(task))validateStandardSimulationPlan(plan);else validateTextPlan(plan);
    return repository.create({...data,plan});
  }},authorize,loadConfiguration,localBaseUrl,casesOf:task=>casesFor(task,textMode),experimentalOnly:textMode==="experimental",standardSimulationOnly:textMode!=="experimental",
    executionTasks:textMode==="experimental"?["operations"]:[...standardTextTasks,...simulationTasks],loadSummaryOverrides,numBatch:CONFIG.llmNumBatch||512});
  // Active custom cases of one text task (3.5). Ids are resolved by Core,
  // never accepted from the client; Prüfpaket stays excluded for them.
  const customPlanner=createConfiguredRunPlanner({repository:{...repository,async create(data){
    const digest=templateDigest(await loadTemplates());
    const plan=JSON.parse(JSON.stringify(data.plan.map(item=>({...item,templateDigest:digest,textMode:"custom"}))));
    validateCustomTextPlan(plan);
    await verifyCustomTextPlan(plan,repository);
    return repository.create({...data,plan});
  }},authorize,loadConfiguration,localBaseUrl,executionTasks:textTasks,loadSummaryOverrides,numBatch:CONFIG.llmNumBatch||512});
  // Meldezettel-Scan: all active approved field crops (import or panel).
  // The real images stay in Config; the plan only binds their checksums.
  const scanPlanner=createConfiguredRunPlanner({repository:{...repository,async create(data){
    const plan=JSON.parse(JSON.stringify(data.plan.map(item=>({...item,textMode:"scan"}))));
    validateScanPlan(plan);
    await verifyCustomTextPlan(plan,repository);
    return repository.create({...data,plan});
  }},authorize,loadConfiguration,localBaseUrl,executionTasks:["scan"],numBatch:CONFIG.llmNumBatch||512});
  // ScenarioPack as one continuous course; separate from the 21 cases.
  const coursePlanner=createConfiguredRunPlanner({repository:{...repository,create(data){
    const plan=JSON.parse(JSON.stringify(data.plan.map(item=>({...item,textMode:"pack-course"}))));
    validateSequence(plan,PACK_COURSE_STEPS,packCourseTime);
    return repository.create({...data,plan});
  }},authorize,loadConfiguration,localBaseUrl,executionTasks:["operations"],loadLongCases:loadPackCourse,numBatch:CONFIG.llmNumBatch||512});
  const reject=()=>{throw new BenchmarkFailure("PLAN_INVALID","Nur vollständige Hochwasserübungen, ScenarioPack und unterstützte Standardläufe sind zulässig",{status:409});};
  // Validate the actual plan under the runner's lease, including resume.
  // Never start or change the status of an unrelated queued job.
  function validateSequence(plan,total,timeOf){
    if(!plan.length||plan.length%total)reject();
    for(const [index,item] of plan.entries()){
      if(!item?.sequence||!item.model?.profile?.id||!item.model.taskConfigId||item.index!==index||item.textMode!==plan[0].textMode||
        item.sequence.startIndex!==index-index%total||item.sequence.step!==index%total)reject();
      if(index%total===0){
        if(!/^[a-f0-9]{64}$/i.test(item.model.serverFingerprint??"")||!item.model.ollamaVersion||
           !/^[a-f0-9]{64}$/i.test(item.model.taskConfigId))reject();
        validatePlannedProfile("operations",item.model.profile);
      }else if(!isDeepStrictEqual(item.model,plan[index-index%total].model))reject();
      timeOf({item,fixture:item.fixture});
    }
  }
  function validateOriginal(run){
    if(!Array.isArray(run?.plan)||!run.plan.length||run.plan.length>10000)reject();
    if(run.plan[0]?.textMode==="experimental"){
      validateExperimentalPlan(run.plan);
      return run;
    }
    if(run.plan[0]?.textMode==="scan"){
      validateScanPlan(run.plan);
      return run;
    }
    if(run.plan[0]?.textMode==="custom"){
      validateCustomTextPlan(run.plan);
      return run;
    }
    if(standardTextTasks.includes(run.plan[0]?.fixture?.task)){
      validateTextPlan(run.plan);
      return run;
    }
    if(["quick","full"].includes(run.plan[0]?.textMode)&&simulationTasks.includes(run.plan[0]?.fixture?.task)){
      validateStandardSimulationPlan(run.plan);
      return run;
    }
    if(run.plan[0]?.textMode==="pack-course"){
      validateSequence(run.plan,PACK_COURSE_STEPS,packCourseTime);
      return run;
    }
    validateSequence(run.plan,100,exerciseTime);
    return run;
  }
  const guardedRepository={...repository,async load(id){
    const run=await repository.load(id);
    if(isOutdatedRun(run))throw new BenchmarkFailure("CATALOG_OUTDATED",CATALOG_OUTDATED,{status:409});
    if(run?.plan?.[0]?.retryOf!==undefined){
      await validateRetry(repository,run.plan,validateOriginal);
      await verifyCustomTextPlan(run.plan,repository);
      return run;
    }
    validateOriginal(run);
    await verifyCustomTextPlan(run.plan,repository);
    return run;
  }};
  return createBenchmarkManager({repository:guardedRepository,maintenance,authorize,report,
    planner:{prepare(args){
      const request=args.request;
      if(request?.retryOf!==undefined)return prepareRetry({repository,authorize,actor:args.actor,request,validateOriginal});
      if(["full","quick"].includes(request?.mode)&&request.tasks?.length===1&&[...standardTextTasks,...simulationTasks].includes(request.tasks[0])&&
        request.includeStandard!==false&&request.customCaseIds===undefined)return standardPlanner(request.mode).prepare(args);
      if([...knowledgeModes,...operationalModes].includes(request?.mode)){
        const allowed=knowledgeModes.includes(request.mode)?["chat","situation-question"]:["situation-question"];
        if(request.tasks?.length!==1||!allowed.includes(request.tasks[0])||request.customCaseIds!==undefined||request.includeStandard===false)reject();
        return standardPlanner(request.mode).prepare({...args,request:{...request,mode:request.mode.split("-")[1]}});
      }
      if(request?.mode==="pack-course")return coursePlanner.prepare({...args,request:{...request,mode:"long"}});
      if(request?.mode==="experimental")return standardPlanner("experimental").prepare({...args,request:{...request,mode:"full"}});
      if(request?.mode==="scan"){
        const {mode,...rest}=request;
        if(rest.tasks?.length!==1||rest.tasks[0]!=="scan"||rest.customCaseIds!==undefined||rest.includeStandard!==undefined)reject();
        return (async()=>{
          const ids=(await repository.listCustomCases()).filter(row=>row.enabled===true&&isRunnableScanCase(row.definition)).map(row=>row.id);
          if(!ids.length)throw Object.assign(Error("Keine aktiven Meldezettel-Referenzen. Zuerst Meldezettel importieren."),{status:409});
          if(ids.length>500)throw Object.assign(Error("Höchstens 500 aktive Meldezettel-Referenzen je Lauf. Nicht benötigte deaktivieren."),{status:409});
          return scanPlanner.prepare({...args,request:{...rest,mode:"full",includeStandard:false,customCaseIds:ids}});
        })();
      }
      if(request?.mode==="custom"){
        const {mode,...rest}=request;
        if(rest.tasks?.length!==1||!textTasks.includes(rest.tasks[0])||rest.customCaseIds!==undefined||rest.includeStandard!==undefined)reject();
        return (async()=>{
          // A test context is only defined for simulation/scan cases; text
          // tasks run without one, so such cases are left out (Codex review).
          const ids=(await repository.listCustomCases()).filter(row=>row.enabled===true&&row.definition?.task===rest.tasks[0]&&
            isCustomTextCase(row.definition)).map(row=>row.id);
          if(!ids.length)throw Object.assign(Error("Keine aktiven eigenen Testfälle ohne Testkontext für diese Aufgabe"),{status:409});
          return customPlanner.prepare({...args,request:{...rest,mode:"full",includeStandard:false,customCaseIds:ids}});
        })();
      }
      if(request?.mode!=="long")reject();
      return planner.prepare(args);
    }},
    createAdapter(){
      // Each request checks current ESAS settings against the persisted plan.
      const snapshot=async()=>normalizeTaskConfig(await loadConfiguration());
      const provider=createExerciseProvider({probe,resolveScope,loadTemplates,readBehavior,
        loadTaskConfig:async task=>selectTaskConfig(await snapshot(),task)});
      const course=createPackCourseProvider({probe,resolveScope,loadTemplates,readBehavior,
        loadTaskConfig:async task=>selectTaskConfig(await snapshot(),task)});
      const sequences={
        prepareSequenceCase:args=>(isPackCourse(args.item)?course:provider).prepareSequenceCase(args),
        advanceSequenceContext:args=>(isPackCourse(args.item)?course:provider).advanceSequenceContext(args),
        applySimulationProbe:args=>(args.phase==="experimental"?course:provider).applySimulationProbe(args)};
      const prepareCase=createTextProvider({loadTemplates,loadSummaryOverrides,knowledge,
        loadTaskConfig:async task=>selectTaskConfig(await snapshot(),task)});
      // Fixed independent protocol exercises, never the active scenario pack.
      const experimentalProvider=typeof probe.capture==="function"&&createExperimentalProvider({probe,resolveScope,loadTemplates,
        loadLimits:async()=>({min:1,max:1}),loadTaskConfig:async task=>selectTaskConfig(await snapshot(),task)});
      const standardSimulationProvider=typeof probe.capture==="function"?createStandardSimulationProvider({probe,resolveScope,loadTemplates,
        loadTaskConfig:async task=>selectTaskConfig(await snapshot(),task)}):undefined;
      const loadScan=typeof repository.loadCustomCase==="function"?createReviewedScanLoader({repository}):undefined;
      const adapter=createBenchmarkProcessAdapter({...sequences,loadScan,loadTaskConfig:async task=>selectTaskConfig(await snapshot(),task),experimentalProvider,standardSimulationProvider,prepareCase,
        async verifyCompleted({plan,signal}){
          const expected=plan[0]?.knowledge;
          if(expected!==undefined)await knowledge.verify({expected,signal});
        },resolveServerUrl:async serverId=>{
        if(serverId==="local")return localBaseUrl;
        const url=resolveLlmServerUrl(await snapshot(),serverId);
        if(!url)throw new BenchmarkFailure("SERVER_CHANGED","Konfigurierter Modellserver fehlt");
        return url;
      }});
      let embedding=null; // fingerprint of a run with knowledge base
      return {...adapter,
        execute(item,options){embedding=item?.knowledge??embedding;return adapter.execute(item,options);},
        async cleanup(options){
          await adapter.cleanup(options);
          if(!embedding)return;
          await options.lease.assertExclusive();
          await knowledge.release({expected:embedding});
        }};
    }
  });
}
