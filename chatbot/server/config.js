// chatbot/server/config.js
// Zentrale Konfiguration für den EINFO-Chatbot mit Multi-Modell Unterstützung

import {chatbotDatabaseRegistry} from "./database_registry.js";
import {currentChatbotBehavior} from "./chatbot_behavior_db.js";
const profileName = process.env.CHATBOT_PROFILE || "default";

import {SHIPPED_INDEX_MODEL,embeddingSettings} from "../../server/utils/knowledgeIndex.mjs";
import {normalizeTaskConfig,selectTaskConfig,getDefaultRagForTask,resolveLlmServerUrl,LOCAL_LLM_SERVER_ID} from "../../server/utils/llmTaskConfig.mjs";
export {normalizeTaskConfig,applyGlobalModelOverride,applyTaskUpdates,applyLlmServers,resolveLlmServerUrl,LOCAL_LLM_SERVER_ID,selectTaskConfig,GEO_RAG_EXCLUDE_DOC_TYPES,
  normalizeGeoConfig,mergeTaskGeoConfig,normalizeRagConfig,mergeTaskRagConfig,getDefaultRagForTask,DEFAULT_RAG_CONFIG,DEFAULT_RAG_BY_TASK} from "../../server/utils/llmTaskConfig.mjs";

async function readTaskConfig(){
  const result=await chatbotDatabaseRegistry.configPool.query("SELECT settings FROM public.chatbot_llm_tasks");
  return normalizeTaskConfig(result.rows[0]?.settings);
}

/**
 * Basis-Defaults
 */
const base = {
  dataDir: "../../server/data",

  // Verzeichnisse für Knowledge & Index (relativ zu chatbot/server/rag/), Index siehe server/utils/knowledgeIndex.mjs
  knowledgeDir: "../../knowledge",
  knowledgeIndexDir: "../../knowledge_index",
  knowledgeIndexLocalDir: "../../data/knowledge_index",

  // HTTP/LLM Basis
  llmBaseUrl: process.env.LLM_BASE_URL || "http://127.0.0.1:11434",
  
  // Legacy-Modell-Config (für Abwärtskompatibilität)
  llmChatModel: process.env.LLM_CHAT_MODEL || "llama3.1:8b",
  // Bei einem anderen Modell als dem des ausgelieferten Index muss der Index neu aufgebaut werden.
  llmEmbedModel: process.env.LLM_EMBED_MODEL || SHIPPED_INDEX_MODEL,
  // Schichten des Embedding-Modells auf der GPU; 0 = CPU, leer = Ollama entscheidet
  llmEmbedNumGpu: process.env.LLM_EMBED_NUM_GPU ? Number(process.env.LLM_EMBED_NUM_GPU) : null,

  // ============================================================
  // Task-basierte LLM-Konfiguration (aus Config geladen)
  // ============================================================
  // Task settings are fetched from Config at use time, not from a local file.
  
  // Differenzierte Timeouts (Fallbacks wenn Modell-Config keine hat)
  llmChatTimeoutMs: Number(process.env.LLM_CHAT_TIMEOUT_MS || "60000"),
  llmSimTimeoutMs: Number(process.env.LLM_SIM_TIMEOUT_MS || "300000"),
  llmEmbedTimeoutMs: Number(process.env.LLM_EMBED_TIMEOUT_MS || "30000"),
  llmRequestTimeoutMs: Number(process.env.LLM_TIMEOUT_MS || "240000"),
  
  // Llama-spezifische Parameter
  llmNumCtx: Number(process.env.LLM_NUM_CTX || "8192"),
  llmNumBatch: Number(process.env.LLM_NUM_BATCH || "512"),
  
  // Embedding Cache
  embeddingCacheSize: Number(process.env.EMBED_CACHE_SIZE || "200"),

  // Logging
  logDir: "../logs",
  enableDebugLogging: process.env.CHATBOT_DEBUG === "1",

  // Auto-Sim-Schritt
  autoStepMs: Number(process.env.CHATBOT_AUTO_STEP_MS || "120000"),

  // LLM Defaults
  defaultTemperature: Number(process.env.LLM_TEMP || "0.05"),
  defaultSeed: Number(process.env.LLM_SEED || "42"),

  // Vector-RAG Settings
  rag: {
    dim: Number(process.env.RAG_DIM || "1024"),
    indexMaxElements: Number(process.env.RAG_MAX_ELEM || "50000"),
    topK: Number(process.env.RAG_TOP_K || "10"),
    maxContextChars: Number(process.env.RAG_MAX_CTX || "4000"),
    scoreThreshold: Number(process.env.RAG_SCORE_THRESHOLD || "0.2")
  },

  // Prompt-Limits
  prompt: {
    maxBoardItems: Number(process.env.PROMPT_MAX_BOARD || "25"),
    maxAufgabenItems: Number(process.env.PROMPT_MAX_AUFGABEN || "50"),
    maxProtokollItems: Number(process.env.PROMPT_MAX_PROTOKOLL || "30")
  },

  // Memory-RAG Defaults
  memoryRag: {
    longScenarioMinItems: Number(process.env.MEM_RAG_LONG_MIN_ITEMS || "100"),
    maxAgeMinutes: Number(process.env.MEM_RAG_MAX_AGE_MIN || "720"),
    recencyHalfLifeMinutes: Number(process.env.MEM_RAG_HALF_LIFE_MIN || "120"),
    longScenarioTopK: Number(process.env.MEM_RAG_LONG_TOP_K || "12")
  },

  // JSON-Einstellungen
  jsonEnforce: true,
  jsonSanitizer: true
};


