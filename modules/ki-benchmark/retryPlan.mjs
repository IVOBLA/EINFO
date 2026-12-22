import {BenchmarkFailure} from "./failureCatalog.mjs";
import {randomUUID} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {CATALOG_VERSION} from "./catalog.mjs";
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const reject=message=>{throw new BenchmarkFailure("PLAN_INVALID",message,{status:409});};
export async function buildRetryPlan(repository,sourceId,validateOriginal){
  if(typeof sourceId!=="string"||!uuid.test(sourceId))reject("Ursprungslauf fehlt");
  const source=await repository.load(sourceId);
  if(!source||source.id!==sourceId||source.catalog_version!==CATALOG_VERSION||
    !["failed","completed"].includes(source.status)||!Array.isArray(source.plan)||
    source.plan.some(item=>item?.retryOf!==undefined))reject("Nur abgeschlossene oder fehlgeschlagene ursprüngliche Läufe des aktuellen Katalogs sind zulässig");
  validateOriginal(source);
  const rows=await repository.comparisonRows(sourceId);
  if(rows.length!==source.nextIndex||rows.length>source.plan.length||
    source.status==="completed"&&rows.length!==source.plan.length)reject("Fortschritt des Ursprungslaufs ist inkonsistent");
  const failed=new Set();
  for(const [index,row] of rows.entries()){
    const item=source.plan[index],r=row.result,e=r?.evaluation;
    if(row.case_index!==index||r?.caseId!==item.fixture.id||r.task!==item.fixture.task||
       r.catalogVersion!==item.fixture.version||r.repetition!==item.repetition||(item.model.profile?r.profileId!==item.model.profile.id:typeof r.profileId!=="string")||
       r.modelName!==item.model.name||r.modelDigest!==item.model.digest||r.serverId!==item.model.serverId||
       r.ollamaVersion!==item.model.ollamaVersion)reject("Ergebnis passt nicht zum Ursprungslauf");
    if(e?.completed!==true||e.firstSchemaValid===false||e.finalSchemaValid===false||e.applicationRejected===true||
      e.qualityPassed===false||e.invalidApplied>0||e.rolesValid===false||e.contextValid===false||e.factsValid===false)
      failed.add(index);
  }
  // An interrupted model request has no checkpoint. Later unattempted cases
  // are not failures and must not be reported as retried.
  if(source.status==="failed"&&rows.length<source.plan.length)failed.add(rows.length);
  if(!failed.size)reject("Keine fehlgeschlagenen Fälle vorhanden");
  const selected=new Set();
  for(const index of failed){
    const seq=source.plan[index].sequence;
    if(!seq)selected.add(index);
    else for(let step=0;step<seq.total;step++)selected.add(seq.startIndex+step);
  }
  return [...selected].map((originalIndex,index)=>{
    const item=source.plan[originalIndex];
    return {...item,index,retryOf:sourceId,originalIndex,
      ...(item.sequence?{sequence:{...item.sequence,startIndex:index-item.sequence.step}}:{})};
  });
}
export async function prepareRetry({repository,authorize,actor,request,validateOriginal}){
  if(Object.keys(request).length!==1)reject("Fehlerwiederholung übernimmt ausschließlich den ursprünglichen Plan");
  if((await repository.settings())?.enabled!==true)reject("Ausführung nicht freigegeben");
  const plan=await buildRetryPlan(repository,request.retryOf,validateOriginal);
  if(Buffer.byteLength(JSON.stringify(plan))>32*1024*1024)reject("Wiederholungsplan zu groß");
  if(await authorize(actor)!==true||(await repository.settings())?.enabled!==true)reject("Freigabe nicht mehr gültig");
  const id=randomUUID();
  await repository.create({id,actor,plan,catalogVersion:CATALOG_VERSION});
  return {runId:id,retryOf:request.retryOf,status:"queued",total:plan.length,catalogVersion:CATALOG_VERSION};
}
export async function validateRetry(repository,plan,validateOriginal){
  const expected=await buildRetryPlan(repository,plan[0].retryOf,validateOriginal);
  if(!isDeepStrictEqual(expected,plan))reject("Fallauswahl oder Fachprüfung wurde nach der Planung geändert");
}
