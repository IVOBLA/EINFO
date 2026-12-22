// Optional benchmark orchestration. The Core owns the exclusive lease, and its
// admission checks remain authoritative. No production service is started here.
import {BenchmarkFailure,runFailureCode,failureMessage,failureView} from "./failureCatalog.mjs";
import {executeBenchmark} from "./runner.mjs";
const conflict=(message,code="PLAN_INVALID")=>new BenchmarkFailure(code,message,{status:409});
const rejected=()=>Object.assign(Error("Administratorrechte erforderlich"),{status:403});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createBenchmarkManager({repository,maintenance,createAdapter,authorize,planner,report=()=>{}}){
  if(typeof authorize!=="function"||typeof createAdapter!=="function"||typeof maintenance?.acquire!=="function"||typeof maintenance?.status!=="function")
    throw TypeError("Benchmark-Manager nicht vollständig konfiguriert");
  let active=null,last=null,preparing=false;
  const requireAdmin=async actor=>{if(await authorize(actor)!==true)throw rejected();};
  const publicStatus=job=>job?{runId:job.runId,phase:job.phase,nextIndex:job.nextIndex,...failureView(job.failure?.code),failedAt:job.failure?.at??null,
    total:job.total??null,currentCaseId:job.currentCaseId??null,currentTask:job.currentTask??null,
    currentModel:job.currentModel??null,currentServerId:job.currentServerId??null,
    estimatedRemainingMs:job.estimatedRemainingMs??null,timingSamples:job.timingSamples??0}:null;
  const guardFor=job=>({
    async acquire(runId){
      const lease=await maintenance.acquire({id:runId,purpose:"ki-benchmark",actor:job.actor});
      try{
        if((await repository.settings())?.enabled!==true)throw conflict("Benchmark-Modul nicht aktiviert","EXECUTION_DISABLED");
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
    if((await repository.settings())?.enabled!==true)throw conflict("Benchmark-Modul nicht aktiviert","EXECUTION_DISABLED");
    if(active||preparing)throw conflict("Benchmarklauf oder Laufplanung bereits aktiv");
    const job={runId,actor,phase:"starting",nextIndex:null,controller:new AbortController(),pause:false,failure:null};
    active=job;
    // Do not await execution in the HTTP request. The job remains owned until
    // the runner has completed cleanup, persisted state and released its lease.
    job.done=(async()=>{
      try{
        const adapter=await createAdapter({runId});
        const result=await executeBenchmark({
          runId,repository,guard:guardFor(job),adapter,signal:job.controller.signal,
          onFailure:failure=>{job.failure=failure;},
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
        // Only the catalog code leaves this process part. The message may hold
        // model output or connection details and goes to the server log only.
        job.failure={code:runFailureCode(error,{aborted:job.controller.signal.aborted}),error,...job.failure,at:new Date().toISOString()};
        report({runId,code:job.failure.code,phase:job.phase,caseIndex:job.nextIndex,caseId:job.currentCaseId,task:job.currentTask,
          model:job.currentModel,serverId:job.currentServerId,message:failureMessage(job.failure.error)});
        // A run refused before its start stays planned; keep the reason with it.
        if(job.phase==="failed")await repository.recordRefusal?.(runId,job.failure.code)?.catch?.(()=>{});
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
