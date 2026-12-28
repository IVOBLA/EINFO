// Optional model execution. The caller supplies an authoritative configured
// server resolver and a production-path fixture preparer. No generic prompt
// fallback, model download, or production setting mutation is permitted.
import {performance} from "node:perf_hooks";
import {BenchmarkFailure,failureCode} from "./failureCatalog.mjs";
import {evaluateCase,sequenceValidationContext} from "./evaluate.mjs";
import {profileFingerprint,validatePlannedProfile} from "./profiles.mjs";
import {simulationFormat} from "../../chatbot/server/simulation_contract.js";
import {isRemoteOllamaModel,assertBenchmarkModelCapabilities} from "./ollama.mjs";

const requiredText=(value,label)=>{
  if(typeof value!=="string"||!value.trim())throw Error(label+" fehlt");
  return value;
};
const sameModel=(a,b)=>a?.serverId===b.serverId&&a?.name===b.name&&a?.digest===b.digest&&a?.profileId===(b.profile?.id??null);

// A crashed or restarting Ollama gets one more attempt per case.
const LOAD_ERRORS=["MODEL_LOAD_FAILED","OLLAMA_UNREACHABLE"];
const pause=(ms,signal)=>new Promise((resolve,reject)=>{
  const stop=()=>{clearTimeout(timer);reject(signal.reason);};
  const timer=setTimeout(()=>{signal?.removeEventListener("abort",stop);resolve();},ms);
  signal?.addEventListener("abort",stop,{once:true});
});
export function createConfiguredModelAdapter({resolveServer,prepareCase,applySimulationProbe,executeScan,measureRequest=(_target,request)=>request(),
  retryWaitMs=5000,retryLimitMs=90000}){
  if(typeof resolveServer!=="function"||typeof prepareCase!=="function")throw TypeError("Benchmark-Adapter nicht vollständig konfiguriert");
  let loaded=null;
  // Servers whose resident models were unloaded at the start of this run. Only
  // once per server and before any own request: a model loaded later by someone
  // else still aborts the run as a foreign model (concurrent use).
  const cleared=new Set();
  async function verify({model,client},signal,lease){
    await lease.assertExclusive();
    if(model.serverFingerprint!==undefined&&client.serverFingerprint!==model.serverFingerprint)
      throw new BenchmarkFailure("SERVER_CHANGED","Konfigurierter Ollama-Server wurde seit der Planung geändert");
    const inventory=await client.inventory(signal);
    if(model.ollamaVersion!==undefined&&inventory.version!==model.ollamaVersion)
      throw new BenchmarkFailure("OLLAMA_VERSION_CHANGED","Ollama-Version stimmt nicht mit dem Testplan überein");
    const matches=inventory.models?.filter(item=>item.name===model.name)??[];
    if(!matches.length)throw new BenchmarkFailure("MODEL_MISSING");
    if(matches.length!==1||matches[0].digest!==model.digest)throw new BenchmarkFailure("MODEL_CHANGED","Modell-Digest stimmt nicht mit dem Testplan überein");
    if(isRemoteOllamaModel(model.name,matches[0]))throw new BenchmarkFailure("MODEL_UNSUPPORTED","Remote-Ollama-Modell nicht zugelassen");
    // Previously validated metadata cannot authorise a newly remote alias.
    // The production adapter supports /api/show; require it for planned runs.
    if(model.serverFingerprint!==undefined){
      if(typeof client.describeModel!=="function")throw new BenchmarkFailure("MODEL_UNSUPPORTED","Modellfähigkeiten nicht bestätigt");
      assertBenchmarkModelCapabilities(model.task,await client.describeModel(model.name,signal),model.think);
    }
    return {version:requiredText(inventory.version,"Ollama-Version"),model:matches[0]};
  }
  async function residency(target,signal,lease){
    await lease.assertExclusive();
    if(typeof target.client.modelResidency!=="function")return null;
    try{return await target.client.modelResidency(target.model.name,target.model.digest,signal);}
    catch(error){
      signal?.throwIfAborted();
      if(error?.code==="BENCHMARK_MODEL_RESIDENCY_MISMATCH")throw error;
      return null; // older servers may lack this endpoint
    }
  }
  async function unload(lease,signal,{final=false}={}){
    if(!loaded)return;
    const previous=loaded;
    await verify(previous,signal,lease);
    await lease.assertExclusive();
    const companion=previous.companion;
    await previous.client.assertExclusiveModel(previous.model.name,previous.model.digest,signal,{companion});
    await lease.assertExclusive();
    await previous.client.unload(previous.model.name,signal);
    await lease.assertExclusive();
    await previous.client.assertExclusiveModel(previous.model.name,previous.model.digest,signal,{unloaded:true,companion});
    loaded=null;
    // The run ends with an empty server. Only the confirmed embedding model
    // can still be resident here; it stays during a switch between models.
    if(final&&companion){
      await lease.assertExclusive();
      await previous.client.unloadAll(signal);
    }
  }
  // Waits until the server answers again and frees the memory of the failed
  // model. A foreign model or a changed server ends the run as before.
  async function recoverModel(target,signal,lease,exclusive){
    const {client,model}=target,until=performance.now()+retryLimitMs;
    let emptied=false;
    for(;;){
      await pause(retryWaitMs,signal);
      try{
        await verify(target,signal,lease);
        const resident=await client.assertExclusiveModel(model.name,model.digest,signal,exclusive);
        if(emptied&&!resident)return;
        await lease.assertExclusive();
        await client.unload(model.name,signal);
        emptied=true;
        if(await client.assertExclusiveModel(model.name,model.digest,signal,exclusive)===false)return;
      }catch(error){
        signal?.throwIfAborted();
        if(!LOAD_ERRORS.includes(failureCode(error)))throw error;
      }
      if(performance.now()>=until)throw new BenchmarkFailure("MODEL_LOAD_FAILED");
    }
  }
  return Object.freeze({
    async execute(item,{lease,signal}){
      await lease.assertExclusive();
      const {fixture,model}=item;
      requiredText(fixture?.id,"Testfall-ID");
      requiredText(fixture?.version,"Katalogversion");
      requiredText(model?.name,"Modellname");
      requiredText(model?.digest,"Modell-Digest");
      requiredText(model?.serverId,"Ollama-Server-ID");
      if(model.profile!==undefined)validatePlannedProfile(fixture.task,model.profile);
      if(fixture.task==="scan"&&(fixture.fixtureType!=="image"||typeof fixture.reference!=="string"))
        throw Error("Scan benötigt eine freigegebene Bildreferenz");
      const scan=fixture.task==="scan";
      if(scan&&typeof executeScan!=="function")throw Error("Produktiver OCR-Adapter fehlt");
      const prepared=scan?null:await prepareCase({fixture,model,lease,signal});
      if(!scan&&(!Array.isArray(prepared?.messages)||!prepared.messages.length||!prepared.options||typeof prepared.options!=="object"||Array.isArray(prepared.options)))
        throw Error("Produktiver Testinput oder Modellparameter fehlen");
      if(!scan){
        requiredText(prepared.promptVersion,"Promptversion");
        requiredText(prepared.profileId,"Parameterprofil");
        if(model.profile&&profileFingerprint(fixture.task,prepared.options,prepared.think)!==model.profile.id)
          throw new BenchmarkFailure("PROFILE_INVALID","Ausgeführtes Parameterprofil stimmt nicht mit dem Testplan überein");
      }
      let format=prepared?.format;
      const simulation=fixture.task==="start"||fixture.task==="operations";
      const phase=simulation?(fixture.context?.phase??(fixture.task==="start"?"start":"operations")):null;
      if(simulation)format=prepared.format??simulationFormat(phase,{activeRoles:prepared.validationContext?.activeRoles??fixture.context?.activeRoles});
      // The persisted fixture remains immutable. For a sequence, replace
      // static reference lists with the current authoritative Core snapshot.
      // Standard start/step cases in the fictional base (3.5) are also
      // evaluated against the authoritative Core identities (e.g. incident i1).
      const coreContext=item.sequence||phase==="experimental"||(simulation&&prepared?.validationContext!==undefined);
      const evaluationFixture=coreContext?{...fixture,context:{phase,...sequenceValidationContext(prepared?.validationContext)}}:fixture;
      // A production application probe has its own authoritative scope and
      // revision context. A generic model call may still measure schema only,
      // but never reports confirmed application without the actual probe.
      if(simulation&&applySimulationProbe&&(!prepared.applicationContext?.scope||!prepared.applicationContext?.context))
        throw Error("Core-Anwendungskontext für Simulationsprüfung fehlt");
      // Resolve from the current authoritative configuration for every
      // case, rather than silently using an obsolete cached server address.
      const client=await resolveServer(model.serverId);
      if(!client||!["inventory","generate","unload","assertExclusiveModel"].every(key=>typeof client[key]==="function"))throw new BenchmarkFailure("SERVER_CHANGED","Konfigurierter Ollama-Server nicht verfügbar");
      if(loaded&&!sameModel(loaded.model,model))await unload(lease,signal);
      const target={model:{name:model.name,digest:model.digest,serverId:model.serverId,profileId:model.profile?.id??null,
        serverFingerprint:model.serverFingerprint,ollamaVersion:model.ollamaVersion,task:fixture.task,think:model.profile?.think},client};
      // Exemption only on the server that the fingerprint names.
      const embedding=item.knowledge?.embedding;
      if(embedding&&embedding.serverFingerprint===client.serverFingerprint&&typeof client.unloadAll==="function")
        target.companion={name:embedding.name,digest:embedding.digest};
      const exclusive={companion:target.companion};
      const identity=await verify(target,signal,lease);
      try{
        // Every server counts as initialized after its first check, also when it
        // was already empty, so a later return (A→B→A) never unloads silently.
        const key=client.serverFingerprint??model.serverId;
        try{await client.assertExclusiveModel(model.name,model.digest,signal,exclusive);}
        catch(error){
          if(loaded||cleared.has(key)||error?.code!=="BENCHMARK_MODEL_UNCONFIRMED"||typeof client.unloadAll!=="function")throw error;
          cleared.add(key);
          await lease.assertExclusive();
          await client.unloadAll(signal);
          await lease.assertExclusive();
          await client.assertExclusiveModel(model.name,model.digest,signal,exclusive);
        }
        cleared.add(key);
      }catch(error){
        // No generation has been dispatched for this target. A foreign
        // pre-existing model is a confirmed rejection, not an uncertain write.
        if(!loaded&&error?.code==="BENCHMARK_MODEL_UNCONFIRMED")
          throw new BenchmarkFailure(failureCode(error),error.message,{cause:error,code:"BENCHMARK_MODEL_NOT_EXCLUSIVE"});
        throw error;
      }
      if(scan)requiredText(client.baseUrl,"Autoritative OCR-Serveradresse");
      let beforeResidency=await residency(target,signal,lease);
      await lease.assertExclusive();
      // Record before the request because even a failed generation may load
      // the model; cleanup must then unload it under the same exclusive lease.
      loaded=target;
      const send=()=>measureRequest({serverId:model.serverId,baseUrl:client.baseUrl},async()=>{
        signal?.throwIfAborted();await lease.assertExclusive();signal?.throwIfAborted();
        return scan?executeScan(item,{lease,signal,serverUrl:client.baseUrl}):
        client.generate({model:model.name,messages:prepared.messages,options:prepared.options,format,think:prepared.think,signal,timeout:model.timeoutMs});
      });
      let response,loadRetryMs=null;
      const started=performance.now();
      try{response=await send();}
      catch(error){
        signal?.throwIfAborted();
        if(!LOAD_ERRORS.includes(failureCode(error)))throw error;
        console.warn("[ki-benchmark] "+failureCode(error)+" bei "+model.name+", Fall "+fixture.id+": wird einmal wiederholt");
        // If the server does not recover, the original reason ends the run.
        try{await recoverModel(target,signal,lease,exclusive);}
        catch{signal?.throwIfAborted();throw error;}
        // Recovery unloaded the model: the measured retry is a cold request.
        beforeResidency=await residency(target,signal,lease);
        loadRetryMs=performance.now()-started;
        response=await send();
      }
      const promptVersion=requiredText(scan?response?.promptVersion:prepared.promptVersion,"Promptversion");
      const profileLabel=requiredText(scan?response?.profileLabel:prepared.profileId,"Parameterprofil");
      const profileId=scan?requiredText(response?.profileId,"Parameterprofil-Digest"):profileFingerprint(fixture.task,prepared.options,prepared.think);
      const after=await verify(target,signal,lease);
      if(after.version!==identity.version)throw new BenchmarkFailure("OLLAMA_VERSION_CHANGED","Ollama-Version während Test geändert");
      await lease.assertExclusive();
      await client.assertExclusiveModel(model.name,model.digest,signal,exclusive);
      const afterResidency=await residency(target,signal,lease);
      const evaluation=evaluateCase(evaluationFixture,response);
      if(simulation&&typeof applySimulationProbe==="function"&&evaluation.finalSchemaValid===true){
        signal?.throwIfAborted();
        await lease.assertExclusive();
        try{
          const proof=await applySimulationProbe({...prepared.applicationContext,phase,raw:response.raw,lease});
          if(proof?.applicationVerified!==true||proof?.rollbackVerified!==true)
            throw Object.assign(Error("Core-Anwendung oder Rollback nicht bestätigt"),{code:"BENCHMARK_APPLICATION_UNCONFIRMED"});
          evaluation.applicationVerified=true;
          evaluation.rollbackVerified=true;
          evaluation.rolesValid=true;
          evaluation.appliedCounts={board:proof.applied?.board?.appliedCount??null,protocol:proof.applied?.protokoll?.appliedCount??null};
        }catch(error){
          // A known domain conflict rejected transactionally is a per-case
          // failure; any uncertain persistence or transport failure aborts.
          if(error?.code==="EINFO_ROLLBACK_UNCONFIRMED"||error?.code==="BENCHMARK_APPLICATION_UNCONFIRMED")throw error;
          if(![400,409].includes(error?.status))throw Object.assign(Error("Core-Anwendungsnachweis nicht bestätigt",{cause:error}),{code:"BENCHMARK_APPLICATION_UNCONFIRMED"});
          await lease.assertExclusive();
          evaluation.applicationError=String(error.message);
          evaluation.applicationRejected=true;
        }
      }
      return {...response,...(loadRetryMs!==null?{loadRetryMs}:{}),...(simulation?{simulationPhase:phase}:{}),warmModel:beforeResidency?.loaded??null,residentModelBytes:afterResidency?.residentModelBytes??null,
        residentVramBytes:afterResidency?.residentVramBytes??null,residentContextLength:afterResidency?.residentContextLength??null,caseId:fixture.id,task:fixture.task,modelName:model.name,modelDigest:model.digest,serverId:model.serverId,
        profileId,profileLabel,catalogVersion:fixture.version,promptVersion,ollamaVersion:identity.version,
        quantization:identity.model.quantization??null,repetition:item.repetition??0,
        evaluation};
    },
    async cleanup({lease}){
      // Never reuse an already aborted generation signal for cleanup.
      await unload(lease,undefined,{final:true});
    }
  });
}