export const simulationConfig = {
  // ============================================================
  // Simulation Worker Konfiguration
  // ============================================================
  simulation: {
    workerIntervalMs: Number(process.env.SIM_WORKER_INTERVAL_MS || "60000"),
    maxRetries: Number(process.env.SIM_MAX_RETRIES || "3"),
    retryDelayMs: Number(process.env.SIM_RETRY_DELAY_MS || "5000"),
    mainServerUrl: process.env.MAIN_SERVER_URL || "http://localhost:4000",
    onlineRolesEndpoint: "/api/user/online-roles"
  }
  // HINWEIS: Feldnamen-Mapping, Rollen und Feuerwehr-Standorte sind in
  // field_mapper.js und simulation_helpers.js definiert (Single Source of Truth)
};

// ============================================================
// Simulation Behavior Defaults (ersetzt Magic Numbers)
// ============================================================
export const SIMULATION_DEFAULTS = {
  compression: {
    maxBoardItems: 25,
    maxAufgabenItems: 50,
    maxProtokollItems: 30,
    maxContentLength: 100
  },

  statusProgression: {
    // Wahrscheinlichkeit pro Schritt dass Task-Status fortschreitet
    probabilityPerStep: 0.3,
    // Max Anzahl Tasks die pro Rolle pro Schritt fortschreiten
    maxTasksPerRolePerStep: 2,
    // Mindestanzahl Schritte bevor Status wechselt
    minStepsBeforeChange: 1
  },

  s2Rules: {
    // Mindestanzahl Einsätze "In Bearbeitung" wenn S2 simuliert
    minIncidentsInProgress: 1
  },

  vehicleAssignment: {
    // Mindestanzahl Fahrzeuge pro Einsatz
    minVehiclesPerIncident: 1,
    // Max Entfernung in km für Fahrzeugzuweisung
    maxDistanceKm: 50
  },

  cache: {
    // Cache TTL für Disaster Context in Millisekunden
    disasterContextTTL: 30000,
    // Cache TTL für Learned Responses
    learnedResponsesTTL: 60000
  }
};

