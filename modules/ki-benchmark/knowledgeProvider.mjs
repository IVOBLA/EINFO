// Stabschat with the real knowledge base (decision 22.12.2026). Retrieval runs
// in Core through the production query router in its isolated mode: same
// intent detection, vector search, formatting and limits as /api/chat, but no
// session, memory, weather, gauge, board or live Geo data. Only documents of
// the knowledge index enter prompt, result and Prüfpaket.
import {BenchmarkFailure,failureCode} from "./failureCatalog.mjs";
import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {CONFIG,applyEmbeddingSettings} from "../../chatbot/server/config.js";
import {runWithChatbotBehavior} from "../../chatbot/server/chatbot_behavior_db.js";
import {getEnhancedContext} from "../../chatbot/server/rag/query_router.js";
import {describeKnowledgeIndex,getKnowledgeContextWithSources} from "../../chatbot/server/rag/rag_vector.js";
import {normalizeTaskConfig,resolveLlmServerUrl,normalizeGeoConfig,GEO_RAG_EXCLUDE_DOC_TYPES} from "../../server/utils/llmTaskConfig.mjs";
import {EMBEDDING_RELOADED,embeddingReloaded} from "../../server/utils/knowledgeIndex.mjs";
import {createOllamaAdapter} from "./ollama.mjs";
import {modelKey} from "./modelInventory.mjs";

const conflict=(message,code)=>new BenchmarkFailure(code?"KNOWLEDGE_CHANGED":"KNOWLEDGE_UNAVAILABLE",message,{status:409,...(code?{code}:{})});
const sha=/^[a-f0-9]{64}$/;
const count=value=>Number.isSafeInteger(value)&&value>0;
const text=value=>typeof value==="string"&&value.trim()!==""&&value.length<=300;
export const KNOWLEDGE_CHANGED="nicht vergleichbar – Wissensbasis geändert";
export const KNOWLEDGE_OUTDATED="Wissensbasis, Embedding-Modell oder Suchgrenzen wurden seit der Planung geändert. Lauf neu planen.";
// A model switch may need to evict and reload the embedding model on 8 GB VRAM.
const EMBEDDING_TIMEOUT_MS=120000;

