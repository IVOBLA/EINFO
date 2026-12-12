// Local/configured Ollama adapter; never downloads models or changes task configuration.
import {performance} from "node:perf_hooks";
export function createOllamaAdapter({baseUrl,fetchImpl=fetch,timeoutMs=700000}){
  const root=new URL(baseUrl);
  if(!["http:","https:"].includes(root.protocol)||root.username||root.password||root.search||root.hash||root.pathname!=="/")throw Error("Ungültige Ollama-Adresse");
  const url=path=>new URL(path,root);
  async function request(path,body,signal,limit=timeoutMs){
    const timeout=AbortSignal.timeout(limit);
    const response=await fetchImpl(url(path),{method:body?"POST":"GET",headers:body?{"Content-Type":"application/json"}:undefined,
      body:body?JSON.stringify(body):undefined,redirect:"error",signal:signal?AbortSignal.any([signal,timeout]):timeout});
    if(!response.ok)throw Error("Ollama HTTP "+response.status);
    return response.json();
  }
  async function residentModels(signal){
    const response=await request("/api/ps",null,signal,Math.min(timeoutMs,5000));
    if(!Array.isArray(response.models)||response.models.some(item=>!item||typeof(item.name||item.model)!=="string"||!(item.name||item.model).trim()||typeof item.digest!=="string"||!item.digest.trim()))
      throw Error("Ollama-Speicherstatus nicht verfügbar");
    return response.models;
  }
  return {
    baseUrl:root.origin,
    async assertExclusiveModel(model,digest,signal,{unloaded=false}={}){
      const models=await residentModels(signal);
      if(models.some(item=>(item.name||item.model)!==model||item.digest!==digest)||models.length>1)
        throw Object.assign(Error("Fremdes oder abweichendes Modell auf dem Benchmark-Server geladen"),{code:"BENCHMARK_MODEL_UNCONFIRMED"});
      if(unloaded&&models.length!==0)
        throw Object.assign(Error("Modell wurde nicht vollständig entladen"),{code:"BENCHMARK_MODEL_UNCONFIRMED"});
      return models.length===1;
    },
    async inventory(signal){
      const [version,tags]=await Promise.all([request("/api/version",null,signal),request("/api/tags",null,signal)]);
      return {version:version.version,models:(tags.models||[]).map(model=>({name:model.name,digest:model.digest,size:model.size,quantization:model.details?.quantization_level??null}))};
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
    async generate({model,messages,format,options={},think,signal}){
      const body={model,messages,stream:false,options,keep_alive:"5m"};
      if(format!==undefined)body.format=format;
      if(think!==undefined)body.think=think;
      const start=performance.now(),response=await request("/api/chat",body,signal);
      if(response.error||typeof response.message?.content!=="string")throw Error("Ungültige Ollama-Antwort");
      const ms=n=>Number.isFinite(n)&&n>=0?n/1e6:null;
      const count=n=>Number.isSafeInteger(n)&&n>=0?n:null;
      const generationMs=ms(response.eval_duration),outputTokens=count(response.eval_count);
      return {raw:response.message.content,done:response.done===true,doneReason:response.done_reason??null,
        loadMs:ms(response.load_duration),totalMs:ms(response.total_duration),wallMs:performance.now()-start,
        promptTokens:count(response.prompt_eval_count),outputTokens,generationMs,
        tokensPerSecond:generationMs>0&&outputTokens!==null?outputTokens/(generationMs/1000):null,
        ttftMs:null,cpu:null,gpu:null,ram:null,vram:null};
    },
    async unload(model,signal){await request("/api/chat",{model,messages:[],stream:false,keep_alive:0},signal);}
  };
}
