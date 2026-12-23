// Pure task-config validation and defaults shared by the main server and the chatbot.
const DEFAULT_GEO_CONFIG = {
  bboxFilterEnabled: true,
  bboxFilterMode: "both",
  bboxFilterDocTypes: ["address", "poi", "building"],
  geoScope: "BBOX",  // "BBOX" = nur Einsatzbereich, "GLOBAL" = gesamtes Wissen
  geoSource: "db"    // "db" = Geo nur aus PostGIS, "rag" = nur RAG, "both" = beides
};

const GEO_FILTER_MODES = new Set(["request_only", "auto_municipality", "both"]);
const GEO_FILTER_DOC_TYPES = new Set(["address", "poi", "building"]);
const GEO_SCOPES = new Set(["BBOX", "GLOBAL"]);
const GEO_SOURCES = new Set(["db", "rag", "both"]);
// Doc-Typen, die bei geoSource="db" NICHT mehr aus dem RAG kommen (nur PostGIS)
export const GEO_RAG_EXCLUDE_DOC_TYPES = ["address", "poi", "building", "geo_address"];

// ============================================================
// RAG-Config: Defaults, Merge, Normalize
// ============================================================

const DEFAULT_RAG_CONFIG = {
  enabled: true,
  knowledgeTopK: 8,
  knowledgeMaxChars: 6000,
  knowledgeScoreThreshold: 0.2,
  knowledgeUseMMR: true,
  sessionTopK: 6,
  sessionMaxChars: 3000,
  disasterSummaryMaxLength: 2000,
  operationalMaxChars: 10000, // Einsatzdaten im Lage-Chat und in der Lageanalyse
  totalMaxChars: 10000
};
export const OPERATIONAL_MAX_CHARS_RANGE = [2500, 30000];

const DEFAULT_RAG_BY_TASK = {
  "situation-question": {
    knowledgeTopK: 12,
    knowledgeMaxChars: 8000,
    sessionTopK: 8,
    sessionMaxChars: 4000,
    disasterSummaryMaxLength: 2500,
    operationalMaxChars: 12000,
    totalMaxChars: 12000
  },
  "analysis": {
    knowledgeTopK: 10,
    knowledgeMaxChars: 7000,
    sessionTopK: 6,
    sessionMaxChars: 3000,
    totalMaxChars: 11000
  },
  "chat": {
    knowledgeTopK: 6,
    knowledgeMaxChars: 4500,
    sessionTopK: 4,
    sessionMaxChars: 2000,
    totalMaxChars: 7000
  },
  "simulation": {
    knowledgeTopK: 8,
    knowledgeMaxChars: 6000,
    sessionTopK: 6,
    sessionMaxChars: 3000,
    totalMaxChars: 10000
  }
};

const RAG_NUMBER_FIELDS = new Set([
  "knowledgeTopK", "knowledgeMaxChars", "knowledgeScoreThreshold",
  "sessionTopK", "sessionMaxChars", "disasterSummaryMaxLength", "operationalMaxChars", "totalMaxChars"
]);

/**
 * Clamp + sanitize a single RAG config value
 */
function clampRagValue(key, value) {
  if (key === "knowledgeScoreThreshold") {
    const v = Number(value);
    return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : DEFAULT_RAG_CONFIG[key];
  }
  if (key === "knowledgeTopK" || key === "sessionTopK") {
    const v = Math.round(Number(value));
    return Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : DEFAULT_RAG_CONFIG[key];
  }
  if (key === "operationalMaxChars") {
    const v = Math.round(Number(value));
    return Number.isFinite(v) ? Math.max(OPERATIONAL_MAX_CHARS_RANGE[0], Math.min(OPERATIONAL_MAX_CHARS_RANGE[1], v)) : DEFAULT_RAG_CONFIG[key];
  }
  if (key === "knowledgeMaxChars" || key === "sessionMaxChars" ||
      key === "disasterSummaryMaxLength" || key === "totalMaxChars") {
    const v = Math.round(Number(value));
    return Number.isFinite(v) ? Math.max(0, Math.min(50000, v)) : DEFAULT_RAG_CONFIG[key];
  }
  return value;
}