// ============================================================
// Schwierigkeitsgrad-Modifikatoren
// ============================================================
export const DIFFICULTY_MODIFIERS = {
  easy: {
    label: "Einfach",
    statusProgressionSpeed: 0.5,    // Tasks schreiten schneller fort
    entityMultiplier: 0.7,           // 30% weniger Entities
    llmTemperatureBoost: -0.1,       // Vorhersehbarer
    responseTimeMultiplier: 1.5      // Mehr Zeit für Antworten
  },

  medium: {
    label: "Mittel",
    statusProgressionSpeed: 0.3,
    entityMultiplier: 1.0,
    llmTemperatureBoost: 0,
    responseTimeMultiplier: 1.0
  },

  hard: {
    label: "Schwer",
    statusProgressionSpeed: 0.2,
    entityMultiplier: 1.3,
    llmTemperatureBoost: 0.1,
    responseTimeMultiplier: 0.8
  },

  extreme: {
    label: "Extrem",
    statusProgressionSpeed: 0.1,     // Tasks brauchen länger
    entityMultiplier: 1.8,           // 80% mehr Entities
    llmTemperatureBoost: 0.2,        // Unvorhersehbarer
    responseTimeMultiplier: 0.5      // Weniger Zeit
  }
};


/**
 * Profil-spezifische Overrides
 */
const profiles = {
  default: {
    // Standard-Profil nutzt base-Werte
  },
  llama_8b_gpu: {
    llmChatModel: "llama3.1:8b",
    defaultTemperature: 0.25,
    rag: {
      topK: 5,
      maxContextChars: 2500,
      scoreThreshold: 0.35
    }
  },
  mixtral_gpu: {
    llmChatModel: "mixtral_einfo",
    llmEmbedModel: process.env.LLM_EMBED_MODEL || "nomic-embed-text",
    rag: {
      dim: 768,
      topK: 8
    }
  }
};

const profileConfig = profiles[profileName] || profiles.default;
const activeProfile = profiles[profileName] ? profileName : "default";

/**
 * CONFIG = base + profileConfig (deep merge für rag/memoryRag/prompt)
 */
export const CONFIG = {
  ...base,
  ...profileConfig,
  rag: {
    ...base.rag,
    ...(profileConfig.rag || {})
  },
  memoryRag: {
    ...base.memoryRag,
    ...(profileConfig.memoryRag || {})
  },
  prompt: {
    ...base.prompt,
    ...(profileConfig.prompt || {})
  },
  profile: activeProfile
};


// Capture base deployment/index settings before installing request-policy getters.
// Actual AI requests obtain validated Config settings before running.
// Den Chatbot startet der Hauptserver mit dem im Adminpanel gewählten Embedding-Modell (LLM_EMBED_MODEL). Im
// Hauptserver selbst (KI-Modellbenchmark) kann die Auswahl wechseln und wird vor jeder Suche übernommen.
let embeddingChoice=null;
export function applyEmbeddingSettings(config){
  const settings=embeddingSettings(config);
  embeddingChoice=settings.chosen?settings:null;
}
const staticEmbedModel=CONFIG.llmEmbedModel,staticEmbedNumGpu=CONFIG.llmEmbedNumGpu;
const staticRag=CONFIG.rag,staticMemory=CONFIG.memoryRag,staticPrompt=CONFIG.prompt,staticSeed=CONFIG.defaultSeed;
Object.defineProperties(CONFIG,{
  llmEmbedModel:{enumerable:true,get(){return embeddingChoice?.model??staticEmbedModel;}},
  llmEmbedNumGpu:{enumerable:true,get(){return embeddingChoice?embeddingChoice.numGpu:staticEmbedNumGpu;}},
  rag:{enumerable:true,get(){const p=currentChatbotBehavior();return p?{...staticRag,topK:p.ragTopK,maxContextChars:p.ragMaxContextChars,scoreThreshold:p.ragScoreThreshold}:staticRag;}},
  memoryRag:{enumerable:true,get(){const p=currentChatbotBehavior();return p?{longScenarioMinItems:p.memoryLongScenarioMinItems,maxAgeMinutes:p.memoryMaxAgeMinutes,recencyHalfLifeMinutes:p.memoryRecencyHalfLifeMinutes,longScenarioTopK:p.memoryLongScenarioTopK}:staticMemory;}},
  prompt:{enumerable:true,get(){const p=currentChatbotBehavior();return p?{maxBoardItems:p.promptMaxBoardItems,maxAufgabenItems:p.promptMaxTasks,maxProtokollItems:p.promptMaxProtocol}:staticPrompt;}},
  ownDistrict:{enumerable:true,get(){return currentChatbotBehavior()?.ownDistrict??"";}},
  defaultSeed:{enumerable:true,get(){return currentChatbotBehavior()?.defaultSeed??staticSeed;}},
});