// Canonical key order: the plan is stored as jsonb, which reorders keys.
const canonical=value=>value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const seal=value=>({...value,digest:createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex")});
const plain=(value,keys)=>!!value&&typeof value==="object"&&!Array.isArray(value)&&
  isDeepStrictEqual(Object.keys(value).sort(),[...keys].sort());
// Structure and self-consistency of a stored fingerprint, not its currency.
export function validKnowledgeFingerprint(value){
  if(!plain(value,["embedding","index","limits","digest"]))return false;
  const {embedding:e,index:i,limits:l,digest}=value;
  return plain(e,["name","digest","serverId","serverFingerprint"])&&[e.name,e.digest,e.serverId].every(text)&&sha.test(e.serverFingerprint)&&
    plain(i,["documents","chunks","digest"])&&count(i.documents)&&count(i.chunks)&&sha.test(i.digest)&&
    plain(l,["topK","maxContextChars","scoreThreshold"])&&Object.values(l).every(Number.isFinite)&&
    seal({embedding:e,index:i,limits:l}).digest===digest;
}
// Empty fictional Geo source: a question that production routes to the Geo
// database never reads real addresses here.
export const emptyGeo=Object.freeze({
  async listPoi({includeTotal}={}){return includeTotal?{rows:[],total:0}:[];},
  async nearestPoi(){return [];},
  async listByMunicipality(){return [];},
  async findMunicipality(){return null;}
});
// The router cuts the assembled context to the chat task limit after the
// search. Record only what the model received; the last chunk may be partial.
export function chunksInContext(chunks,context){
  const marker="\n... (gekürzt)",cut=context.endsWith(marker);
  const body=cut?context.slice(0,-marker.length):context,kept=[];
  for(const chunk of chunks){
    if(body.includes(chunk.text)){kept.push(chunk);continue;}
    let length=cut?Math.min(chunk.text.length,body.length):0;
    while(length>0&&!body.endsWith(chunk.text.slice(0,length)))length--;
    if(length>=20)kept.push({...chunk,text:chunk.text.slice(0,length)});
  }
  return kept;
}
export const evidenceOf=(chunks,context)=>chunksInContext(chunks,context).map(({id,fileName,text,score,structured,reason})=>({id,fileName,text,
  score:Number.isFinite(score)?Math.round(score*10000)/10000:null,structured,reason}));
export function createKnowledgeProvider({loadConfiguration,localBaseUrl,readBehavior,
  createClient=baseUrl=>createOllamaAdapter({baseUrl}),describeIndex=describeKnowledgeIndex}){
  if(typeof loadConfiguration!=="function"||typeof readBehavior!=="function"||typeof localBaseUrl!=="string")
    throw TypeError("Wissensbasis-Anbindung nicht vollständig konfiguriert");
  async function current(signal){
    signal?.throwIfAborted();
    const config=normalizeTaskConfig(await loadConfiguration());
    const serverId=config.embedding?.server||"local";
    const baseUrl=serverId==="local"?localBaseUrl:resolveLlmServerUrl(config,serverId);
    if(!baseUrl)throw conflict("Konfigurierter Embedding-Server nicht verfügbar");
    applyEmbeddingSettings(config);
    const index=await describeIndex();
    if(index?.usable!==true||!sha.test(index.digest??""))
      throw conflict("Wissensindex fehlt oder passt nicht zum Embedding-Modell. Im Adminpanel „Indexierung starten“ ausführen.");
    const client=createClient(baseUrl);
    const inventory=await client.inventory(signal);
    const found=inventory.models.filter(model=>modelKey(model.name)===modelKey(index.configuredModel));
    if(found.length!==1||!text(found[0].digest))throw conflict("Embedding-Modell nicht eindeutig installiert: "+index.configuredModel);
    if(embeddingReloaded(index.embedDigest,found[0].digest))throw conflict(EMBEDDING_RELOADED);
    // Effective limits of the production search (chatbot behaviour settings).
    const limits=await runWithChatbotBehavior(async()=>{
      const {topK,maxContextChars,scoreThreshold}=CONFIG.rag;
      return {topK,maxContextChars,scoreThreshold};
    },readBehavior);
    const fingerprint=seal({
      embedding:{name:found[0].name,digest:found[0].digest,serverId,serverFingerprint:client.serverFingerprint},
      index:{documents:index.documents,chunks:index.chunks,digest:index.digest},limits});
    if(!validKnowledgeFingerprint(fingerprint))throw conflict("Fingerabdruck der Wissensbasis unvollständig");
    return {fingerprint,baseUrl};
  }
  async function verify(expected,signal){
    if(!validKnowledgeFingerprint(expected))throw conflict("Fingerabdruck der Wissensbasis fehlt im Laufplan");
    const actual=await current(signal);
    if(!isDeepStrictEqual(actual.fingerprint,JSON.parse(JSON.stringify(expected))))
      throw conflict(KNOWLEDGE_OUTDATED,"BENCHMARK_KNOWLEDGE_CHANGED");
    return actual;
  }
  return Object.freeze({
    async fingerprint({signal}={}){return (await current(signal)).fingerprint;},
    verify:async({expected,signal})=>{await verify(expected,signal);},
    // End of a run: also free the embedding model when it runs on another
    // server than the last tested model. An unreachable server cannot hold up
    // the release of the maintenance (Ollama unloads idle models itself); a
    // model that stays resident although unloading was confirmed does.
    async release({expected}){
      const config=normalizeTaskConfig(await loadConfiguration()),{name,digest,serverId,serverFingerprint}=expected.embedding;
      const baseUrl=serverId==="local"?localBaseUrl:resolveLlmServerUrl(config,serverId);
      const client=baseUrl&&createClient(baseUrl);
      if(!client||client.serverFingerprint!==serverFingerprint)return false;
      try{
        if(!(await client.modelResidency(name,digest)).loaded)return true;
        await client.unloadModel(name);
      }catch{return false;}
      for(let attempt=0;attempt<20;attempt++){
        let state;
        try{state=await client.modelResidency(name,digest);}catch{return false;}
        if(!state.loaded)return true;
        await new Promise(resolve=>setTimeout(resolve,500));
      }
      throw new BenchmarkFailure("MODEL_NOT_UNLOADED","Embedding-Modell konnte nicht entladen werden",{code:"BENCHMARK_MODEL_UNCONFIRMED"});
    },
    async retrieve({question,expected,taskConfig,signal,task="chat"}){
      const {baseUrl}=await verify(expected,signal);
      let chunks=[];
      const failed=error=>{
        // The caller's abort and known reasons stay; everything else is a failed search.
        if(signal?.aborted||failureCode(error)!=="UNKNOWN"||error?.code==="ISOLATED_QUERY_UNSUPPORTED")throw error;
        throw new BenchmarkFailure("KNOWLEDGE_UNAVAILABLE",error?.message,{cause:error});
      };
      const search={strict:true,onChunks:used=>{chunks=used;},
        // No embedding cache: every case of every profile embeds its question
        // like a new question in production, so measured times stay fair.
        embedding:{baseUrl,timeoutMs:EMBEDDING_TIMEOUT_MS,signal,cache:false}};
      // The situation chat of ESAS calls the vector search directly, with the
      // limits of its own task (answerQuestion in situation_analyzer.js).
      if(task==="situation-question"){
        const rag=taskConfig.rag??{},geoDb=normalizeGeoConfig(taskConfig.geo).geoSource==="db";
        const {context}=rag.enabled===false?{context:""}:await runWithChatbotBehavior(()=>getKnowledgeContextWithSources(question,{topK:rag.knowledgeTopK??3,
          maxChars:rag.knowledgeMaxChars??1500,threshold:rag.knowledgeScoreThreshold??0.2,filters:geoDb?{excludeDocTypes:GEO_RAG_EXCLUDE_DOC_TYPES}:{},glossary:true,...search}),readBehavior).catch(failed);
        signal?.throwIfAborted();
        return {context,intent:"situation",fingerprint:expected.digest,chunks};
      }
      const {context,intent}=await runWithChatbotBehavior(()=>getEnhancedContext(question,{
        scopeQuestions:[question],taskType:"chat",maxChars:taskConfig.rag?.totalMaxChars??3000,rag:taskConfig.rag,
        isolated:{taskConfig,geo:emptyGeo,knowledge:search}
      }),readBehavior).catch(failed);
      signal?.throwIfAborted();
      return {context,intent:intent.type,fingerprint:expected.digest,
        chunks:evidenceOf(chunks,context)};
    }
  });
}
