import {createHash} from "node:crypto";
import {normalizeTaskConfig,selectTaskConfig,resolveLlmServerUrl} from "../../server/utils/llmTaskConfig.mjs";
import {configTask} from "./profiles.mjs";
import {assertBenchmarkModelCapabilities,createOllamaAdapter,isRemoteOllamaModel} from "./ollama.mjs";
const invalid=()=>Object.assign(Error("Ungültige Modellabfrage"),{status:400});
const validString=(v,n)=>typeof v==="string"&&v.length<=n&&!!v.trim()&&!/[\x00-\x1f]/.test(v);
export const modelKey=name=>name.lastIndexOf(":")>name.lastIndexOf("/")?name:name+":latest";
export const inventoryId=(client,version,m)=>createHash("sha256").update(JSON.stringify([
  client.serverFingerprint,version,m.name,m.digest])).digest("hex");

// No inference, pull, unload or arbitrary host. Resolve the real configured
// server on every call, then inspect installed names in bounded pages.
export async function inspectModels({request,loadConfiguration,loadSummaryOverrides,localBaseUrl,
  createClient=baseUrl=>createOllamaAdapter({baseUrl,timeoutMs:8000})}){
  const {task,serverId,offset=0}=request??{};
  if(!["chat","summarization","situation-question","analysis","start","operations","rag","scan"].includes(task)||!Number.isSafeInteger(offset)||offset<0||
    offset%20||Object.keys(request).some(k=>!["task","serverId","offset"].includes(k)))throw invalid();
  const config=normalizeTaskConfig(await loadConfiguration());
  const current=selectTaskConfig(config,configTask(task));
  const summary=task==="summarization"?await loadSummaryOverrides():null;
  const baseline={serverId:current.server,name:summary?.model||current.model,timeoutMs:summary?.timeout??current.timeout};
  const servers=[{id:"local",label:"Lokal"},...config.servers.map(({id,label})=>({id,label}))];
  if(serverId===undefined&&!offset)return {servers,baseline};
  if(!servers.some(s=>s.id===serverId))throw invalid();
  const client=createClient(serverId==="local"?localBaseUrl:resolveLlmServerUrl(config,serverId));
  const signal=AbortSignal.timeout(20000);
  const {models,version}=await client.inventory(signal);
  if(!validString(version,128)||!Array.isArray(models)||models.length>10000)throw Error("Ungültiges Inventar");
  const counts=new Map();
  for(const m of models)if(validString(m?.name,200)){
    const k=modelKey(m.name);counts.set(k,(counts.get(k)??0)+1);
  }
  const eligible=[];
  for(const m of models.slice(offset,offset+20)){
    if(!validString(m?.name,200)||counts.get(modelKey(m.name))!==1||!(/^[a-f0-9]{64}$/i).test(m.digest)||
      isRemoteOllamaModel(m.name,m))continue;
    try{
      const details=await client.describeModel(m.name,signal);
      if(isRemoteOllamaModel(m.name,details))continue;
      const thinking=details.capabilities.includes("thinking");
      // The production scan path always sends think:false.
      assertBenchmarkModelCapabilities(task,details,task!=="scan"&&current.think===true&&thinking);
      eligible.push({name:m.name,digest:m.digest,inventoryId:inventoryId(client,version,m),
        size:Number.isSafeInteger(m.size)&&m.size>0?m.size:null,
        quantization:validString(m.quantization,40)?m.quantization:null,thinking});
    }catch{signal.throwIfAborted();}
  }
  signal.throwIfAborted();
  const inspected=Math.max(0,Math.min(20,models.length-offset));
  return {servers,baseline,serverId,version,models:eligible,excluded:inspected-eligible.length,
    nextOffset:offset+20<models.length?offset+20:null};
}
