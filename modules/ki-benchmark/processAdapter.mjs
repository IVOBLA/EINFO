// On-demand isolated Node worker transport. The Core process owns the
// authoritative lease, prompt/data providers and SQL rollback probe.
// No database configuration, credentials or arbitrary request data are
// passed to the child environment. The child has no SQL client interface.
import {fork} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createHash,randomUUID} from "node:crypto";
import {snapshotSequenceContext,sequenceMinimum} from "./runner.mjs";
import {isPackCourse} from "./packCourse.mjs";
import {sequenceValidationContext} from "./evaluate.mjs";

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
  prepareSequenceCase,advanceSequenceContext,experimentalProvider,standardSimulationProvider,verifyCompleted,
  spawnWorker=defaultWorker,startupTimeoutMs=10000,cancelTimeoutMs=10000,shutdownTimeoutMs=5000,cleanupTimeoutMs=60000}){
  if(typeof prepareCase!=="function"||typeof resolveServerUrl!=="function"||typeof spawnWorker!=="function"||
    ![startupTimeoutMs,cancelTimeoutMs,shutdownTimeoutMs,cleanupTimeoutMs].every(value=>Number.isSafeInteger(value)&&value>0))
    throw TypeError("Benchmark-Worker nicht vollständig konfiguriert");
  const sequenceAvailable=typeof prepareSequenceCase==="function"&&typeof advanceSequenceContext==="function"&&typeof applySimulationProbe==="function";
  if((prepareSequenceCase!==undefined||advanceSequenceContext!==undefined)&&!sequenceAvailable)
    throw TypeError("Langzeitkontext-Anbindung nicht vollständig konfiguriert");
  let sequenceBusy=false;
  if(standardSimulationProvider!==undefined&&!["prepare","apply"].every(key=>typeof standardSimulationProvider?.[key]==="function"))
    throw TypeError("Simulations-Standardpfad nicht vollständig konfiguriert");
  // Single standard start/step cases with the fictional seeded base (3.5).
  const standardSimulation=item=>standardSimulationProvider!==undefined&&item?.sequence===undefined&&
    ["start","operations"].includes(item?.fixture?.task)&&item.fixture.context?.phase!=="experimental";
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
          if(command.sequence){
            command.prepared=await prepareSequenceCase({item,fixture:item.fixture,model:item.model,lease,signal,
              previousContext:command.previousContext===null?null:snapshotSequenceContext(command.previousContext),
              referenceContext:command.referenceContext===null?null:snapshotSequenceContext(command.referenceContext)});
            command.sequenceContext=snapshotSequenceContext(command.prepared?.sequenceContext);
            if(!command.prepared?.applicationContext?.scope||!command.prepared?.applicationContext?.context)
              throw Error("Autoritativer Langzeit-Anwendungskontext fehlt");
          }else if(item.fixture.context?.phase==="experimental"){
            command.prepared=await experimentalProvider.prepare({item,lease,signal});
          }else if(standardSimulation(item)){
            command.prepared=await standardSimulationProvider.prepare({item,lease,signal});
          }else command.prepared=await prepareCase({fixture:item.fixture,model:item.model,lease,signal,templateDigest:item.templateDigest,
            ...(item.knowledge!==undefined?{knowledge:item.knowledge}:{})});
          // Scope, persistent context and transaction/probe metadata stay in
          // Core. The child needs only a presence indication for the probe.
          const {applicationContext,sequenceContext,validationContext,fictionalBase,knowledge,geo,...prompt}=command.prepared;
          value={...prompt,...(command.sequence||item.fixture.context?.phase==="experimental"||standardSimulation(item)?{validationContext:sequenceValidationContext(validationContext)}:{}),
            ...(applicationContext?.scope&&applicationContext?.context?{applicationContext:{scope:{},context:{}}}:{})};break;
        case "applyProbe":{
          const phase=item?.fixture?.context?.phase??(item?.fixture?.task==="start"?"start":"operations");
          const apply=command.sequence?applySimulationProbe:phase==="experimental"?experimentalProvider?.apply:standardSimulation(item)?standardSimulationProvider.apply:applySimulationProbe;
          if(!item||!["start","operations"].includes(item.fixture.task)||message.phase!==phase||
            !command.prepared?.applicationContext?.scope||!command.prepared?.applicationContext?.context||command.probeUsed||typeof message.raw!=="string"||
            Buffer.byteLength(message.raw)>2*1024*1024||typeof apply!=="function")
            throw Error("Ungültiger Core-Anwendungsauftrag");
          command.probeUsed=true;
          value=await apply({...command.prepared.applicationContext,phase,raw:message.raw,lease});
          if(command.sequence&&value?.applicationVerified===true&&value?.rollbackVerified===true){
            // Keep canonical applied operations exclusively in Core; the
            // worker receives counts/verification as before, not authority to
            // produce the next durable sequence state.
            command.proof=structuredClone(value);
            try{
              // The provider computes a pure, isolated snapshot inside the
              // bounded command lifetime; it cannot commit operational data.
              command.sequenceNext=snapshotSequenceContext(await advanceSequenceContext({
                item,context:snapshotSequenceContext(command.sequenceContext),
                proof:structuredClone(command.proof),lease,signal
              }));
            }catch(cause){
              throw Object.assign(Error("Langzeit-Fortschreibung nicht bestätigt",{cause}),{code:"BENCHMARK_APPLICATION_UNCONFIRMED"});
            }
          }
          // Even a single-case provider may return a private snapshot with
          // canonical DB identities/revisions. Never forward the full proof
          // to the child, including on an unconfirmed application.
          value={applicationVerified:value?.applicationVerified===true,rollbackVerified:value?.rollbackVerified===true,applied:{
            board:{appliedCount:value?.applied?.board?.appliedCount??null},
            protokoll:{appliedCount:value?.applied?.protokoll?.appliedCount??null}
          }};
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
    catch(error){throw Error("Benchmark-Worker konnte nicht gestartet werden",{cause:error});}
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
  async function command(kind,{item,lease,signal,timeout,sequence=false,previousContext=null,referenceContext=null}){
    if(inFlight||finished)throw failure("Benchmark-Worker nicht bereit");
    if(typeof lease?.assertExclusive!=="function")throw Error("Exklusive Wartungsverriegelung erforderlich");
    inFlight=true;
    try{
    signal?.throwIfAborted();await lease.assertExclusive();signal?.throwIfAborted();
    await ensureWorker();signal?.throwIfAborted();
    return await new Promise((resolve,reject)=>{
      const job={id:randomUUID(),item,lease,signal,sequence,previousContext,referenceContext,rpcIds:new Set(),rpcPending:0,prepared:null,prepareUsed:false,probeUsed:false,proof:null,sequenceContext:null,sequenceNext:null};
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
        if(error)return reject(error);
        // The worker cannot certify the starting state. Only the Core-side
        // probe proof of the fictional base is stored with the result.
        let result=value;
        if(result&&typeof result==="object"&&!Array.isArray(result)){
          const {baseVersion,baseDigest,modelContextSha256,knowledge:_claimed,knowledgeDigest:_digest,...rest}=result,base=job.prepared?.fictionalBase;
          const found=job.prepared?.knowledge,geo=job.prepared?.geo;
          // Hits are proven by Core; the worker only delivers the answer.
          if(geo&&rest.evaluation)rest.evaluation={...rest.evaluation,retrievalExactRequired:item.fixture.requireExactRetrieval===true,retrieval:geo.retrieval};
          // Hash the actual messages in Core, never a worker-supplied digest.
          if(sequence&&Array.isArray(job.prepared?.messages))
            rest.modelContextSha256=createHash("sha256").update(JSON.stringify(job.prepared.messages)).digest("hex");
          result={...rest,...(base?{baseVersion:base.version,baseDigest:base.digest}:{}),
            ...(found?{knowledgeDigest:found.fingerprint,knowledge:{intent:found.intent,chunks:found.chunks}}:{}),...(geo?{rankedIds:geo.rankedIds}:{})};
        }
        resolve(sequence?{result,context:job.proof?job.sequenceNext:job.sequenceContext,proof:job.proof}:result);
      };
      current=job;
      signal?.addEventListener("abort",cancel,{once:true});
      try{
        used=true;
        send({type:"command",id:job.id,kind,item,features:{
          probe:typeof experimentalProvider?.apply==="function"||typeof applySimulationProbe==="function"||typeof standardSimulationProvider?.apply==="function",scan:typeof loadScan==="function"&&typeof loadTaskConfig==="function"
        }});
        if(signal?.aborted)cancel();
      }catch{stopUnconfirmed("Benchmark-Worker-Auftrag nicht bestätigt");}
    });
    }finally{inFlight=false;}
  }
  function validateItem(item){
      if(cleanupTask)throw failure("Benchmark-Worker nicht bereit");
      if(!item?.fixture||!item?.model)throw Error("Benchmark-Testschritt fehlt");
      if(item.fixture.context?.phase==="experimental"&&item.sequence===undefined){
        if(item.fixture.task!=="operations"||typeof experimentalProvider?.prepare!=="function"||typeof experimentalProvider?.apply!=="function")
          throw Error("Experimenteller Simulationskontext nicht angebunden");
      }else if(["start","operations"].includes(item.fixture.task)&&typeof applySimulationProbe!=="function"&&!standardSimulation(item))
        throw Error("Core-Anwendungsnachweis nicht angebunden");

      if(item.fixture.task==="scan"&&(typeof loadScan!=="function"||typeof loadTaskConfig!=="function"))
        throw Error("Produktiver OCR-Worker nicht angebunden");
      const modelTimeout=item.model.timeoutMs??700000;
      if(!Number.isSafeInteger(modelTimeout)||modelTimeout<1||modelTimeout>3600000)throw Error("Ungültiges Modell-Zeitlimit");
      return 3*modelTimeout+60000;
  }
  async function executeSequenceStep(item,{lease,signal,previousContext,referenceContext=null}){
    if(sequenceBusy||inFlight||cleanupTask||finished)throw failure("Benchmark-Worker nicht bereit");
    const sequence=item?.sequence;
    if(item?.fixture?.task!=="operations"||item.fixture.context?.phase==="experimental"&&!isPackCourse(item)||
      !Number.isSafeInteger(sequence?.step)||sequence.step<0||!Number.isSafeInteger(sequence.total)||sequence.total<sequenceMinimum(item)||
      sequence.step>=sequence.total||!Number.isSafeInteger(sequence.startIndex)||sequence.startIndex<0||
      item.index!==sequence.startIndex+sequence.step||(sequence.step===0?previousContext!==null:previousContext===null)||
      ((sequence.step===0&&sequence.startIndex>0)!==(referenceContext!==null)))
      throw Error("Ungültiger Langzeit-Simulationsschritt");
    const previous=previousContext===null?null:snapshotSequenceContext(previousContext);
    const reference=referenceContext===null?null:snapshotSequenceContext(referenceContext);
    const timeout=validateItem(item);
    sequenceBusy=true;
    try{
      const {result,context,proof}=await command("execute",{item,lease,signal,timeout,sequence:true,previousContext:previous,referenceContext:reference});
      signal?.throwIfAborted();await lease.assertExclusive();
      // A rejected/invalid response stays in the unchanged authoritative
      // context. Only an acknowledged Core probe may advance model effects.
      const verified=result?.evaluation?.applicationVerified===true&&result?.evaluation?.rollbackVerified===true;
      if(verified!==Boolean(proof)||proof&&result?.evaluation?.finalSchemaValid!==true)
        throw Object.assign(Error("Langzeit-Anwendungsnachweis nicht bestätigt"),{code:"BENCHMARK_APPLICATION_UNCONFIRMED"});
      return {result,context:snapshotSequenceContext(context)};
    }finally{sequenceBusy=false;}
  }
  return Object.freeze({
    async execute(item,{lease,signal}){
      if(sequenceBusy||item?.sequence!==undefined)throw Error("Langzeitschritte benötigen den persistenten Kontextadapter");
      return command("execute",{item,lease,signal,timeout:validateItem(item)});
    },
    ...(sequenceAvailable?{executeSequenceStep}:{}),
    ...(typeof verifyCompleted==="function"?{verifyCompleted}:{}),
    async cleanup({lease}){
      if(finished)return;
      if(cleanupTask)return cleanupTask;
      if(inFlight||sequenceBusy)throw failure("Benchmark-Worker nicht bereit");
      // Repeated cleanup after a failed unload must never succeed merely
      // because the process is gone. Retry termination if still unconfirmed.
      cleanupTask=cleanupWorker(lease);
      try{await cleanupTask;}finally{if(!exited&&!finished)cleanupTask=null;}
    }
  });
}
