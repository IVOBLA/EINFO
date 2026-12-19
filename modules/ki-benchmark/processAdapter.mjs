// On-demand isolated Node worker transport. The Core process owns the
// authoritative lease, prompt/data providers and SQL rollback probe.
// No database configuration, credentials or arbitrary request data are
// passed to the child environment. The child has no SQL client interface.
import {fork} from "node:child_process";
import {fileURLToPath} from "node:url";
import {randomUUID} from "node:crypto";

const failure=message=>Object.assign(Error(message),{code:"BENCHMARK_MODEL_UNCONFIRMED"});
function defaultWorker(){
  const env=Object.fromEntries(["PATH","LANG","LC_ALL","TZ","SYSTEMROOT"].filter(key=>process.env[key]!==undefined).map(key=>[key,process.env[key]]));
  return fork(fileURLToPath(new URL("./workerProcess.mjs",import.meta.url)),[],{
    env,execArgv:[],stdio:["ignore","ignore","ignore","ipc"],serialization:"advanced"
  });
}
const toError=value=>{
  const error=Error(typeof value?.message==="string"?value.message:"Benchmark-Worker fehlgeschlagen");
  if(typeof value?.code==="string")error.code=value.code;
  if(Number.isSafeInteger(value?.status))error.status=value.status;
  return error;
};
const errorData=error=>({message:String(error?.message??"Benchmark-Worker fehlgeschlagen").slice(0,2000),
  ...(typeof error?.code==="string"?{code:error.code}:{}),...(Number.isSafeInteger(error?.status)?{status:error.status}:{})});

