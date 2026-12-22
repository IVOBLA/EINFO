// Derive a single change from the stored plan. No model options from HTTP.
import {compareRun} from "./runComparison.mjs";
import {validateTextPlan,templateDigest,isFullTextMode} from "./textProvider.mjs";
import {resolvePlannedProfile,taskConfigurationFingerprint,profileFingerprint} from "./profiles.mjs";
import {applyTaskUpdates,normalizeTaskConfig,selectTaskConfig,optionsForThinking} from "../../server/utils/llmTaskConfig.mjs";
import {buildModelRequestOptions} from "../../chatbot/server/model_request.js";
import {cleanAiAnalysisConfig} from "../../server/utils/aiAnalysisConfig.mjs";
import {isRemoteOllamaModel,assertBenchmarkModelCapabilities,createOllamaAdapter} from "./ollama.mjs";
import {CONFIG} from "../../chatbot/server/config.js";
import {CATALOG_VERSION} from "./catalog.mjs";
const conflict=message=>Object.assign(Error(message),{status:409});
const keys={temperature:"temperature",num_ctx:"numCtx",num_predict:"maxTokens",num_gpu:"numGpu",top_p:"topP",top_k:"topK",repeat_penalty:"repeatPenalty"};
const tag=name=>name.lastIndexOf(":")>name.lastIndexOf("/")?name:name+":latest";
const hash=value=>profileFingerprint("adoption",value);
export function selectWinner(run,rows,index){
  if(run?.status!=="completed"||run.catalog_version!==CATALOG_VERSION||!isFullTextMode(run.plan?.[0]?.textMode)||
     run.plan.some(item=>item.retryOf!==undefined))throw conflict("Aktueller vollständiger Standardlauf erforderlich");
  validateTextPlan(run.plan);
  const groups=compareRun(run,rows),group=groups[index];
  if(!group?.reviewEligible||groups.some(g=>g.reviewEligible&&g.meanScore===group.meanScore&&
    g.fullScores===group.fullScores&&g.deltaMs!=null&&g.deltaMs<group.deltaMs))
    throw conflict("Qualitätskriterien für dieses Profil nicht erfüllt");
  const matches=g=>run.plan.filter(i=>i.model.name===g.modelName&&i.model.serverId===g.serverId&&i.model.profile.id===g.profileId);
  const candidates=matches(group),references=matches(groups.find(g=>g.reference));
  for(const item of [...candidates,...references]){
    const r=rows[item.index].result;
    if(r.promptVersion!==item.templateDigest||r.evaluation?.manualReviewRequired!==false||
       !Number.isInteger(r.evaluation.score)||rows[item.index].reviewRevision<1||!Number.isSafeInteger(rows[item.index].reviewRevision))
      throw conflict("Vollständige Fachprüfung und identische Vorlagen erforderlich");
  }
  return {runId:run.id,task:group.task,model:candidates[0].model,reference:references[0].model,
    templates:run.plan[0].templateDigest,deltaMs:group.deltaMs,proof:hash({groups,revisions:rows.map(r=>r.reviewRevision??0)})};
}
export async function verifyModels(choice,raw,localBaseUrl,createClient=baseUrl=>createOllamaAdapter({baseUrl,timeoutMs:10000})){
  const config=normalizeTaskConfig(raw);
  for(const m of [choice.reference,choice.model]){
    const url=m.serverId==="local"?localBaseUrl:config.servers.find(s=>s.id===m.serverId)?.baseUrl;
    if(!url)throw conflict("Modellserver fehlt");
    const client=createClient(url);
    if(client.serverFingerprint!==m.serverFingerprint)throw conflict("Modellserver geändert");
    const details=await client.describeModel(m.name);
    const inventory=await client.inventory();
    const found=inventory.models.filter(v=>v.name===m.name);
    if(inventory.version!==m.ollamaVersion||found.length!==1||found[0].digest!==m.digest||
      isRemoteOllamaModel(m.name,found[0])||isRemoteOllamaModel(m.name,details))throw conflict("Modellidentität nicht bestätigt");
    assertBenchmarkModelCapabilities(choice.task,details,m.profile.think);
  }
  return hash(raw);
}
function effective(data,task){
  const config=normalizeTaskConfig(data.llmTasks);
  if(config.globalModelOverride)throw conflict("Globale Modellvorgabe aktiv");
  const current=selectTaskConfig(config,task);
  const summary=task==="summarization"?cleanAiAnalysisConfig(data.aiAnalysis).llmSummarization:null;
  const overrides=summary?{model:summary.model,temperature:summary.temperature,maxTokens:summary.maxTokens,timeout:summary.timeout}:null;
  const options=buildModelRequestOptions(current,{...overrides,seed:12345},CONFIG.llmNumBatch||512);
  return {model:overrides?.model??current.model,server:current.server,think:current.think,options,
    fingerprint:taskConfigurationFingerprint(task,current,overrides)};
}
export function profileDecision({data,backup,task,choice,verified}){
  if(!["chat","summarization"].includes(task))throw conflict("Aufgabe nicht unterstützt");
  const before=effective(data,task);
  const raw=data.llmTasks.tasks[task];
  const snapshot={task:raw??null,...(task==="summarization"?{summary:data.aiAnalysis.llmSummarization}:{})};
  let replacement,summary,runId;
  if(choice){
    const {model:m,reference:base}=choice;
    if(backup)throw conflict("Vorherige Übernahme zuerst zurücknehmen");
    if(choice.task!==task||verified!==hash(data.llmTasks)||before.fingerprint!==m.taskConfigId||before.fingerprint!==base.taskConfigId||
       templateDigest(data.promptTemplates)!==choice.templates||tag(before.model)!==tag(base.name)||before.server!==base.serverId)
      throw conflict("Ausgangskonfiguration oder Vorlagen geändert");
    resolvePlannedProfile(task,before.options,base.profile);
    const {options,think}=resolvePlannedProfile(task,before.options,m.profile);
    const updates={server:m.serverId,model:m.name,think};
    for(const [key,field] of Object.entries(keys))if(options[key]!==before.options[key])updates[field]=options[key]??null;
    if(task==="summarization"){
      summary={...snapshot.summary,model:m.name,temperature:options.temperature,maxTokens:options.num_predict};
      delete updates.model;delete updates.temperature;delete updates.maxTokens;
    }
    const validated=applyTaskUpdates(data.llmTasks,task,updates).tasks[task];
    replacement={...raw,...Object.fromEntries(Object.keys(updates).map(k=>[k,validated[k]]))};
    runId=choice.runId;
  }else{
    if(!backup?.previous||backup.after!==before.fingerprint||backup.snapshot!==hash(snapshot))
      throw conflict("Keine passende Sicherung oder zwischenzeitliche Bearbeitung");
    replacement=backup.previous.task;summary=backup.previous.summary;runId=backup.runId;
  }
  const tasks={...data.llmTasks.tasks,[task]:replacement};
  if(replacement===null)delete tasks[task];
  const next={llmTasks:{...data.llmTasks,tasks},...(task==="summarization"?{aiAnalysis:{...data.aiAnalysis,llmSummarization:summary}}:{})};
  const after=effective(next,task);
  if(choice&&profileFingerprint(task,optionsForThinking(after.options,after.think),after.think)!==choice.model.profile.id)
    throw conflict("Wirksame Parameter stimmen nicht mit dem Test überein");
  if(!choice&&after.fingerprint!==backup.before)throw conflict("Ursprüngliche Konfiguration nicht mehr gültig");
  const display=v=>({model:v.model,server:v.server,think:v.think,...Object.fromEntries(Object.entries(keys).map(([k,f])=>[f,v.options[k]??null]))});
  const preview={task,runId,rollback:!choice,before:display(before),after:display(after),deltaMs:choice?.deltaMs??null};
  return {next,preview:{...preview,confirmation:hash({preview,snapshot,backup:backup??null,choice:choice??null})},
    backup:choice?{runId,previous:snapshot,before:before.fingerprint,after:after.fingerprint,snapshot:hash({task:replacement,...(summary?{summary}:{})})}:null};
}
export async function changeProfile({repository,actor,request,localBaseUrl,loadConfiguration,assertAllowed,authorize}){
  const {task,runId:id,index,rollback,confirmation,confirmed}=request??{};
  if(!["chat","summarization"].includes(task)||typeof rollback!=="boolean"||
    (rollback?id!==undefined||index!==undefined:
      typeof id!=="string"||!(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/).test(id)||!Number.isSafeInteger(index)||index<0||index>=128)||
    (confirmation===undefined?confirmed!==undefined:confirmed!==true||typeof confirmation!=="string"||!/^[a-f0-9]{64}$/.test(confirmation))||
    Object.keys(request).some(k=>!["task","runId","index","rollback","confirmation","confirmed"].includes(k)))
    throw Object.assign(Error("Ungültige Profilanfrage"),{status:400});
  assertAllowed();
  let verified,original;
  if(id){
    original=selectWinner(await repository.load(id),await repository.comparisonRows(id),index);
    verified=await verifyModels(original,await loadConfiguration(),localBaseUrl);
  }
  if(await authorize(actor)!==true)throw Object.assign(Error("Administratorrechte erforderlich"),{status:403});
  return repository.profileTransaction({id,actor,task,confirmation,assertAllowed,decide({run,rows,data,backup}){
    const choice=id?selectWinner(run,rows,index):null;
    if(id&&hash(choice)!==hash(original))throw conflict("Fachprüfung oder Lauf geändert");
    return profileDecision({task,data,backup,choice,verified});
  }});
}