/**
 * Normalize a raw RAG config: fill missing fields from defaults, clamp values
 */
function normalizeRagConfig(input) {
  if (!input || typeof input !== "object") {
    return { ...DEFAULT_RAG_CONFIG };
  }
  const result = {};
  for (const key of Object.keys(DEFAULT_RAG_CONFIG)) {
    if (key === "enabled") {
      result.enabled = typeof input.enabled === "boolean" ? input.enabled : DEFAULT_RAG_CONFIG.enabled;
    } else if (key === "knowledgeUseMMR") {
      result.knowledgeUseMMR = typeof input.knowledgeUseMMR === "boolean" ? input.knowledgeUseMMR : DEFAULT_RAG_CONFIG.knowledgeUseMMR;
    } else if (RAG_NUMBER_FIELDS.has(key)) {
      result[key] = (input[key] !== undefined && input[key] !== null)
        ? clampRagValue(key, input[key])
        : DEFAULT_RAG_CONFIG[key];
    } else {
      result[key] = input[key] ?? DEFAULT_RAG_CONFIG[key];
    }
  }
  return result;
}

/**
 * Merge base RAG config with override, then normalize
 */
function mergeTaskRagConfig(baseRag, overrideRag) {
  if (!overrideRag || typeof overrideRag !== "object") {
    return normalizeRagConfig(baseRag);
  }
  const merged = { ...normalizeRagConfig(baseRag) };
  for (const key of Object.keys(DEFAULT_RAG_CONFIG)) {
    if (overrideRag[key] !== undefined && overrideRag[key] !== null) {
      if (key === "enabled" || key === "knowledgeUseMMR") {
        if (typeof overrideRag[key] === "boolean") {
          merged[key] = overrideRag[key];
        }
      } else if (RAG_NUMBER_FIELDS.has(key)) {
        merged[key] = clampRagValue(key, overrideRag[key]);
      }
    }
  }
  return merged;
}

/**
 * Get the full default RAG config for a specific task type (base + task-specific defaults merged)
 */
function getDefaultRagForTask(taskType) {
  const taskDefaults = DEFAULT_RAG_BY_TASK[taskType];
  if (!taskDefaults) return { ...DEFAULT_RAG_CONFIG };
  return normalizeRagConfig({ ...DEFAULT_RAG_CONFIG, ...taskDefaults });
}

function normalizeGeoConfig(geo) {
  const bboxFilterEnabled = typeof geo?.bboxFilterEnabled === "boolean"
    ? geo.bboxFilterEnabled
    : DEFAULT_GEO_CONFIG.bboxFilterEnabled;
  const bboxFilterMode = GEO_FILTER_MODES.has(geo?.bboxFilterMode)
    ? geo.bboxFilterMode
    : DEFAULT_GEO_CONFIG.bboxFilterMode;
  const docTypes = Array.isArray(geo?.bboxFilterDocTypes)
    ? geo.bboxFilterDocTypes.filter((type) => GEO_FILTER_DOC_TYPES.has(type))
    : [];

  const geoScope = GEO_SCOPES.has(geo?.geoScope)
    ? geo.geoScope
    : DEFAULT_GEO_CONFIG.geoScope;
  const geoSource = GEO_SOURCES.has(geo?.geoSource)
    ? geo.geoSource
    : DEFAULT_GEO_CONFIG.geoSource;

  return {
    bboxFilterEnabled,
    bboxFilterMode,
    bboxFilterDocTypes: docTypes.length ? docTypes : [...DEFAULT_GEO_CONFIG.bboxFilterDocTypes],
    geoScope,
    geoSource
  };
}