export function createBenchmarkProcessAdapter({prepareCase,resolveServerUrl,applySimulationProbe,loadScan,loadTaskConfig,
  spawnWorker=defaultWorker,startupTimeoutMs=10000,cancelTimeoutMs=10000,shutdownTimeoutMs=5000,cleanupTimeoutMs=60000}){
  if(typeof prepareCase!=="function"||typeof resolveServerUrl!=="function"||typeof spawnWorker!=="function"||
    ![startupTimeoutMs,cancelTimeoutMs,shutdownTimeoutMs,cleanupTimeoutMs].every(value=>Number.isSafeInteger(value)&&value>0))
    throw TypeError("Benchmark-Worker nicht vollständig konfiguriert");
  let child=null,current=null,dead=null,stopping=false,finished=false,shutdownWait=null,used=false;
  let ready=false,readyWait=null,exited=false,exitWait=null,inFlight=false,cleanupTask=null;
  const failChild=message=>{
    dead??=used?failure(message):Error(message);
    readyWait?.reject(dead);
    if(current)current.settle(dead);
    shutdownWait?.reject(dead);
  };
  function send(message){
    if(!child?.connected)throw failure("Benchmark-Worker nicht verbunden");
    child.send(message,error=>{if(error)failChild("Benchmark-Worker-Kommunikation unterbrochen");});
  }
  function stopUnconfirmed(message){
    failChild(message);
    try{child?.kill("SIGKILL");}catch{/* persistent marker remains */ }
  }
  async function serveRpc(command,message){
    const {lease,item,signal}=command;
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
          command.prepared=await prepareCase({fixture:item.fixture,model:item.model,lease,signal});
          // Scope and transaction/probe metadata stay in the Core process.
          // The child needs only a presence indication for the adapter check.
          const {applicationContext,...prompt}=command.prepared;
          value={...prompt,...(applicationContext?.scope&&applicationContext?.context?{applicationContext:{scope:{},context:{}}}:{})};break;
        case "applyProbe":{
          const phase=item?.fixture?.context?.phase??(item?.fixture?.task==="start"?"start":"operations");
          if(!item||!["start","operations"].includes(item.fixture.task)||phase==="experimental"||message.phase!==phase||
            !command.prepared?.applicationContext?.scope||!command.prepared?.applicationContext?.context||command.probeUsed||typeof message.raw!=="string"||
            Buffer.byteLength(message.raw)>2*1024*1024||typeof applySimulationProbe!=="function")
            throw Error("Ungültiger Core-Anwendungsauftrag");
          command.probeUsed=true;
          value=await applySimulationProbe({...command.prepared.applicationContext,phase,raw:message.raw,lease});
          break;
        }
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
      if(current===command)send({type:"rpcResult",id:command.id,rpcId:message.rpcId,value});
    }catch(error){
      if(current===command){try{send({type:"rpcResult",id:command.id,rpcId:message.rpcId,error:errorData(error)});}
      catch{stopUnconfirmed("Benchmark-Worker-Kommunikation unterbrochen");}}
    }
  }
  async function ensureWorker(){
    if(dead)throw dead;
    if(ready)return;
    try{child=spawnWorker();}
    catch(error){throw Error("Benchmark-Worker konnte nicht gestartet werden",{cause:error});}
    child.on("message",message=>{
      if(message?.type==="ready"&&!ready&&!used){ready=true;readyWait?.resolve();return;}
      const command=current;
      if(!command||message?.id!==command.id)return;
      if(message.type==="rpc")void serveRpc(command,message);
      else if(message.type==="result"){
        if(message.error)command.settle(toError(message.error));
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
      if(result?.clean!==true)throw failure("Modellbereinigung nicht bestätigt");
      stopping=true;
      await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(failure("Beendigung des Benchmark-Workers nicht bestätigt")),shutdownTimeoutMs);
        shutdownWait={resolve:()=>{clearTimeout(timer);resolve();},reject:error=>{clearTimeout(timer);reject(error);}};
        try{send({type:"shutdown"});}catch(error){shutdownWait.reject(error);}
      });
      finished=true;
    }catch(error){
      dead??=failure("Modellbereinigung nicht bestätigt – "+String(error?.message??"Workerfehler").slice(0,2000));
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
      const job={id:randomUUID(),item,lease,signal,rpcIds:new Set(),prepared:null,prepareUsed:false,probeUsed:false};
      let cancelTimer,cancelled=false;
      const timer=setTimeout(()=>stopUnconfirmed("Zeitlimit des Benchmark-Workers überschritten"),timeout);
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
        if(error)reject(error);else resolve(value);
      };
      current=job;
      signal?.addEventListener("abort",cancel,{once:true});
      try{
        used=true;
        send({type:"command",id:job.id,kind,item,features:{
          probe:typeof applySimulationProbe==="function",scan:typeof loadScan==="function"&&typeof loadTaskConfig==="function"
        }});
        if(signal?.aborted)cancel();
      }catch{stopUnconfirmed("Benchmark-Worker-Auftrag nicht bestätigt");}
    });
    }finally{inFlight=false;}
  }
  return Object.freeze({
    async execute(item,{lease,signal}){
      if(cleanupTask)throw failure("Benchmark-Worker nicht bereit");
      if(!item?.fixture||!item?.model)throw Error("Benchmark-Testschritt fehlt");
      if(["start","operations"].includes(item.fixture.task)&&typeof applySimulationProbe!=="function")
        throw Error("Core-Anwendungsnachweis nicht angebunden");
      if(item.fixture.context?.phase==="experimental")throw Error("Experimenteller Simulationskontext nicht angebunden");
      if(item.fixture.task==="rag")throw Error("Produktiver Retrieval-Worker nicht angebunden");
      if(item.fixture.task==="scan"&&(typeof loadScan!=="function"||typeof loadTaskConfig!=="function"))
        throw Error("Produktiver OCR-Worker nicht angebunden");
      const modelTimeout=item.model.timeoutMs??700000;
      if(!Number.isSafeInteger(modelTimeout)||modelTimeout<1||modelTimeout>3600000)throw Error("Ungültiges Modell-Zeitlimit");
      const timeout=3*modelTimeout+60000;
      return command("execute",{item,lease,signal,timeout});
    },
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
