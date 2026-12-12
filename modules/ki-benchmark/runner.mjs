// The runner never owns ESAS data. Its injected repository and guarded adapter
// must provide durable exclusive execution and atomic result checkpoints.
import { performance } from "node:perf_hooks";

export function buildExecutionPlan({cases,models,mode="full",repetitions=1}){
  if(!["quick","full","long"].includes(mode)||!Number.isSafeInteger(repetitions)||repetitions<1||repetitions>100)
    throw new Error("Ungültige Benchmarkparameter");
  if(!Array.isArray(cases)||!cases.length||!Array.isArray(models)||!models.length)throw new Error("Keine Testfälle oder Modelle");
  const distinct=new Set(cases.map(item=>item.id));
  if(distinct.size!==cases.length||cases.some(item=>!item.id||!item.task))throw new Error("Uneindeutige Testfall-ID");
  const selected=mode==="quick"?cases.filter((item,index)=>cases.slice(0,index).filter(x=>x.task===item.task).length<10):cases;
  if(mode==="long"&&(selected.length<100||selected.some(c=>c.task!=="operations")))throw new Error("Langzeittest benötigt mindestens 100 Simulationsschritte");
  const plan=[];
  for(const model of models){
    if(!model.digest||!model.serverId||!model.name)throw new Error("Modellidentität unvollständig");
    for(let repetition=0;repetition<repetitions;repetition++)
      for(const fixture of selected)if(!model.tasks||model.tasks.includes(fixture.task))
        plan.push({model:structuredClone(model),fixture:structuredClone(fixture),repetition,index:plan.length});
  }
  if(!plan.length)throw new Error("Keine kompatiblen Modell-/Testkombinationen");
  return plan;
}

export async function executeBenchmark({runId,repository,guard,adapter,signal,pauseRequested=()=>false}){
  if(signal?.aborted)throw signal.reason??new Error("Abgebrochen");
  const lease=await guard.acquire(runId);
  let clean=false, startedRun=false, finalStatusSaved=false, startAttempted=false, startRejected=false;
  try{
    const run=await repository.load(runId);
    if(!run||!Array.isArray(run.plan)||!Number.isSafeInteger(run.nextIndex)||run.nextIndex<0||run.nextIndex>run.plan.length)throw new Error("Benchmarklauf fehlt oder ist inkonsistent");
    if(!["queued","paused"].includes(run.status))throw new Error("Benchmarklauf nicht startbar");
    startAttempted=true;
    try{
      await repository.start(runId);
    }catch(error){
      // Only a confirmed no-op from the repository permits normal release.
      startRejected=error?.code==="BENCHMARK_START_REJECTED";
      throw error;
    }
    startedRun=true;
    let nextIndex=run.nextIndex;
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
      const result=await adapter.execute(item,{signal,lease});
      await lease.assertExclusive();
      await repository.checkpoint(runId,index,{...result,durationMs:performance.now()-started});
    }
    if(signal?.aborted)throw signal.reason??new Error("Abgebrochen");
    await adapter.cleanup({lease});
    clean=true;
    if(signal?.aborted)throw signal.reason??new Error("Abgebrochen");
    const status=nextIndex===run.plan.length?"completed":"paused";
    await repository.finish(runId,status);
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
    try{
      if(!clean)await adapter.cleanup({lease});
      clean=true;
      if(startedRun){
        await repository.finish(runId,signal?.aborted?"aborted":"failed");
        finalStatusSaved=true;
      }
    }catch(cleanupError){
      clean=false;
      await repository.markRecovery(runId,String(cleanupError));
    }
    throw error;
  }finally{
    // Do not release an exclusive lock when the integrity of test data is unknown.
    if(clean&&finalStatusSaved)await lease.release();
    else lease.requireRecovery?.();
  }
}