function mergeTaskGeoConfig(baseGeo, overrideGeo) {
  if (!overrideGeo || typeof overrideGeo !== "object") {
    return normalizeGeoConfig(baseGeo);
  }
  const normalized = normalizeGeoConfig(baseGeo);
  const merged = {
    ...normalized
  };

  if (typeof overrideGeo.bboxFilterEnabled === "boolean") {
    merged.bboxFilterEnabled = overrideGeo.bboxFilterEnabled;
  }
  if (GEO_FILTER_MODES.has(overrideGeo.bboxFilterMode)) {
    merged.bboxFilterMode = overrideGeo.bboxFilterMode;
  }
  if (Array.isArray(overrideGeo.bboxFilterDocTypes)) {
    const filtered = overrideGeo.bboxFilterDocTypes.filter((type) => GEO_FILTER_DOC_TYPES.has(type));
    merged.bboxFilterDocTypes = filtered.length
      ? filtered
      : [...DEFAULT_GEO_CONFIG.bboxFilterDocTypes];
  }
  if (GEO_SCOPES.has(overrideGeo.geoScope)) {
    merged.geoScope = overrideGeo.geoScope;
  }
  if (GEO_SOURCES.has(overrideGeo.geoSource)) {
    merged.geoSource = overrideGeo.geoSource;
  }

  return merged;
}

/**
 * Standardwerte zur Normalisierung der SQL-Task-Konfiguration.
 * Dazu kommt je Aufgabe "think" (Denkmodus, Adminpanel): nur ein gespeichertes true schaltet ihn ein,
 * siehe normalizeTaskConfig. Ohne ausdrückliche Angabe würde Ollama denkfähige Modelle (gemma4, qwen3 …)
 * vor jeder Antwort überlegen lassen.
 */
const DEFAULT_TASK_CONFIG = {
  globalModelOverride: null,
  tasks: {
    start: {
      model: "einfo-balanced",
      temperature: 0.1,
      maxTokens: 4000,
      timeout: 220000,
      numGpu: 20,
      numCtx: 4096,
      topP: 0.92,
      topK: 50,
      repeatPenalty: 1.15,
      geo: { ...DEFAULT_GEO_CONFIG }
    },
    operations: {
      model: "einfo-balanced",
      temperature: 0.05,
      maxTokens: 4000,
      timeout: 300000,
      numGpu: 20,
      numCtx: 4096,
      topP: 0.92,
      topK: 50,
      repeatPenalty: 1.15,
      geo: { ...DEFAULT_GEO_CONFIG }
    },
    chat: {
      // Chat (nicht Simulation): Qualität vor Tempo. MoE-Modell, Ollama verteilt GPU/RAM selbst (numGpu: null)
      model: "gemma4:26b",
      temperature: 0.4,
      maxTokens: 2048,
      timeout: 240000,
      numGpu: null,
      numCtx: 8192,
      topP: 0.9,
      topK: 40,
      repeatPenalty: 1.1,
      geo: { ...DEFAULT_GEO_CONFIG }
    },
    analysis: {
      model: "einfo-analysis",
      temperature: 0.2,
      maxTokens: 4000,
      timeout: 220000,
      numGpu: 20,
      numCtx: 8192,
      topP: 0.9,
      topK: 50,
      repeatPenalty: 1.1,
      geo: { ...DEFAULT_GEO_CONFIG }
    },
    "situation-question": {
      // Chat-Fragen inkl. Websuche: größeres Kontextfenster für RAG + Webinhalte
      model: "gemma4:26b",
      temperature: 0.3,
      maxTokens: 1000,
      timeout: 240000,
      numGpu: null,
      numCtx: 8192,
      topP: 0.9,
      topK: 40,
      repeatPenalty: 1.1,
      geo: { ...DEFAULT_GEO_CONFIG }
    },
    summarization: {
      model: "llama3.1:8b",
      temperature: 0.3,
      maxTokens: 1500,
      timeout: 60000,
      numGpu: 20,
      numCtx: 4096,
      topP: 0.9,
      topK: 40,
      repeatPenalty: 1.1,
      geo: { ...DEFAULT_GEO_CONFIG }
    },
    scan: {
      // Meldezettel-Scan: Handschrift je Feldausschnitt lesen (Vision-Modell). Niedrige Temperatur, kurze Antworten.
      model: "qwen2.5vl:7b",
      temperature: 0,
      maxTokens: 300,
      timeout: 180000,
      numGpu: null,
      numCtx: 4096,
      topP: 0.9,
      topK: 20,
      repeatPenalty: 1.05,
      geo: { ...DEFAULT_GEO_CONFIG }
    },
    default: {
      model: "einfo-balanced",
      temperature: 0.1,
      maxTokens: 2048,
      timeout: 120000,
      numGpu: 20,
      numCtx: 4096,
      topP: 0.92,
      topK: 50,
      repeatPenalty: 1.15,
      geo: { ...DEFAULT_GEO_CONFIG }
    }
  }
};

