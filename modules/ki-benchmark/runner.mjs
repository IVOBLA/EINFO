// The runner never owns ESAS data. Its injected repository and guarded adapter
// must provide durable exclusive execution and atomic result checkpoints.
import {BenchmarkFailure,runFailureCode} from "./failureCatalog.mjs";
import { performance } from "node:perf_hooks";
import {verifyReviewedOcrReference} from "./ocrFixtures.mjs";
import {validatePlannedProfile} from "./profiles.mjs";

// Hochwasserübung: at least 100 steps. ScenarioPack course: fixed 36 ticks.
export const sequenceMinimum=item=>item?.fixture?.context?.course===true?36:100;
export function buildExecutionPlan({cases,models,mode="full",repetitions=1}){
  if(!["quick","full","long"].includes(mode)||!Number.isSafeInteger(repetitions)||repetitions<1||repetitions>100)
    throw new Error("Ungültige Benchmarkparameter");
  if(!Array.isArray(cases)||!cases.length||!Array.isArray(models)||!models.length)throw new Error("Keine Testfälle oder Modelle");
  const distinct=new Set(cases.map(item=>item.id));
  if(distinct.size!==cases.length||cases.some(item=>!item.id||!item.task))throw new Error("Uneindeutige Testfall-ID");
  const counts=new Map();
  const selected=mode==="quick"?cases.filter(item=>{
    const count=counts.get(item.task)??0;counts.set(item.task,count+1);return count<10;
  }):cases;
  const minimum=sequenceMinimum({fixture:selected[0]});
  if(mode==="long"&&(selected.length<minimum||selected.some(c=>c.task!=="operations")))throw new Error(`Langzeittest benötigt mindestens ${minimum} Simulationsschritte`);
  const plan=[],modelIdentities=new Set(),modelProfileModes=new Map(),profileBaselines=new Map(),implicitTasks=new Set();
  for(const model of models){
    if(!model||!["digest","serverId","name"].every(key=>typeof model[key]==="string"&&model[key].trim()))
      throw new Error("Modellidentität unvollständig");
    const physicalIdentity=JSON.stringify([model.serverId,model.name,model.digest]);
    const profiled=model.profile!==undefined;
    if(profiled){
      validatePlannedProfile(model.profile?.task,model.profile);
      if(!Array.isArray(model.tasks)||model.tasks.length!==1||model.tasks[0]!==model.profile.task)
        throw Error("Parameterprofil muss genau einer kompatiblen Aufgabenart zugeordnet sein");
      const baselineKey=JSON.stringify([physicalIdentity,model.profile.task]);
      if(profileBaselines.has(baselineKey)&&profileBaselines.get(baselineKey)!==model.profile.baselineId)
        throw Error("Parameterprofile benötigen dieselbe Basiskonfiguration");
      profileBaselines.set(baselineKey,model.profile.baselineId);
    }
    if(model.tasks!==undefined&&(!Array.isArray(model.tasks)||model.tasks.some(task=>typeof task!=="string"||!task.trim())))
      throw Error("Ungültige Modell-Aufgabenarten");
    const modelTasks=model.tasks??[...new Set(selected.map(fixture=>fixture.task))];
    for(const task of modelTasks){
      const key=JSON.stringify([physicalIdentity,task]);
      if(modelProfileModes.has(key)&&modelProfileModes.get(key)!==profiled)
        throw Error("Implizites Basisprofil und explizite Parameterprofile dürfen je Aufgabenart nicht gemischt werden");
      modelProfileModes.set(key,profiled);
      if(!profiled){
        if(implicitTasks.has(key))throw Error("Doppelte Modellidentität im Testplan");
        implicitTasks.add(key);
      }
    }
    const identity=JSON.stringify([physicalIdentity,model.profile?.id??null,profiled?null:[...modelTasks].sort()]);
    if(modelIdentities.has(identity))throw Error("Doppelte Modellidentität im Testplan");
    modelIdentities.add(identity);
    const compatible=selected.filter(fixture=>!model.tasks||model.tasks.includes(fixture.task));
    if(mode==="long"&&compatible.length<minimum)throw Error("Modell unterstützt keine vollständige Langtestsequenz");
    if(plan.length+compatible.length*repetitions>10000)throw Error("Benchmarklauf überschreitet 10000 Testschritte");
    for(let repetition=0;repetition<repetitions;repetition++){
      const startIndex=plan.length;
      for(const [step,fixture] of compatible.entries()){
        // Scan-image bytes remain in their immutable Config revision or the
        // approved standard corpus; Core stores only the signed reference.
        const {image,...reference}=fixture;
        if(fixture.task==="scan")verifyReviewedOcrReference(fixture);
        plan.push({model:structuredClone(model),fixture:structuredClone(reference),repetition,index:plan.length,
          ...(mode==="long"?{sequence:{startIndex,step,total:compatible.length}}:{})});
      }
    }
  }
  if(!plan.length)throw new Error("Keine kompatiblen Modell-/Testkombinationen");
  return plan;
}

