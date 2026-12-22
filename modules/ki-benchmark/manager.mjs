// Optional benchmark orchestration. The Core owns the exclusive lease, and its
// admission checks remain authoritative. No production service is started here.
import {executeBenchmark} from "./runner.mjs";
const conflict=message=>Object.assign(Error(message),{status:409});
const rejected=()=>Object.assign(Error("Administratorrechte erforderlich"),{status:403});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createBenchmarkManager({repository,maintenance,createAdapter,authorize,planner}){
  if(typeof authorize!=="function"||typeof createAdapter!=="function"||typeof maintenance?.acquire!=="function"||typeof maintenance?.status!=="function")
    throw TypeError("Benchmark-Manager nicht vollständig konfiguriert");
  let active=null,last=null,preparing=false;
  const requireAdmin=async actor=>{if(await authorize(actor)!==true)throw rejected();};
  const publicStatus=job=>job?{runId:job.runId,phase:job.phase,nextIndex:job.nextIndex,error:job.error??null,errorPublic:job.errorPublic===true,errorKind:job.errorKind??null,
    total:job.total??null,currentCaseId:job.currentCaseId??null,currentTask:job.currentTask??null,
    currentModel:job.currentModel??null,currentServerId:job.currentServerId??null,
    estimatedRemainingMs:job.estimatedRemainingMs??null,timingSamples:job.timingSamples??0}:null;
  const guardFor=job=>({
    async acquire(runId){
      const lease=await maintenance.acquire({id:runId,purpose:"ki-benchmark",actor:job.actor});
      try{
        if((await repository.settings())?.enabled!==true)throw conflict("Benchmark-Modul nicht aktiviert");
        await lease.assertExclusive();
        return lease;
      }catch(error){
        // No benchmark action has been executed. The Core decides whether the
        // lease can be released or requires verified recovery.
        await lease.release();
        throw error;
      }
    }
  });
  async function prepare({actor,request,signal}){
    await requireAdmin(actor);
    if(typeof planner?.prepare!=="function")throw conflict("Benchmark-Laufplanung nicht verfügbar");
    if(active||preparing)throw conflict("Benchmarklauf oder Laufplanung bereits aktiv");
    preparing=true;
    try{return await planner.prepare({actor,request,signal});}
    finally{preparing=false;}
  }
  async function start({runId,actor}){
    await requireAdmin(actor);
    if(typeof runId!=="string"||!uuid.test(runId))throw TypeError("Ungültige Benchmarklauf-ID");
    if((await repository.settings())?.enabled!==true)throw conflict("Benchmark-Modul nicht aktiviert");
    if(active||preparing)throw conflict("Benchmarklauf oder Laufplanung bereits aktiv");
    const job={runId,actor,phase:"starting",nextIndex:null,controller:new AbortController(),pause:false,error:null};
    active=job;
    // Do not await execution in the HTTP request. The job remains owned until
    // the runner has completed cleanup, persisted state and released its lease.
    job.done=(async()=>{
      try{
        const adapter=await createAdapter({runId});
        const result=await executeBenchmark({
          runId,repository,guard:guardFor(job),adapter,signal:job.controller.signal,
          onProgress:progress=>{
            Object.assign(job,progress);
            if(progress.nextIndex===progress.total&&!job.controller.signal.aborted)job.phase="cleaning";
          },
          pauseRequested:({nextIndex})=>{
            job.nextIndex=nextIndex;
            job.phase=job.controller.signal.aborted?"aborting":job.pause?"pausing":"running";
            return job.pause;
          }
        });
        job.phase=result.status;
        job.nextIndex=result.nextIndex;
      }catch(error){
        // A failed release/uncertain persistence is not an ordinary abort.
        const held=maintenance.status();
        job.phase=held?.id===runId?"recovery":job.controller.signal.aborted?"aborted":"failed";
        job.error=String(error?.message??"Benchmarklauf fehlgeschlagen");
        // Only deliberate refusals carry a status; anything else may contain
        // model output or connection details and stays internal.
        job.errorPublic=[403,409,423].includes(error?.status);
        job.errorKind=String(error?.code??error?.name??"Error").slice(0,80);
      }finally{
        job.currentCaseId=job.currentModel=job.currentServerId=job.currentTask=null;
        if(!["completed","paused"].includes(job.phase))job.estimatedRemainingMs=null;
        last=publicStatus(job);
        if(active===job)active=null;
      }
      return last;
    })();
    return {runId,phase:"accepted"};
  }
  async function control({runId,actor,action}){
    const job=active;
    await requireAdmin(actor);
    if(!job||job!==active||job.runId!==runId)throw conflict("Benchmarklauf nicht aktiv");
    if(action==="pause"){
      if(job.phase==="cleaning")throw conflict("Bereinigung bereits aktiv");
      if(job.controller.signal.aborted)throw conflict("Abbruch läuft bereits");
      job.pause=true;job.phase="pausing";
    }else if(action==="abort"){
      job.phase="aborting";
      job.controller.abort(Error("Benchmarklauf kontrolliert abgebrochen"));
    }else throw TypeError("Unbekannte Benchmarksteuerung");
    return publicStatus(job);
  }
  return Object.freeze({
    prepare,start,
    pause:args=>control({...args,action:"pause"}),
    abort:args=>control({...args,action:"abort"}),
    async status(actor){await requireAdmin(actor);return {active:publicStatus(active),last:last?{...last}:null};},
    // Internal shutdown/test hook: no control privileges are exposed here.
    async settle(){const job=active;const result=job?await job.done:last;return result?{...result}:null;}
  });
}