// ============================================================
// Ollama-Server je Aufgabe
// ============================================================
// "local" ist fest eingebaut und steht für LLM_BASE_URL des Chatbot-Prozesses (Standard 127.0.0.1:11434).
// Weitere Server (z. B. ein zweiter KI-Rechner im Stabsnetz) werden im Adminpanel angelegt und je Aufgabe
// bzw. für Embeddings ausgewählt. Ohne zusätzliche Server verhält sich alles wie bisher.
export const LOCAL_LLM_SERVER_ID="local";
export const MAX_LLM_SERVERS=20;
const LLM_SERVER_ID=/^[a-z0-9][a-z0-9-]{0,39}$/;
const bad=message=>Object.assign(Error(message),{status:400});

/** Prüft eine Ollama-Adresse: nur http(s)://host[:port][/pfad], keine Zugangsdaten, Query oder Anker. */
export function normalizeLlmServerUrl(value){
  const raw=typeof value==="string"?value.trim():"";
  if(!raw||raw.length>300||/[\s\0]/.test(raw))throw bad("Ungültige Server-Adresse");
  let url;
  try{url=new URL(raw);}catch{throw bad("Ungültige Server-Adresse: "+raw);}
  if(!["http:","https:"].includes(url.protocol)||!url.hostname||url.username||url.password||url.search||url.hash)
    throw bad("Server-Adresse muss die Form http(s)://host:port haben (ohne Zugangsdaten): "+raw);
  return url.href.replace(/\/+$/,"");
}

function validateLlmServer(entry,ids){
  if(!entry||typeof entry!=="object"||Array.isArray(entry))throw bad("Ungültiger Server-Eintrag");
  const id=typeof entry.id==="string"?entry.id.trim().toLowerCase():"";
  if(!LLM_SERVER_ID.test(id)||id===LOCAL_LLM_SERVER_ID)throw bad("Ungültige Server-Kennung: "+(id||"(leer)"));
  if(ids.has(id))throw bad("Server-Kennung doppelt: "+id);
  const label=typeof entry.label==="string"?entry.label.trim():"";
  if(!label||label.length>80||/[\r\n\0]/.test(label))throw bad("Bezeichnung fehlt oder ist ungültig: "+id);
  ids.add(id);
  return {id,label,baseUrl:normalizeLlmServerUrl(entry.baseUrl)};
}

// Lesen ist tolerant: ungültige Einträge (z. B. händisch in der DB geändert) werden verworfen statt die
// gesamte KI-Konfiguration unbrauchbar zu machen. Schreiben (applyLlmServers) ist streng.
function sanitizeLlmServers(list){
  if(!Array.isArray(list))return [];
  const ids=new Set(),out=[];
  for(const entry of list.slice(0,MAX_LLM_SERVERS)){
    try{out.push(validateLlmServer(entry,ids));}catch{/* ungültig -> ignorieren */}
  }
  return out;
}

