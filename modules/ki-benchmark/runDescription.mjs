// Self-describing block of Prüfpaket and JSON export: which test a file
// belongs to and every setting that influences the answers. Taken from the
// stored plan only, so it states what was measured, not today's settings.
import {createHash} from "node:crypto";
import {runKind} from "./runOverview.mjs";
import {isFailureCode,FAILURES} from "./failureCatalog.mjs";

export const RUN_FORMAT="esas-ki-benchmark-lauf";
export const RUN_FORMAT_VERSION=1;
const TASKS={start:"Simulationsstart",operations:"Simulationsschritte",chat:"Stabschat","situation-question":"Lagefragen",analysis:"Lageanalyse",summarization:"Zusammenfassung",scan:"Meldezettel-Scan",rag:"Geo-Suche"};
const special={"operations/long":"Hochwasserübung","operations/experimental":"ScenarioPack","operations/pack-course":"ScenarioPack-Verlauf","scan/scan":"Meldezettel-Scan"};
const modes={quick:"Kurztest",full:"alle Fälle","knowledge-quick":"mit Wissensbasis · Kurztest","knowledge-full":"mit Wissensbasis · alle Fälle","operational-quick":"mit Einsatzdaten · Kurztest","operational-full":"mit Einsatzdaten · alle Fälle",custom:"eigene Fälle"};
// Same titles as the run list in the admin panel (checked by a test).
export function kindTitle(kind){
  const [task,mode]=String(kind??"").split("/");
  return special[kind]??([TASKS[task],modes[mode]].filter(Boolean).join(" · ")||"Lauf");
}
const known=value=>value===undefined?null:value;
const iso=value=>{const date=new Date(value??NaN);return Number.isNaN(date.getTime())?null:date.toISOString();};
export function describeRunFile(run){
  // A stored plan of an older version may lack parts. The export still works.
  const first=run.plan[0],kind=runKind(run),groups=new Map(),cases=new Set(),repetitions=new Set();
  for(const {model:m={},fixture,repetition=0} of run.plan){
    cases.add(fixture.id);repetitions.add(repetition);
    const key=JSON.stringify([m.serverId,m.name,m.digest,m.profile?.id??null]);
    if(!groups.has(key))groups.set(key,{...describeModelVariant(m),steps:0});
    groups.get(key).steps++;
  }
  const models=[...groups.values()],knowledge=first.knowledge;
  return {format:RUN_FORMAT,formatVersion:RUN_FORMAT_VERSION,runId:run.id,
    test:{kind,title:kindTitle(kind),task:first.fixture.task,mode:kind.split("/")[1]??null,cases:cases.size,repetitions:repetitions.size,steps:run.plan.length,
      parameterComparison:models.some(m=>m.profileId!==m.baseProfileId),retryOf:first.retryOf??null},
    status:run.status,recorded:run.nextIndex??null,createdAt:iso(run.created_at),updatedAt:iso(run.updated_at),
    failure:isFailureCode(run.failureCode)?{code:run.failureCode,text:FAILURES[run.failureCode].text}:null,
    catalogVersion:run.catalog_version,templateDigest:first.templateDigest??null,
    // false for runs planned before these details were recorded
    settingsComplete:models.every(m=>m.settings!==null),
    models,
    knowledge:knowledge?{embeddingModel:knowledge.embedding.name,embeddingDigest:knowledge.embedding.digest,embeddingServerId:knowledge.embedding.serverId,
      documents:knowledge.index.documents,chunks:knowledge.index.chunks,indexDigest:knowledge.index.digest,...knowledge.limits,digest:knowledge.digest}:null};
}
function describeModelVariant(m){
  const info=m.info??null;
  return {name:known(m.name),digest:known(m.digest),serverId:known(m.serverId),serverLabel:info?.serverLabel??null,baseline:m.baseline===true,
    profileId:m.profile?.id??null,baseProfileId:m.profile?.baselineId??null,profileLabel:m.profile?.label??null,
    ollamaVersion:known(m.ollamaVersion),timeoutMs:known(m.timeoutMs),taskConfigId:known(m.taskConfigId),
    // Sent with every request. A missing num_gpu means: chosen by Ollama.
    options:m.profile?.options??info?.settings?.options??null,think:m.profile?.think??info?.settings?.think??null,
    // From the model package; valid wherever `options` does not set the value.
    modelDefaults:info?.modelDefaults??null,
    details:info?.details??null,settings:info?.settings??null};
}
const measured=["durationMs","loadMs","totalMs","wallMs","generationMs","ttftMs","promptTokens","outputTokens","tokensPerSecond","warmModel",
  "residentModelBytes","residentVramBytes","residentContextLength"];
export function describeMeasurements(rows){
  return rows.map(({case_index,result:r})=>({index:case_index,...Object.fromEntries(measured.map(key=>[key,r[key]??null]))}));
}
export const descriptionDigest=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");

// Planning: recorded once per model, before anything is started.
export function modelInfo({task,taskConfig,overrides,timeoutMs,serverLabel,installed,described}){
  const c={...taskConfig,...Object.fromEntries(Object.entries(overrides??{}).filter(([,value])=>value!=null))};
  const think=c.think===true&&described.capabilities.includes("thinking");
  return {serverLabel,
    details:{sizeBytes:installed.size??null,quantization:installed.quantization??null,family:described.details?.family??null,
      parameterSize:described.details?.parameterSize??null,capabilities:[...described.capabilities]},
    modelDefaults:described.modelDefaults??null,
    settings:{temperature:known(c.temperature),maxTokens:known(c.maxTokens),numCtx:known(c.numCtx),numGpu:known(c.numGpu),topP:known(c.topP),topK:known(c.topK),
      repeatPenalty:known(c.repeatPenalty),think,timeoutMs,
      ...(["chat","rag","situation-question"].includes(task)?{rag:c.rag??null}:{}),
      // Scan has no profile; these are the options of its request.
      ...(task==="scan"?{options:{temperature:c.temperature??0,num_ctx:c.numCtx,num_predict:c.maxTokens,top_p:c.topP,top_k:c.topK,repeat_penalty:c.repeatPenalty,
        ...(Number.isFinite(c.numGpu)?{num_gpu:c.numGpu}:{})}}:{})}};
}