// A long sequence is not 100 unrelated calls. Every step must be bound to
// the previous durable result, including across pause/restart. Until a real
// simulation-context adapter is wired, long execution is rejected.
function validateSequencePlan(plan,adapter,repository){
  if(!plan.some(item=>item.sequence!==undefined))return;
  if(typeof adapter.executeSequenceStep!=="function"||typeof repository.checkpointAt!=="function")
    throw Error("Langzeittest benötigt einen persistenten Simulationskontext-Adapter");
  for(let startIndex=0;startIndex<plan.length;){
    const first=plan[startIndex],total=first.sequence?.total;
    if(!Number.isSafeInteger(total)||total<sequenceMinimum(first)||startIndex+total>plan.length)
      throw new BenchmarkFailure("PLAN_INVALID","Inkonsistente Langzeittest-Sequenz");
    for(let step=0;step<total;step++){
      const item=plan[startIndex+step],sequence=item.sequence;
      if(item.index!==startIndex+step||item.fixture?.task!=="operations"||
        sequence?.startIndex!==startIndex||sequence.step!==step||sequence.total!==total||
        item.repetition!==first.repetition||["name","digest","serverId"].some(k=>item.model?.[k]!==first.model?.[k])||
        item.model?.profile?.id!==first.model?.profile?.id)
        throw new BenchmarkFailure("PLAN_INVALID","Inkonsistente Langzeittest-Sequenz");
    }
    startIndex+=total;
  }
}
export function snapshotSequenceContext(value){
  if(!value||typeof value!=="object"||Array.isArray(value))
    throw new BenchmarkFailure("SEQUENCE_INCONSISTENT","Persistenter Simulationskontext fehlt");
  const encoded=JSON.stringify(value);
  if(Buffer.byteLength(encoded)>1024*1024)throw new BenchmarkFailure("SEQUENCE_INCONSISTENT","Simulationskontext überschreitet 1 MiB");
  return JSON.parse(encoded);
}
async function executeSequenceStep(item,{adapter,repository,runId,signal,lease,firstSequenceTotal}){
  const sequence=item.sequence;
  let previousContext=null,referenceContext=null;
  if(sequence.step===0&&sequence.startIndex>0){
    // All model/profile/repetition sequences in one run must use the
    // original baseline, even if a pause allowed intervening ESAS changes.
    const first=(await repository.checkpointAt(runId,0))?.sequenceCheckpoint;
    if(!first||first.startIndex!==0||first.step!==0||first.total!==firstSequenceTotal)
      throw new BenchmarkFailure("SEQUENCE_INCONSISTENT","Ursprünglicher Simulationsvergleichskontext fehlt oder ist inkonsistent");
    referenceContext=snapshotSequenceContext(first.context);
  }
  if(sequence.step>0){
    const previous=await repository.checkpointAt(runId,item.index-1);
    const checkpoint=previous?.sequenceCheckpoint;
    if(!checkpoint||checkpoint.startIndex!==sequence.startIndex||checkpoint.step!==sequence.step-1||checkpoint.total!==sequence.total)
      throw new BenchmarkFailure("SEQUENCE_INCONSISTENT","Vorheriger Simulationskontext fehlt oder ist inkonsistent");
    previousContext=snapshotSequenceContext(checkpoint.context);
  }
  signal?.throwIfAborted();
  await lease.assertExclusive();
  const next=await adapter.executeSequenceStep(item,{signal,lease,previousContext,referenceContext});
  const context=snapshotSequenceContext(next?.context);
  if(!next.result||typeof next.result!=="object"||Array.isArray(next.result))
    throw Error("Ungültiges Langzeittest-Ergebnis");
  return {...next.result,sequenceCheckpoint:{...sequence,context}};
}