// Shared by the production chatbot and the optional benchmark. A model
// can use code fences in its reasoning before any visible answer exists.
export function optionsForThinking(options,think){
  if(think!==true||!Array.isArray(options?.stop))return options;
  return {...options,stop:options.stop.filter(word=>word!=="```")};
}

export function normalizeTaskConfig(parsed){
  if(!parsed||typeof parsed!=="object"||!parsed.tasks||typeof parsed.tasks!=="object")
    throw Object.assign(Error("LLM-Konfiguration nicht verfügbar"),{status:503});
  const servers=sanitizeLlmServers(parsed.servers);
  const known=new Set([LOCAL_LLM_SERVER_ID,...servers.map(s=>s.id)]);
  const pickServer=id=>typeof id==="string"&&known.has(id)?id:LOCAL_LLM_SERVER_ID;
  const tasks={};
  for(const [key,baseTask] of Object.entries(DEFAULT_TASK_CONFIG.tasks)){
    const task=parsed.tasks[key]||{};
    tasks[key]={...baseTask,...task,
      think:task.think===true,
      server:pickServer(task.server),
      geo:mergeTaskGeoConfig(baseTask.geo,task.geo),
      rag:mergeTaskRagConfig(getDefaultRagForTask(key),task.rag)};
  }
  return {globalModelOverride:parsed.globalModelOverride??null,servers,
    embedding:{server:pickServer(parsed.embedding?.server),model:pickEmbeddingModel(parsed.embedding?.model)},tasks};
}
// null = Vorgabe aus server/.env (LLM_EMBED_MODEL)
function pickEmbeddingModel(value){
  return typeof value==="string"&&value.trim()&&value.length<=200&&!/[\r\n\0]/.test(value)?value.trim():null;
}

/**
 * Ersetzt die Serverliste und setzt Server für Embeddings und Aufgaben in EINEM Schritt.
 * input = {servers:[{id,label,baseUrl}], embeddingServer?, taskServers?:{<task>:<serverId>}}
 * Ein Server, der nach der Änderung noch von einer Aufgabe oder den Embeddings verwendet wird,
 * kann nicht entfernt werden.
 */
export function applyLlmServers(raw,input){
  const config=normalizeTaskConfig(raw);
  if(!input||typeof input!=="object"||Array.isArray(input)||!Array.isArray(input.servers))throw bad("Ungültige Serverliste");
  if(input.servers.length>MAX_LLM_SERVERS)throw bad(`Höchstens ${MAX_LLM_SERVERS} Server`);
  const ids=new Set();
  const servers=input.servers.map(entry=>validateLlmServer(entry,ids));
  const known=new Set([LOCAL_LLM_SERVER_ID,...ids]);
  const label=id=>id===LOCAL_LLM_SERVER_ID?"Lokal":id;
  const tasks={...config.tasks};
  if(input.taskServers!==undefined){
    if(!input.taskServers||typeof input.taskServers!=="object"||Array.isArray(input.taskServers))throw bad("Ungültige Server-Zuordnung");
    for(const [taskType,serverId] of Object.entries(input.taskServers)){
      if(!Object.hasOwn(tasks,taskType))throw bad("Unbekannte Aufgabe: "+taskType);
      if(typeof serverId!=="string"||!known.has(serverId))throw bad("Unbekannter Server für "+taskType+": "+serverId);
      tasks[taskType]={...tasks[taskType],server:serverId};
    }
  }
  const embeddingServer=input.embeddingServer===undefined?config.embedding.server:input.embeddingServer;
  if(typeof embeddingServer!=="string"||!known.has(embeddingServer))throw bad("Unbekannter Server für Embeddings: "+embeddingServer);
  const stillUsed=Object.entries(tasks).filter(([,t])=>!known.has(t.server)).map(([k,t])=>`${k} (${label(t.server)})`);
  if(stillUsed.length)throw bad("Server wird noch verwendet von: "+stillUsed.join(", "));
  return {...config,servers,embedding:{...config.embedding,server:embeddingServer},tasks};
}
/** Embedding-Modell der Wissensbasis (Adminpanel → Knowledge-Basis). null oder leer = Vorgabe aus server/.env. */
export function applyEmbeddingModel(raw,input){
  const config=normalizeTaskConfig(raw),model=pickEmbeddingModel(input?.model);
  if(!model&&input?.model!==null&&input?.model!=="")throw bad("Ungültiges Embedding-Modell");
  return {...config,embedding:{...config.embedding,model}};
}

