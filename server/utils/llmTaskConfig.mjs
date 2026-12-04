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
  totalMaxChars: 10000
};

const DEFAULT_RAG_BY_TASK = {
  "situation-question": {
    knowledgeTopK: 12,
    knowledgeMaxChars: 8000,
    sessionTopK: 8,
    sessionMaxChars: 4000,
    disasterSummaryMaxLength: 2500,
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
  "sessionTopK", "sessionMaxChars", "disasterSummaryMaxLength", "totalMaxChars"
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
 * Standardwerte zur Normalisierung der SQL-Task-Konfiguration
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

export function normalizeTaskConfig(parsed){
  if(!parsed||typeof parsed!=="object"||!parsed.tasks||typeof parsed.tasks!=="object")
    throw Object.assign(Error("LLM-Konfiguration nicht verfügbar"),{status:503});
  const tasks={};
  for(const [key,baseTask] of Object.entries(DEFAULT_TASK_CONFIG.tasks)){
    const task=parsed.tasks[key]||{};
    tasks[key]={...baseTask,...task,
      geo:mergeTaskGeoConfig(baseTask.geo,task.geo),
      rag:mergeTaskRagConfig(getDefaultRagForTask(key),task.rag)};
  }
  return {globalModelOverride:parsed.globalModelOverride??null,tasks};
}
// Pure transforms shared with the authenticated main-server admin store.
const bad=message=>Object.assign(Error(message),{status:400});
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
  return {...task,...(config.globalModelOverride?{model:config.globalModelOverride}:{})};
}

export {normalizeGeoConfig,mergeTaskGeoConfig,normalizeRagConfig,mergeTaskRagConfig,getDefaultRagForTask,DEFAULT_RAG_CONFIG,DEFAULT_RAG_BY_TASK};