// ============================================================
// Runtime-Task-Management (zur Laufzeit änderbar)
// ============================================================

export async function getTaskConfig(taskType){return selectTaskConfig(await readTaskConfig(),taskType);}
export const getModelForTask=getTaskConfig;
export async function getAllTaskConfigs(){
  const config=await readTaskConfig();
  const tasks=Object.fromEntries(Object.keys(config.tasks).map(key=>[key,{rag:getDefaultRagForTask(key)}]));
  return {...config,defaults:{tasks}};
}
// ============================================================
// Ollama-Server je Aufgabe (Adminpanel → KI-Modell-Verwaltung → Ollama-Server)
// ============================================================

/** Adresse für eine Server-Kennung; ohne Kennung oder "local" = LLM_BASE_URL. */
export async function getLlmServerBaseUrl(serverId){
  if(!serverId||serverId===LOCAL_LLM_SERVER_ID)return CONFIG.llmBaseUrl;
  const config=await readTaskConfig();
  const url=resolveLlmServerUrl(config,serverId);
  if(!url)throw Object.assign(Error("Unbekannter Ollama-Server: "+serverId),{status:404});
  return url;
}

/** Ollama-Adresse einer Aufgabe (aus deren Task-Config). */
export function llmBaseUrlFor(taskConfig){
  return taskConfig?.baseUrl||CONFIG.llmBaseUrl;
}

/** Alle Server inkl. "local" (für Modellliste/Verbindungstest/Modellprüfung). */
export async function listLlmServers(){
  const config=await readTaskConfig();
  return [{id:LOCAL_LLM_SERVER_ID,label:"Lokal",baseUrl:CONFIG.llmBaseUrl},...config.servers];
}

// Embeddings werden sehr oft aufgerufen (Index-Aufbau, RAG je Anfrage) – Adresse kurz zwischenspeichern,
// damit nicht jede Einbettung eine DB-Abfrage auslöst. Änderungen im Adminpanel wirken nach spätestens 10 s.
const EMBED_URL_TTL_MS=10000;
let embedUrlCache={url:null,at:0};
export async function getEmbeddingBaseUrl(){
  // Index-Builder (eigener Prozess ohne Config-DB): Server wird vom Hauptserver aufgelöst übergeben
  if(process.env.EINFO_INGEST_EMBED_BASE_URL)return process.env.EINFO_INGEST_EMBED_BASE_URL;
  if(embedUrlCache.url&&Date.now()-embedUrlCache.at<EMBED_URL_TTL_MS)return embedUrlCache.url;
  let url=CONFIG.llmBaseUrl;
  try{
    const config=await readTaskConfig();
    url=resolveLlmServerUrl(config,config.embedding?.server)||CONFIG.llmBaseUrl;
  }catch(err){
    // KI-Konfiguration (DB) nicht lesbar: Embeddings wie bisher lokal statt ganz auszufallen
    console.warn("[config] Embedding-Server nicht ermittelbar, verwende lokalen Ollama:",err?.message||err);
  }
  embedUrlCache={url,at:Date.now()};
  return url;
}
export function resetEmbeddingBaseUrlCache(){embedUrlCache={url:null,at:0};}

export async function updateTaskConfig(){throw Object.assign(Error("LLM-Konfiguration im EINFO-Adminpanel ändern"),{status:403});}
export const setGlobalModelOverride=updateTaskConfig;

// Geo-Config Utilities (benötigt von situation_analyzer u.a.)


// RAG-Config Utilities


// Legacy-Kompatibilität
export const setTaskModel = (taskType, modelKey) => updateTaskConfig(taskType, { model: modelKey });
export const getAllModels = async () => ({tasks:(await getAllTaskConfigs()).tasks});
export const setActiveModel = setGlobalModelOverride;
export const getActiveModelConfig = getAllTaskConfigs;