/** Adresse eines Servers; null = lokaler Server (LLM_BASE_URL des Chatbots). */
export function resolveLlmServerUrl(config,serverId){
  if(!serverId||serverId===LOCAL_LLM_SERVER_ID)return null;
  const hit=(config?.servers||[]).find(s=>s.id===serverId);
  return hit?hit.baseUrl:null;
}

// Pure transforms shared with the authenticated main-server admin store.
export function applyGlobalModelOverride(raw,model){
  if(model!==null&&(typeof model!=="string"||!model.trim()||model.length>200||/[\r\n\0]/.test(model)))throw bad("Ungültiges Modell");
  return {...normalizeTaskConfig(raw),globalModelOverride:model};
}
export function applyTaskUpdates(raw,taskType,updates){
  const config=normalizeTaskConfig(raw);
  if(!Object.hasOwn(config.tasks,taskType)||!updates||typeof updates!=="object"||Array.isArray(updates))throw bad("Ungültige Task-Konfiguration");
  const current=config.tasks[taskType],next={...current};
  const numbers={temperature:[0,2],maxTokens:[1,1000000],timeout:[1000,3600000],numGpu:[-1,10000],numCtx:[128,1000000],topP:[0,1],topK:[0,10000],repeatPenalty:[0,10]};
  for(const [key,value] of Object.entries(updates)){
    if(key==="geo"){next.geo=mergeTaskGeoConfig(current.geo,value);continue;}
    if(key==="rag"){next.rag=mergeTaskRagConfig(current.rag,value);continue;}
    if(key==="model"){next.model=applyGlobalModelOverride(raw,value).globalModelOverride;if(!next.model)throw bad("Modell fehlt");continue;}
    if(key==="server"){
      if(value!==LOCAL_LLM_SERVER_ID&&!config.servers.some(s=>s.id===value))throw bad("Unbekannter Server: "+value);
      next.server=value;continue;
    }
    if(key==="think"){
      if(typeof value!=="boolean")throw bad("Ungültiger Task-Parameter: think");
      next.think=value;continue;
    }
    if(!Object.hasOwn(numbers,key))throw bad("Unbekannter Task-Parameter: "+key);
    if(value===null&&key==="numGpu"){next[key]=null;continue;}
    const [min,max]=numbers[key];
    if(typeof value!=="number"||!Number.isFinite(value)||value<min||value>max||
      (["maxTokens","timeout","numGpu","numCtx","topK"].includes(key)&&!Number.isInteger(value)))throw bad("Ungültiger Task-Parameter: "+key);
    next[key]=value;
  }
  config.tasks[taskType]=next;
  return config;
}
export function selectTaskConfig(config,taskType){
  const task=Object.hasOwn(config.tasks,taskType)?config.tasks[taskType]:config.tasks.default;
  // baseUrl: null = lokaler Ollama (LLM_BASE_URL), sonst Adresse des gewählten Servers
  return {...task,...(config.globalModelOverride?{model:config.globalModelOverride}:{}),
    baseUrl:resolveLlmServerUrl(config,task.server)};
}

export {normalizeGeoConfig,mergeTaskGeoConfig,normalizeRagConfig,mergeTaskRagConfig,getDefaultRagForTask,DEFAULT_RAG_CONFIG,DEFAULT_RAG_BY_TASK};
