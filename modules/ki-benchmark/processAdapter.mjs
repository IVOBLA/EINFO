// On-demand isolated Node worker transport. The Core process owns the
// authoritative lease, prompt/data providers and SQL rollback probe.
// No database configuration, credentials or arbitrary request data are
// passed to the child environment. The child has no SQL client interface.
import {BenchmarkFailure,failureCode,errorData,errorFrom} from "./failureCatalog.mjs";
import {fork} from "node:child_process";
import {fileURLToPath} from "node:url";
import {randomUUID} from "node:crypto";

const failure=(message,code="WORKER_FAILED")=>new BenchmarkFailure(code,message,{code:"BENCHMARK_MODEL_UNCONFIRMED"});
function defaultWorker(){
  const env=Object.fromEntries(["PATH","LANG","LC_ALL","TZ","SYSTEMROOT"].filter(key=>process.env[key]!==undefined).map(key=>[key,process.env[key]]));
  return fork(fileURLToPath(new URL("./workerProcess.mjs",import.meta.url)),[],{
    env,execArgv:[],stdio:["ignore","ignore","ignore","ipc"],serialization:"advanced"
  });
}
export function createBenchmarkProcessAdapter({prepareCase,resolveServerUrl,loadScan,loadTaskConfig,verifyCompleted,
  spawnWorker=defaultWorker,startupTimeoutMs=10000,cancelTimeoutMs=10000,shutdownTimeoutMs=5000,cleanupTimeoutMs=60000}){
  if(typeof prepareCase!=="function"||typeof resolveServerUrl!=="function"||typeof spawnWorker!=="function"||
    ![startupTimeoutMs,cancelTimeoutMs,shutdownTimeoutMs,cleanupTimeoutMs].every(value=>Number.isSafeInteger(value)&&value>0))
    throw TypeError("Benchmark-Worker nicht vollständig konfiguriert");
  let child=null,current=null,dead=null,stopping=false,finished=false,shutdownWait=null,used=false;
  let ready=false,readyWait=null,exited=false,exitWait=null,inFlight=false,cleanupTask=null;
  const failChild=(message,code="WORKER_FAILED")=>{
    dead??=used?failure(message,code):new BenchmarkFailure(code,message);
    readyWait?.reject(dead);
    if(current)current.settle(dead);
    shutdownWait?.reject(dead);
  };
  function send(message){
    if(!child?.connected)throw failure("Benchmark-Worker nicht verbunden");
    child.send(message,error=>{if(error)failChild("Benchmark-Worker-Kommunikation unterbrochen");});
  }
  function stopUnconfirmed(message,code){
    failChild(message,code);
    try{child?.kill("SIGKILL");}catch{/* persistent marker remains */ }
  }
  async function serveRpc(command,message){
    const {lease,item,signal}=command;
    let reply;
    try{
      if(current!==command||command.rpcIds.has(message.rpcId)||command.rpcIds.size>=4096||typeof message.rpcId!=="string"||message.rpcId.length>64)
        throw Error("Ungültige Benchmark-Worker-Anfrage");
      command.rpcIds.add(message.rpcId);
      signal?.throwIfAborted();
      await lease.assertExclusive();
      signal?.throwIfAborted();
      if(current!==command)throw Error("Benchmark-Worker-Auftrag nicht mehr aktiv");
      let value;
      switch(message.method){
        case "lease":
          value=true;break;
        case "resolveServer":
          if(!item||message.serverId!==item.model.serverId)throw Error("Fremde Serverkennung im Benchmark-Worker");
          value=await resolveServerUrl(item.model.serverId);break;
        case "prepareCase":
          if(!item||item.fixture.task==="scan"||command.prepareUsed)throw Error("Ungültiger Benchmark-Promptauftrag");
          command.prepareUsed=true;
          command.prepared=await prepareCase({fixture:item.fixture,model:item.model,lease,signal,templateDigest:item.templateDigest,
            ...(item.knowledge!==undefined?{knowledge:item.knowledge}:{})});
          // Hits and retrieval evidence stay in Core.
          const {knowledge,geo,...prompt}=command.prepared;
          value=prompt;break;
        case "loadScan":
          if(item?.fixture?.task!=="scan"||typeof loadScan!=="function")throw Error("Ungültiger OCR-Bildauftrag");
          value=await loadScan({fixture:item.fixture});break;
        case "scanConfig":
          if(item?.fixture?.task!=="scan"||typeof loadTaskConfig!=="function")throw Error("Ungültiger OCR-Konfigurationsauftrag");
          value=await loadTaskConfig("scan");break;
        default:throw Error("Unbekannte Benchmark-Worker-Anfrage");
      }
      signal?.throwIfAborted();
      await lease.assertExclusive();
      reply={value};
    }catch(error){
      reply={error:errorData(error)};
    }finally{
      command.rpcPending--;
    }
    if(current===command){
      try{send({type:"rpcResult",id:command.id,rpcId:message.rpcId,...reply});}
      catch{stopUnconfirmed("Benchmark-Worker-Kommunikation unterbrochen");}
    }
  }
  async function ensureWorker(){
    if(dead)throw dead;
    if(ready)return;
    try{child=spawnWorker();}
    catch(error){throw new BenchmarkFailure("WORKER_FAILED","Benchmark-Worker konnte nicht gestartet werden",{cause:error});}
    child.on("message",message=>{
      if(message?.type==="ready"&&!ready&&!used){ready=true;readyWait?.resolve();return;}
      const command=current;
      if(!command||message?.id!==command.id)return;
      if(message.type==="rpc"){
        command.rpcPending++;
        void serveRpc(command,message);
      }else if(message.type==="result"){
        // A child result cannot certify completion while a Core provider
        // (potentially the rollback probe) is still running. Neither a
        // successful exit nor a later provider response can repair this.
        if(command.rpcPending!==0){
          stopUnconfirmed("Benchmark-Worker meldet Abschluss bei offener Core-Anfrage");
          return;
        }
        if(message.error)command.settle(errorFrom(message.error));
        else command.settle(null,message.value);
      }else stopUnconfirmed("Ungültige Benchmark-Worker-Antwort");
    });
    child.on("error",()=>failChild("Benchmark-Worker-Prozessfehler"));
    child.on("disconnect",()=>{if(!stopping)failChild("Benchmark-Worker-Verbindung verloren");});
    child.on("exit",(code,signal)=>{
      exited=true;exitWait?.();
      if(stopping&&code===0&&!signal)shutdownWait?.resolve();
      else failChild("Benchmark-Worker unerwartet beendet");
    });
    child.on("close",()=>{exited=true;exitWait?.();});
    try{
      await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>stopUnconfirmed("Benchmark-Worker-Start nicht bestätigt"),startupTimeoutMs);
        readyWait={resolve:()=>{clearTimeout(timer);resolve();},reject:error=>{clearTimeout(timer);reject(error);}};
      });
    }finally{readyWait=null;}
    if(dead)throw dead;
  }
  // Termination is independent of model state. An exit never certifies unload.
  async function forceExit(){
    if(!child||exited)return;
    stopping=true;
    try{
      await new Promise((resolve,reject)=>{
        const error=failure("Beendigung des Benchmark-Workers nicht bestätigt");
        const timer=setTimeout(()=>reject(error),shutdownTimeoutMs);
        exitWait=()=>{clearTimeout(timer);resolve();};
        try{child.kill("SIGKILL");}catch{clearTimeout(timer);reject(error);}
      });
    }finally{exitWait=null;}
  }
  async function cleanupWorker(lease){
    if(!used){await forceExit();finished=true;return;}
    try{
      if(dead)throw dead;
      const result=await command("cleanup",{lease,timeout:cleanupTimeoutMs});
      if(result?.clean!==true)throw failure("Modellbereinigung nicht bestätigt","MODEL_NOT_UNLOADED");
      stopping=true;
      await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(failure("Beendigung des Benchmark-Workers nicht bestätigt")),shutdownTimeoutMs);
        shutdownWait={resolve:()=>{clearTimeout(timer);resolve();},reject:error=>{clearTimeout(timer);reject(error);}};
        try{send({type:"shutdown"});}catch(error){shutdownWait.reject(error);}
      });
      finished=true;
    }catch(error){
      dead??=failure("Modellbereinigung nicht bestätigt – "+String(error?.message??"Workerfehler").slice(0,2000),failureCode(error)==="UNKNOWN"?"MODEL_NOT_UNLOADED":failureCode(error));
      await forceExit();
      throw dead;
    }finally{shutdownWait=null;}
  }
  async function command(kind,{item,lease,signal,timeout}){
    if(inFlight||finished)throw failure("Benchmark-Worker nicht bereit");
    if(typeof lease?.assertExclusive!=="function")throw Error("Exklusive Wartungsverriegelung erforderlich");
    inFlight=true;
    try{
    signal?.throwIfAborted();await lease.assertExclusive();signal?.throwIfAborted();
    await ensureWorker();signal?.throwIfAborted();
    return await new Promise((resolve,reject)=>{
      const job={id:randomUUID(),item,lease,signal,rpcIds:new Set(),rpcPending:0,prepared:null,prepareUsed:false};
      let cancelTimer,cancelled=false;
      const timer=setTimeout(()=>stopUnconfirmed("Zeitlimit des Benchmark-Workers überschritten",kind==="cleanup"?"MODEL_NOT_UNLOADED":"TIMEOUT"),timeout);
      const cancel=()=>{
        if(current!==job||cancelled)return;
        cancelled=true;
        try{send({type:"cancel",id:job.id});}
        catch{stopUnconfirmed("Abbruch des Benchmark-Workers nicht bestätigt");return;}
        cancelTimer=setTimeout(()=>stopUnconfirmed("Abbruch des Benchmark-Workers nicht bestätigt"),cancelTimeoutMs);
      };
      job.settle=(error,value)=>{
        if(current!==job)return;
        current=null;clearTimeout(timer);clearTimeout(cancelTimer);
        signal?.removeEventListener("abort",cancel);
        if(error)return reject(error);
        // The worker cannot certify evidence; claims from it are dropped.
        let result=value;
        if(result&&typeof result==="object"&&!Array.isArray(result)){
          const {baseVersion,baseDigest,modelContextSha256,knowledge:_claimed,knowledgeDigest:_digest,...rest}=result;
          const found=job.prepared?.knowledge,geo=job.prepared?.geo;
          // Hits are proven by Core; the worker only delivers the answer.
          if(geo&&rest.evaluation)rest.evaluation={...rest.evaluation,retrievalExactRequired:item.fixture.requireExactRetrieval===true,retrieval:geo.retrieval};
          result={...rest,...(found?{knowledgeDigest:found.fingerprint,knowledge:{intent:found.intent,chunks:found.chunks}}:{}),...(geo?{rankedIds:geo.rankedIds}:{})};
        }
        resolve(result);
      };
      current=job;
      signal?.addEventListener("abort",cancel,{once:true});
      try{
        used=true;
        send({type:"command",id:job.id,kind,item,features:{
          scan:typeof loadScan==="function"&&typeof loadTaskConfig==="function"
        }});
        if(signal?.aborted)cancel();
      }catch{stopUnconfirmed("Benchmark-Worker-Auftrag nicht bestätigt");}
    });
    }finally{inFlight=false;}
  }
  function validateItem(item){
      if(cleanupTask)throw failure("Benchmark-Worker nicht bereit");
      if(!item?.fixture||!item?.model)throw Error("Benchmark-Testschritt fehlt");
      if(item.fixture.task==="scan"&&(typeof loadScan!=="function"||typeof loadTaskConfig!=="function"))
        throw Error("Produktiver OCR-Worker nicht angebunden");
      const modelTimeout=item.model.timeoutMs??700000;
      if(!Number.isSafeInteger(modelTimeout)||modelTimeout<1||modelTimeout>3600000)throw new BenchmarkFailure("TASK_CONFIG_CHANGED","Ungültiges Modell-Zeitlimit");
      return 3*modelTimeout+60000;
  }
  return Object.freeze({
    async execute(item,{lease,signal}){
      return command("execute",{item,lease,signal,timeout:validateItem(item)});
    },
    ...(typeof verifyCompleted==="function"?{verifyCompleted}:{}),
    async cleanup({lease}){
      if(finished)return;
      if(cleanupTask)return cleanupTask;
      if(inFlight)throw failure("Benchmark-Worker nicht bereit");
      // Repeated cleanup after a failed unload must never succeed merely
      // because the process is gone. Retry termination if still unconfirmed.
      cleanupTask=cleanupWorker(lease);
      try{await cleanupTask;}finally{if(!exited&&!finished)cleanupTask=null;}
    }
  });
}