export async function executeBenchmark({runId,repository,guard,adapter,signal,pauseRequested=()=>false,onProgress=()=>{},onFailure=()=>{}}){
  if(signal?.aborted)throw signal.reason??new Error("Abgebrochen");
  const lease=await guard.acquire(runId);
  let clean=false, startedRun=false, finalStatusSaved=false, startAttempted=false, startRejected=false;
  try{
    const run=await repository.load(runId);
    if(!run||!Array.isArray(run.plan)||!Number.isSafeInteger(run.nextIndex)||run.nextIndex<0||run.nextIndex>run.plan.length)throw new BenchmarkFailure("RUN_NOT_STARTABLE","Benchmarklauf fehlt oder ist inkonsistent");
    if(!["queued","paused"].includes(run.status))throw new BenchmarkFailure("RUN_NOT_STARTABLE","Benchmarklauf nicht startbar");
    validateSequencePlan(run.plan,adapter,repository);
    startAttempted=true;
    try{
      await repository.start(runId,lease);
    }catch(error){
      // Only a confirmed no-op from the repository permits normal release.
      startRejected=error?.code==="BENCHMARK_START_REJECTED";
      throw error;
    }
    startedRun=true;
    let nextIndex=run.nextIndex;
    // Use only measured, durable completions in this invocation. Time spent
    // paused or in a previous process must never inflate the estimate.
    let measuredMs=0,samples=0;
    function progress(index,item){
      const remaining=run.plan.length-index;
      onProgress({nextIndex:index,total:run.plan.length,
        currentCaseId:item?.fixture?.id??null,currentTask:item?.fixture?.task??null,
        currentModel:item?.model?.name??null,currentServerId:item?.model?.serverId??null,
        estimatedRemainingMs:remaining===0?0:samples?Math.round(measuredMs/samples*remaining):null,
        timingSamples:samples});
    }
    progress(nextIndex,null);
    for(;nextIndex<run.plan.length;nextIndex++){
      const index=nextIndex;
      if(signal?.aborted)throw signal.reason??new Error("Abgebrochen");
      await lease.assertExclusive();
      // Pause only between completed checkpoints; never interrupt a write test
      // merely to pause. Abort remains a separate cooperative cancellation.
      if(await pauseRequested({runId,nextIndex:index}))break;
      if(signal?.aborted)throw signal.reason??new Error("Abgebrochen");
      await lease.assertExclusive();
      const item=run.plan[index],started=performance.now();
      progress(index,item);
      const result=item.sequence?await executeSequenceStep(item,{adapter,repository,runId,signal,lease,firstSequenceTotal:run.plan[0].sequence.total}):await adapter.execute(item,{signal,lease});
      await lease.assertExclusive();
      await repository.checkpoint(runId,index,{...result,...(item.retryOf?{retryOf:item.retryOf,originalIndex:item.originalIndex}:{}),// The failed attempt and the wait before the repetition are no model time.
        durationMs:performance.now()-started-(result.loadRetryMs??0)},lease);
      measuredMs+=performance.now()-started;
      samples++;
      progress(index+1,null);
    }
    if(signal?.aborted)throw signal.reason??new Error("Abgebrochen");
    // Conditions that must hold for the complete run, e.g. an unchanged
    // knowledge index. Every case checked them before; this closes the end.
    if(nextIndex===run.plan.length&&typeof adapter.verifyCompleted==="function"){
      await lease.assertExclusive();
      await adapter.verifyCompleted({plan:run.plan,signal});
    }
    await adapter.cleanup({lease});
    clean=true;
    if(signal?.aborted)throw signal.reason??new Error("Abgebrochen");
    const status=nextIndex===run.plan.length?"completed":"paused";
    await repository.finish(runId,status,lease);
    finalStatusSaved=true;
    return {status,nextIndex};
  }catch(error){
    // No adapter operation has run. A failed read or confirmed no-op start
    // has not changed benchmark state; an uncertain start must fail closed.
    if(!startedRun){
      clean=!startAttempted||startRejected;
      finalStatusSaved=clean;
      throw error;
    }
    let cleanupError;
    const reason=()=>runFailureCode(error,{aborted:signal?.aborted===true,cleanupError});
    try{
      if(!clean)await adapter.cleanup({lease});
      clean=true;
      // Model cleanup is not proof of Core rollback/application. An
      // uncertain result must keep the durable maintenance marker.
      if(!["EINFO_ROLLBACK_UNCONFIRMED","BENCHMARK_APPLICATION_UNCONFIRMED","BENCHMARK_MODEL_UNCONFIRMED"].includes(error?.code)){
        await repository.finish(runId,signal?.aborted?"aborted":"failed",lease,reason());
        finalStatusSaved=true;
      }
    }catch(failed){
      clean=false;
      cleanupError=failed;
    }
    onFailure({code:reason(),error:cleanupError??error});
    if(!finalStatusSaved){
      // A stale or recovery-required lease must never mutate a replacement
      // run. If this fenced update fails, the marker (not a status string)
      // remains authoritative and recovery is still required.
      try{await repository.markRecovery(runId,reason(),lease);}
      catch{/* Preserve the original failure; finally retains the gate. */}
    }
    throw error;
  }finally{
    // Do not release an exclusive lock when the integrity of test data is unknown.
    if(clean&&finalStatusSaved)await lease.release();
    else lease.requireRecovery?.();
  }
}
