import test from "node:test";
import assert from "node:assert/strict";
import {chatbotIngestEnvironment} from "../utils/chatbotIngestEnvironment.mjs";
import {SHIPPED_INDEX_MODEL,embeddingEnvironment,embeddingSettings} from "../utils/knowledgeIndex.mjs";
import {embeddingSwitch} from "../chatbotRunner.js";
import {getEmbeddingBaseUrl} from "../../chatbot/server/config.js";

const source={LLM_BASE_URL:"http://localhost:11435",EINFO_INGEST_EMBED_BASE_URL:"http://stale:11434",
  EINFO_DB_CHATBOT_CONFIG_PASSWORD:"secret",EINFO_DB_CONFIG_USER:"admin",PGPASSWORD:"secret",PATH:"/usr/bin"};
const settings={tasks:{},servers:[{id:"remote",label:"KI extern",baseUrl:"http://192.168.10.20:11434/"}],
  embedding:{server:"remote"}};
test("Ingest verwendet externen Embedding-Server ohne DB-Zugangsdaten",async()=>{
  const env=chatbotIngestEnvironment(settings,source);
  assert.deepEqual(env,{LLM_BASE_URL:source.LLM_BASE_URL,PATH:source.PATH,EINFO_INGEST_GEO:"0",
    EINFO_INGEST_EMBED_BASE_URL:"http://192.168.10.20:11434"});
  const previous=process.env.EINFO_INGEST_EMBED_BASE_URL;
  try{
    process.env.EINFO_INGEST_EMBED_BASE_URL=env.EINFO_INGEST_EMBED_BASE_URL;
    assert.equal(await getEmbeddingBaseUrl(),env.EINFO_INGEST_EMBED_BASE_URL);
  }finally{
    if(previous===undefined)delete process.env.EINFO_INGEST_EMBED_BASE_URL;
    else process.env.EINFO_INGEST_EMBED_BASE_URL=previous;
  }
});
test("Lokale Auswahl überschreibt veraltete Ingest-URL und braucht keinen Config-DB-Zugriff",()=>{
  const local={...settings,embedding:{server:"local"}};
  assert.equal(chatbotIngestEnvironment(local,source).EINFO_INGEST_EMBED_BASE_URL,source.LLM_BASE_URL);
  assert.equal(chatbotIngestEnvironment(local,{}).EINFO_INGEST_EMBED_BASE_URL,"http://127.0.0.1:11434");
});
test("Adressdaten kommen nur in den Index, wenn eine Aufgabe sie aus dem RAG liest",()=>{
  assert.equal(chatbotIngestEnvironment(settings,source).EINFO_INGEST_GEO,"0");
  const fromRag={...settings,tasks:{chat:{geo:{geoSource:"both"}}}};
  assert.equal(chatbotIngestEnvironment(fromRag,source).EINFO_INGEST_GEO,"1");
});
test("Defekte LLM-Konfiguration verhindert Ingest statt still auf lokalen Server zu fallen",()=>{
  assert.throws(()=>chatbotIngestEnvironment(null,source),{status:503});
});

test("Embedding-Modell aus dem Adminpanel geht vor server/.env, ohne Auswahl bleibt server/.env unverändert",()=>{
  const env={LLM_EMBED_MODEL:"bge-m3"},chosen={...settings,embedding:{server:"local",model:"qwen3-embedding:4b"}};
  assert.deepEqual(embeddingSettings(settings,env),{chosen:null,model:"bge-m3",numGpu:null});
  assert.equal(embeddingSettings(null,{}).model,SHIPPED_INDEX_MODEL);
  assert.deepEqual(embeddingEnvironment(settings,env),{});
  assert.deepEqual(embeddingEnvironment(chosen,env),{LLM_EMBED_MODEL:"qwen3-embedding:4b",LLM_EMBED_NUM_GPU:"0"});
  assert.equal(embeddingEnvironment(chosen,{LLM_EMBED_NUM_GPU:"99"}).LLM_EMBED_NUM_GPU,"99");
  assert.equal(chatbotIngestEnvironment(chosen,{...source,...env}).LLM_EMBED_MODEL,"qwen3-embedding:4b");
  assert.equal(chatbotIngestEnvironment(settings,{...source,...env}).LLM_EMBED_MODEL,"bge-m3");
});
test("Nach dem Index-Aufbau startet nur ein Chatbot mit anderem Modell neu, nie während einer Simulation",()=>{
  const state={running:true,workerRunning:false,current:"bge-m3",next:"qwen3-embedding:4b"};
  assert.equal(embeddingSwitch(state),"restart");
  assert.equal(embeddingSwitch({...state,workerRunning:true}),"manual");
  assert.equal(embeddingSwitch({...state,running:false}),"none");
  assert.equal(embeddingSwitch({...state,next:"bge-m3:latest"}),"none");
});
