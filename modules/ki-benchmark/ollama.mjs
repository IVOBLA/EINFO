// Local/configured Ollama adapter; never downloads models or changes task configuration.
import {BenchmarkFailure} from "./failureCatalog.mjs";
import {longWaitDispatcher} from "../../server/utils/longWaitDispatcher.mjs";
import {performance} from "node:perf_hooks";
import {createHash} from "node:crypto";
export const isRemoteOllamaModel=(name,metadata={})=>Boolean(metadata?.remote_model||metadata?.remote_host||
  /(?:^|[:\/-])cloud(?:$|:latest$)/i.test(String(name??"")));
export function assertBenchmarkModelCapabilities(task,details,think){
  const wanted=task==="scan"?["completion","vision"]:["completion"];
  if(!Array.isArray(details?.capabilities)||wanted.some(capability=>!details.capabilities.includes(capability)))
    throw new BenchmarkFailure("MODEL_UNSUPPORTED","Modellfähigkeit für "+task+" nicht bestätigt");
  // Like ESAS, send false even to completion-only models. Some versions
  // advertise thinking without a list of supported values.
  if(think!==undefined&&(typeof think!=="boolean"||
    (think===true&&!details.capabilities.includes("thinking"))||
    (details.capabilities.includes("thinking")&&Array.isArray(details.thinkingValues)&&!details.thinkingValues.includes(think))))
    throw new BenchmarkFailure("MODEL_UNSUPPORTED","Gewählter Thinking-Modus nicht bestätigt");
}
const REPEAT_LIMIT="repeat-limit"; // done_reason, counted as incomplete in evaluate.mjs
// Measure from dispatch until the first visible content event. A single
// buffered final response cannot establish time to first token. Never
// retain reasoning or include malformed model data in an exception.
async function readGeneration(response,start){
  const media=response.headers?.get("content-type")?.split(";")[0].trim().toLowerCase();
  if(!["application/x-ndjson","application/ndjson"].includes(media))
    return {answer:await response.json(),ttftMs:null};
  const decoder=new TextDecoder("utf-8",{fatal:true});
  const invalid=(code="OLLAMA_RESPONSE_INVALID")=>new BenchmarkFailure(code,"Ungültiger oder unvollständiger Ollama-Datenstrom");
  let pending="",bytes=0,ttftMs=null,terminal=null,thinking=false;
  const fragments=[];
  function consume(line){
    if(!line.trim())return;
    if(terminal)throw invalid();
    let part;
    try{part=JSON.parse(line);}catch{throw invalid();}
    // Ollama itself stops an answer that repeats one token over 100 times. That is a result of the model, not a
    // fault of the server: keep the partial answer as incomplete, like one cut off at the token limit.
    if(/token repeat limit reached/i.test(part?.error)&&(fragments.length||thinking)){
      terminal={done:true,done_reason:REPEAT_LIMIT};return;
    }
    // The server reports a failed load or run inside the stream. Its text is not kept, only its kind.
    if(part?.error)throw Object.assign(invalid("MODEL_LOAD_FAILED"),{streamError:/token repeat/i.test(part.error)?"Wiederholung":
      /runner|llama-server|terminated|EOF/i.test(part.error)?"Modellprozess":/pars|tool call|unmarshal/i.test(part.error)?"Antwortformat":"sonstiger"});
    if(typeof part?.done!=="boolean"||(!part.done&&!part.message))throw invalid();
    const message=part.message;
    if(message!==undefined&&(!message||typeof message!=="object"||Array.isArray(message)||
       message.content!==undefined&&typeof message.content!=="string"||
       message.thinking!==undefined&&typeof message.thinking!=="string"))throw invalid();
    if(message?.thinking)thinking=true;
    if(message?.content){
      if(!part.done&&ttftMs===null)ttftMs=performance.now()-start;
      fragments.push(message.content);
    }
    if(part.done)terminal=part;
  }
  function decode(chunk){
    try{return decoder.decode(chunk,{stream:chunk!==undefined});}catch{throw invalid();}
  }
  for await(const chunk of response.body){
    bytes+=chunk.byteLength;
    if(bytes>16*1024*1024)throw invalid();
    const lines=(pending+decode(chunk)).split("\n");
    pending=lines.pop();
    if(pending.length>2*1024*1024)throw invalid();
    for(const line of lines)consume(line);
  }
  consume(pending+decode());
  if(!terminal||!fragments.length&&!thinking)throw invalid();
  return {ttftMs,answer:{...terminal,message:{content:fragments.join(""),thinking}}};
}
// Parameters of the model package ("top_k   64" per line, "stop" may repeat).
function modelDefaults(value){
  if(typeof value!=="string")return null;
  const result={};
  for(const line of value.split("\n").slice(0,60)){
    const match=/^\s*([a-z][a-z0-9_]{0,40})\s+(.{1,200}?)\s*$/.exec(line);
    if(!match)continue;
    const [,key,raw]=match,plainText=raw.replace(/^"(.*)"$/,"$1"),number=Number(raw);
    const entry=raw==="true"||raw==="false"?raw==="true":Number.isFinite(number)?number:plainText;
    if(key==="stop")(result.stop??=[]).push(String(entry));else result[key]=entry;
  }
  return result;
}
export function createOllamaAdapter({baseUrl,fetchImpl=fetch,timeoutMs=700000}){
  const root=new URL(baseUrl);
  if(!["http:","https:"].includes(root.protocol)||root.username||root.password||root.search||root.hash||root.pathname!=="/")throw Error("Ungültige Ollama-Adresse");
  const hostname=root.hostname.replace(/\.$/,"");
  if(hostname==="ollama.com"||hostname.endsWith(".ollama.com"))throw Error("Ollama-Cloud ist für den lokalen Benchmark nicht zugelassen");
  const url=path=>new URL(path,root);
  async function request(path,body,signal,limit=timeoutMs,start){
    const timeout=AbortSignal.timeout(limit);
    // Fixed reasons only; the caller's abort keeps its own error.
    const failed=(error,code)=>signal?.aborted||error instanceof BenchmarkFailure?error:
      timeout.aborted?new BenchmarkFailure("TIMEOUT","Zeitlimit der Ollama-Anfrage überschritten",{cause:error}):
      new BenchmarkFailure(code,undefined,{cause:error});
    let response;
    try{response=await fetchImpl(url(path),{method:body?"POST":"GET",headers:body?{"Content-Type":"application/json"}:undefined,
      body:body?JSON.stringify(body):undefined,redirect:"error",dispatcher:longWaitDispatcher(),signal:signal?AbortSignal.any([signal,timeout]):timeout});}
    catch(error){throw failed(error,"OLLAMA_UNREACHABLE");}
    if(!response.ok)throw new BenchmarkFailure(body?.stream!==true?"OLLAMA_RESPONSE_INVALID":response.status===404?"MODEL_MISSING":
      response.status>=500?"MODEL_LOAD_FAILED":"OLLAMA_RESPONSE_INVALID","Ollama HTTP "+response.status);
    try{return await (body?.stream===true?readGeneration(response,start):response.json());}
    catch(error){throw failed(error,error instanceof SyntaxError?"OLLAMA_RESPONSE_INVALID":"OLLAMA_UNREACHABLE");}
  }
  async function residentModels(signal){
    const response=await request("/api/ps",null,signal,Math.min(timeoutMs,5000));
    if(!Array.isArray(response.models)||response.models.some(item=>!item||typeof(item.name||item.model)!=="string"||!(item.name||item.model).trim()||typeof item.digest!=="string"||!item.digest.trim()))
      throw new BenchmarkFailure("OLLAMA_RESPONSE_INVALID","Ollama-Speicherstatus nicht verfügbar");
    return response.models;
  }
  return {
    baseUrl:root.origin,
    serverFingerprint:createHash("sha256").update(root.origin).digest("hex"),
    // companion: the configured embedding model of a run with knowledge base.
    // It may stay resident next to the tested model, only with exactly the
    // name and digest of the run's fingerprint. Everything else is foreign.
    async assertExclusiveModel(model,digest,signal,{unloaded=false,companion}={}){
      const resident=await residentModels(signal);
      const allowed=item=>companion!==undefined&&(item.name||item.model)===companion.name&&item.digest===companion.digest;
      const models=resident.filter(item=>!allowed(item));
      if(resident.length-models.length>1)
        throw new BenchmarkFailure("FOREIGN_MODEL","Mehrdeutiger Speicherstatus des Embedding-Modells",{code:"BENCHMARK_MODEL_UNCONFIRMED"});
      if(models.some(item=>(item.name||item.model)!==model||item.digest!==digest)||models.length>1)
        throw new BenchmarkFailure("FOREIGN_MODEL","Fremdes oder abweichendes Modell auf dem Benchmark-Server geladen",{code:"BENCHMARK_MODEL_UNCONFIRMED"});
      if(unloaded&&models.length!==0)
        throw new BenchmarkFailure("MODEL_NOT_UNLOADED","Modell wurde nicht vollständig entladen",{code:"BENCHMARK_MODEL_UNCONFIRMED"});
      return models.length===1;
    },
    async inventory(signal){
      const [version,tags]=await Promise.all([request("/api/version",null,signal,10000),request("/api/tags",null,signal,10000)]);
      if(typeof version?.version!=="string"||!version.version.trim()||!Array.isArray(tags?.models))
        throw new BenchmarkFailure("OLLAMA_RESPONSE_INVALID","Ollama-Modellinventar nicht verfügbar");
      return {version:version.version,models:tags.models.filter(model=>!isRemoteOllamaModel(model.name,model)).map(model=>({name:model.name,digest:model.digest,size:model.size,quantization:model.details?.quantization_level??null}))};
    },
    async describeModel(model,signal){
      if(isRemoteOllamaModel(model))throw new BenchmarkFailure("MODEL_UNSUPPORTED","Remote-Ollama-Modell nicht zugelassen");
      const data=await request("/api/show",{model},signal,10000);
      if(isRemoteOllamaModel(model,data))throw new BenchmarkFailure("MODEL_UNSUPPORTED","Remote-Ollama-Modell nicht zugelassen");
      if(!Array.isArray(data?.capabilities)||data.capabilities.some(value=>typeof value!=="string"))
        throw new BenchmarkFailure("MODEL_UNSUPPORTED","Modellfähigkeiten nicht bestätigt");
      const thinkingValues=Array.isArray(data.thinking?.values)?data.thinking.values.filter(value=>typeof value==="boolean"||typeof value==="string"):null;
      const defaults=modelDefaults(data.parameters),info=data.details;
      return {capabilities:[...new Set(data.capabilities)],thinkingValues,...(defaults?{modelDefaults:defaults}:{}),
        ...(info?{details:{family:typeof info.family==="string"?info.family:null,parameterSize:typeof info.parameter_size==="string"?info.parameter_size:null}}:{})};
    },
    async modelResidency(model,digest,signal){
      const models=await residentModels(signal);
      const matches=models.filter(item=>item.name===model||item.model===model);
      if(matches.length>1||matches.some(item=>item.digest!==digest))
        throw Object.assign(Error("Geladenes Modell stimmt nicht mit Modell-Digest überein"),{code:"BENCHMARK_MODEL_RESIDENCY_MISMATCH"});
      const item=matches[0];
      const bytes=value=>Number.isSafeInteger(value)&&value>=0?value:null;
      return {loaded:!!item,residentModelBytes:item?bytes(item.size):null,residentVramBytes:item?bytes(item.size_vram):null,
        residentContextLength:item?bytes(item.context_length):null};
    },
    async generate({model,messages,format,options={},think,signal,timeout=timeoutMs}){
      if(isRemoteOllamaModel(model))throw new BenchmarkFailure("MODEL_UNSUPPORTED","Remote-Ollama-Modell nicht zugelassen");
      if(!Number.isSafeInteger(timeout)||timeout<1||timeout>3600000)throw Error("Ungültiges Modell-Zeitlimit");
      const body={model,messages,stream:true,options,keep_alive:"5m"};
      if(format!==undefined)body.format=format;
      if(think!==undefined)body.think=think;
      const start=performance.now(),{answer:response,ttftMs}=await request("/api/chat",body,signal,timeout,start);
      if(response.error||typeof response.message?.content!=="string")throw new BenchmarkFailure("OLLAMA_RESPONSE_INVALID","Ungültige Ollama-Antwort");
      if(response.message.thinking&&!response.message.content.trim())
        throw new BenchmarkFailure("MODEL_NO_ANSWER","Modell hat im Denkmodus keine Antwort geliefert");
      const ms=n=>Number.isFinite(n)&&n>=0?n/1e6:null;
      const count=n=>Number.isSafeInteger(n)&&n>=0?n:null;
      const generationMs=ms(response.eval_duration),outputTokens=count(response.eval_count);
      return {raw:response.message.content,done:response.done===true,doneReason:response.done_reason??null,
        loadMs:ms(response.load_duration),totalMs:ms(response.total_duration),wallMs:performance.now()-start,
        promptTokens:count(response.prompt_eval_count),outputTokens,generationMs,
        tokensPerSecond:generationMs>0&&outputTokens!==null?outputTokens/(generationMs/1000):null,
        ttftMs,cpu:null,gpu:null,ram:null,vram:null};
    },
    async unload(model,signal){await request("/api/chat",{model,messages:[],stream:false,keep_alive:0},signal);},
    // Works for embedding models too; the caller confirms by residency.
    async unloadModel(model,signal){await request("/api/generate",{model,keep_alive:0,stream:false},signal,30000);},
    // Before the first request of a run on this server: unload every resident
    // model (for example the production chatbot models with keep_alive -1).
    // /api/generate with keep_alive 0 and no prompt also unloads embedding
    // models. Returns the number unloaded; throws if the server is not empty.
    async unloadAll(signal){
      const models=await residentModels(signal);
      for(const item of models)await request("/api/generate",{model:item.name||item.model,keep_alive:0,stream:false},signal,30000);
      for(let attempt=0;attempt<20;attempt++){
        if(!(await residentModels(signal)).length)return models.length;
        await new Promise(resolve=>setTimeout(resolve,500));
      }
      throw new BenchmarkFailure("MODEL_NOT_UNLOADED","Geladene Modelle konnten nicht entladen werden",{code:"BENCHMARK_MODEL_UNCONFIRMED"});
    }
  };
}
