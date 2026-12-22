// Execute a reviewed field crop through the actual ESAS OCR path (including
// contrast recovery, retries, line extraction and response cleanup). A full
// scanned sheet is a separate fixture type and must use the sheet processor.
import {BenchmarkFailure} from "./failureCatalog.mjs";
import {performance} from "node:perf_hooks";
import {createScanAi,isScanBenchmarkField,scanPromptVersion} from "../../server/services/scan/scanAi.mjs";
import {verifyReviewedOcrFixture} from "./ocrFixtures.mjs";
import {profileFingerprint,taskConfigurationFingerprint} from "./profiles.mjs";

export function createProductionScanBenchmark({loadScan,loadTaskConfig,resolveServerUrl,fetchImpl=fetch}){
  if(![loadScan,loadTaskConfig,resolveServerUrl].every(fn=>typeof fn==="function"))throw TypeError("Produktiver Scan-Adapter nicht vollständig konfiguriert");
  return async function executeScan(item,{lease,signal,serverUrl}){
    await lease.assertExclusive();signal?.throwIfAborted();
    const {fixture,model}=item,field=fixture.context?.fieldKey;
    if(fixture.context?.scanFormat!=="field-crop"||!isScanBenchmarkField(field))
      throw Error("Scan benötigt einen freigegebenen Feld-Ausschnitt; vollständige Meldezettel erfordern die Blattaufbereitung");
    const image=await loadScan({fixture});
    verifyReviewedOcrFixture(fixture,image);
    const base=new URL(await resolveServerUrl(model.serverId));
    if(!["http:","https:"].includes(base.protocol)||base.username||base.password||base.search||base.hash||base.pathname!=="/")
      throw new BenchmarkFailure("SERVER_CHANGED","Konfigurierter OCR-Server ungültig");
    const baseUrl=base.origin;
    if(serverUrl!==undefined&&serverUrl!==baseUrl)throw new BenchmarkFailure("SERVER_CHANGED","OCR-Server stimmt nicht mit Modelladapter überein");
    const config=await loadTaskConfig("scan");
    if(model.taskConfigId!==undefined&&taskConfigurationFingerprint("scan",config)!==model.taskConfigId)
      throw new BenchmarkFailure("TASK_CONFIG_CHANGED","Produktive OCR-Konfiguration wurde seit der Planung geändert");
    const task={...config,model:model.name,server:model.serverId,baseUrl};
    if(!Number.isFinite(task.timeout)||task.timeout<=0)throw new BenchmarkFailure("TASK_CONFIG_CHANGED","Produktive OCR-Konfiguration fehlt");
    const samples=[];
    let profile=null;
    const started=performance.now();
    const checkedFetch=async(url,options={})=>{
      signal?.throwIfAborted();await lease.assertExclusive();
      const target=new URL(url);
      if(target.origin!==baseUrl||!["/api/tags","/api/show","/api/ps","/api/chat"].includes(target.pathname)||target.search||target.hash)
        throw Error("Nicht erlaubter Scan-Modellaufruf");
      let body;
      if(target.pathname==="/api/chat"||target.pathname==="/api/show"){
        body=JSON.parse(options.body);
        if(body.model!==model.name)throw Error("Modellabweichung im OCR-Aufruf");
      }
      if(target.pathname==="/api/chat"){
        const current={options:body.options,think:body.think};
        const fingerprint=profileFingerprint("scan",current.options,current.think);
        if(profile&&profile.id!==fingerprint)throw new BenchmarkFailure("TASK_CONFIG_CHANGED","OCR-Parameter während des Falls geändert");
        profile={id:fingerprint,options:current.options,think:current.think};
      }
      const merged=signal&&options.signal?AbortSignal.any([signal,options.signal]):signal||options.signal;
      const response=await fetchImpl(target.href,{...options,signal:merged,redirect:"error"});
      signal?.throwIfAborted();await lease.assertExclusive();
      if(target.pathname==="/api/tags"){
        if(!response.ok)throw new BenchmarkFailure("OLLAMA_RESPONSE_INVALID","OCR-Modellinventar nicht verfügbar");
        const inventory=await response.clone().json();
        const matches=Array.isArray(inventory.models)?inventory.models.filter(item=>item.name===model.name):[];
        if(matches.length!==1||matches[0].digest!==model.digest)throw new BenchmarkFailure("MODEL_CHANGED","OCR-Modell-Digest stimmt nicht mit dem Testplan überein");
      }
      if(target.pathname==="/api/ps"&&response.ok){
        const inventory=await response.clone().json();
        if(!Array.isArray(inventory.models)||inventory.models.some(item=>(item.name===model.name||item.model===model.name)&&item.digest!==model.digest))
          throw new BenchmarkFailure("MODEL_CHANGED","Geladenes OCR-Modell stimmt nicht mit Modell-Digest überein");
      }
      if(target.pathname==="/api/chat"){
        const payload=response.ok?await response.clone().json().catch(()=>({})):{};
        samples.push(payload);
      }
      signal?.throwIfAborted();await lease.assertExclusive();
      return response;
    };
    const scanner=createScanAi({loadTaskConfig:async()=>task,localBaseUrl:baseUrl,fetchFn:checkedFetch,exclusiveModelOnly:true,logger:{info(){},warn(){}}});
    const result=await scanner.transcribe({keys:[field],readCrop:async()=>Buffer.from(image,"base64")});
    signal?.throwIfAborted();await lease.assertExclusive();
    if(!profile)throw Error("Produktiver OCR-Modellaufruf nicht erreicht");
    await checkedFetch(baseUrl+"/api/tags",{signal:AbortSignal.timeout(10000)});
    const complete=result.failed===0&&typeof result.suggestions?.[field]?.text==="string"&&samples.every(sample=>sample.done===true);
    const sum=(key,divisor=1)=>samples.length&&samples.every(v=>Number.isFinite(v[key])&&v[key]>=0)?samples.reduce((n,v)=>n+v[key],0)/divisor:null;
    const generationMs=sum("eval_duration",1e6),outputTokens=sum("eval_count");
    return {raw:result.suggestions?.[field]?.text??"",done:complete,doneReason:complete?"stop":"scan-incomplete",
      loadMs:sum("load_duration",1e6),totalMs:sum("total_duration",1e6),
      wallMs:performance.now()-started,promptTokens:sum("prompt_eval_count"),outputTokens,generationMs,
      tokensPerSecond:generationMs>0&&outputTokens!==null?outputTokens/(generationMs/1000):null,
      ttftMs:null,cpu:null,gpu:null,ram:null,vram:null,
      scanAttempts:samples.length,scanField:field,profileId:profile.id,profileLabel:"production-scan-baseline",promptVersion:scanPromptVersion(field)};
  };
}
