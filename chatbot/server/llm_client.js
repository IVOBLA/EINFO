import {readRegionalContext} from "./regional_context.js";
import { buildChatMessages, contextualChatQuestions } from "./chat_history.js";
// chatbot/server/llm_client.js
// LLM-Client mit Multi-Modell Unterstützung

import { CONFIG, getModelForTask, getActiveModelConfig, llmBaseUrlFor, listLlmServers } from "./config.js";
import {
  buildSystemPrompt,
  buildUserPrompt,
  buildStartPrompts,
  buildSystemPromptChat,
  buildUserPromptChat,
  NO_KNOWLEDGE_HIT,
  loadPromptTemplate
} from "./prompts.js";

import { logDebug, logError, logLLMExchange, logPromptComposition } from "./logger.js";
import { getKnowledgeContextVector } from "./rag/rag_vector.js";
import { getEnhancedContext } from "./rag/query_router.js";
import { validateSimulationResponse } from "./simulation_contract.js";
import {buildModelRequestOptions,buildSimulationRequest} from "./model_request.js";
import { extractJsonObject, validateOperationsJson } from "./json_sanitizer.js";
import { setLLMHistoryMeta } from "./state_store.js";
import { storeLlmExchange } from "./audit_trail.js";

// Imports für Disaster Context und Learned Responses
import { getFilteredDisasterContextSummary } from "./disaster_context.js";
import { getLearnedResponsesContext } from "./llm_feedback.js";
import { yieldGpuToScan } from "./scan_gpu_priority.js"; // GPU-Vorrang für den Meldezettel-Scan
import { applyThink } from "./model_runtime.js"; // Denkmodus je Aufgabe (Adminpanel)
import { longWaitDispatcher } from "../../server/utils/longWaitDispatcher.mjs"; // Timeout der Aufgabe statt 300 s
import { getWeatherBrief } from "./weather/weather_context.js"; // Wetter (GeoSphere) – eigenes Modul
import { getPegelBrief } from "./pegel/pegel_context.js"; // Pegel (BMLUK/eHYD) – eigenes Modul

// ============================================================
// Retry-Konfiguration
// ============================================================
const RETRY_CONFIG = {
  maxRetries: 3,
  baseDelay: 1000,        // 1s
  maxDelay: 10000,        // 10s
  timeoutMultiplier: 1.5  // Timeout erhöht sich bei jedem Retry
};

function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  const finalOptions = { ...options, signal: controller.signal, dispatcher: longWaitDispatcher() };

  return fetch(url, finalOptions).finally(() => {
    clearTimeout(id);
  });
}

// ============================================================
// Multi-Modell Unterstützung
// ============================================================

/**
 * Baut die Ollama-Options basierend auf Task-Config
 * @param {Object} taskConfig - Task-Konfiguration aus CONFIG.llm.tasks
 * @param {Object} overrides - Optionale Überschreibungen (für spezielle Fälle)
 * @returns {Object} - Ollama options
 */
function buildModelOptions(taskConfig, overrides = {}) {
  return buildModelRequestOptions(taskConfig,overrides,CONFIG.llmNumBatch || 512);
}

/**
 * Loggt Task-Konfiguration für Debugging
 */
function logTaskSelection(taskType, taskConfig) {
  logDebug("Task-Config ausgewählt", {
    taskType,
    model: taskConfig.model,
    temperature: taskConfig.temperature,
    maxTokens: taskConfig.maxTokens,
    timeout: taskConfig.timeout,
    numGpu: taskConfig.numGpu
  });
}


/**
 * Installierte Modelle eines Ollama-Servers.
 * @param {string} [baseUrl] - Adresse des Servers; ohne Angabe der lokale Ollama (LLM_BASE_URL)
 */
const modelRequests = new Map();
const MODEL_FAILURE_COOLDOWN_MS = 5000;
export async function listAvailableLlmModels(baseUrl = CONFIG.llmBaseUrl) {
  const key = (baseUrl || CONFIG.llmBaseUrl).replace(/\/+$/, "");
  const existing = modelRequests.get(key);
  if (existing) return existing;
  const pending = fetchAvailableLlmModels(key);
  modelRequests.set(key, pending);
  pending.then(
    () => { if (modelRequests.get(key) === pending) modelRequests.delete(key); },
    () => {
      const timer = setTimeout(() => {
        if (modelRequests.get(key) === pending) modelRequests.delete(key);
      }, MODEL_FAILURE_COOLDOWN_MS);
      timer.unref?.();
    }
  );
  return pending;
}

async function fetchAvailableLlmModels(baseUrl) {
  const url = `${baseUrl || CONFIG.llmBaseUrl}/api/tags`;
  let resp;

  try {
    resp = await fetchWithTimeout(
      url,
      { method: "GET" },
      CONFIG.llmRequestTimeoutMs
    );
  } catch (err) {
    logError("LLM-Modelle konnten nicht geladen werden", {
      error: String(err),
      baseUrl
    });
    throw new Error("Ollama-Modelle nicht erreichbar");
  }

  if (!resp.ok) {
    logError("LLM-Modelle-HTTP-Fehler", {
      status: resp.status,
      statusText: resp.statusText
    });
    throw new Error(`Fehler ${resp.status} beim Laden der Modellliste`);
  }

  const data = await resp.json().catch(() => null);
  const models = Array.isArray(data?.models) ? data.models : [];

  // Filtere ungültige Modelle und entferne Duplikate
  const seenNames = new Set();
  const validModels = models.filter((entry) => {
    if (!entry?.name || typeof entry.name !== "string" || !entry.name.trim()) {
      return false;
    }
    if (seenNames.has(entry.name)) {
      return false; // Duplikat überspringen
    }
    seenNames.add(entry.name);
    return true;
  });

  if (!validModels.length) {
    throw new Error("Keine Ollama-Modelle gefunden");
  }

  return validModels;
}


/** LLM für OPERATIONS (Simulation) */
export async function callLLMForOps({
  llmInput,
  memorySnippets = [],
  scenario = null,
  simulationPhase = llmInput.firstStep ? "start" : "operations"
}) {
  const { compressedBoard, compressedAufgaben, compressedProtokoll } = llmInput;
  let systemPrompt;
  let userPrompt;

  // Debug-Infos für Prompt-Composition-Log
  let promptCompositionDebug = null;

  if (llmInput.firstStep) {
    // NEU: Szenario an Start-Prompt übergeben
    const start = await buildStartPrompts({ roles: llmInput.roles, scenario });
    systemPrompt = start.systemPrompt;
    userPrompt = start.userPrompt;

    // Debug-Info für Start-Phase
    promptCompositionDebug = {
      phase: "start",
      rules: {},
      filtering: {},
      components: {
        systemPrompt: { chars: systemPrompt.length, tokens: Math.ceil(systemPrompt.length / 4) },
        userPrompt: { chars: userPrompt.length, tokens: Math.ceil(userPrompt.length / 4) },
        scenarioContext: { chars: scenario ? JSON.stringify(scenario).length : 0, included: !!scenario }
      }
    };
  } else {
    // Knowledge Context aus RAG
    const knowledgeContext = await getKnowledgeContextVector(
      "Stabsarbeit Kat-E Einsatzleiter LtStb Meldestelle S1 S2 S3 S4 S5 S6"
    );

    // Disaster Context abrufen (mit Filterregeln + Admin-Status Update + Debug-Infos)
    const {
      summary: disasterContextBase,
      filterDebug,
      appliedRules,
      tokensUsed: disasterTokens
    } = await getFilteredDisasterContextSummary({ maxLength: 1500 });
    // Wetter (GeoSphere) in der Simulation nur, wenn in Config-Modul weather ai.includeInSimulation = true
    // (Übungsszenarien haben meist ein eigenes, vom echten Wetter abweichendes Wetter)
    const regional=await readRegionalContext();
    const weatherSim = await getWeatherBrief({ purpose: "simulation", readSummary:async()=>regional?.weather }).catch(() => "");
    // Pegel in der Simulation nur, wenn in pegel.json ai.includeInSimulation = true
    const pegelSim = await getPegelBrief({ purpose: "simulation", readSummary:async()=>regional?.pegel }).catch(() => "");
    const disasterContext = [disasterContextBase || "", weatherSim, pegelSim].filter(Boolean).join("\n\n") || disasterContextBase;
    const r5Active = appliedRules?.R5_STABS_FOKUS?.active === true;
    const effectiveCompressedBoard = r5Active ? null : compressedBoard;
    const compressedBoardForContext = typeof effectiveCompressedBoard === "string" ? effectiveCompressedBoard : "";

    // Learned Responses abrufen (basierend auf aktuellem Board-Context)
    const contextQuery = `${compressedBoardForContext.substring(0, 200)} Katastrophenmanagement Einsatzleitung`;
    const learnedResponses = await getLearnedResponsesContext(contextQuery, { maxLength: 1000 });

    systemPrompt = await buildSystemPrompt();
    userPrompt = await buildUserPrompt({
      llmInput,
      compressedBoard: effectiveCompressedBoard,
      compressedAufgaben,
      compressedProtokoll,
      knowledgeContext,
      memorySnippets,
      openQuestions: llmInput.openQuestions || null,  // NEU: Offene Rückfragen
      disasterContext,
      learnedResponses,
      scenario
    });

    // Debug-Info für Operations-Phase (vollständig)
    promptCompositionDebug = {
      phase: "operations",
      rules: filterDebug?.rules || {},
      filtering: filterDebug?.filtering || {},
      appliedRules,
      components: {
        systemPrompt: {
          chars: systemPrompt.length,
          tokens: Math.ceil(systemPrompt.length / 4),
          preview: systemPrompt.substring(0, 100)
        },
        userPrompt: {
          chars: userPrompt.length,
          tokens: Math.ceil(userPrompt.length / 4)
        },
        compressedBoard: {
          chars: compressedBoardForContext.length,
          tokens: Math.ceil(compressedBoardForContext.length / 4),
          preview: compressedBoardForContext.substring(0, 80),
          included: !r5Active
        },
        compressedAufgaben: {
          chars: compressedAufgaben?.length || 0,
          tokens: Math.ceil((compressedAufgaben?.length || 0) / 4)
        },
        compressedProtokoll: {
          chars: compressedProtokoll?.length || 0,
          tokens: Math.ceil((compressedProtokoll?.length || 0) / 4)
        },
        knowledgeContext: {
          chars: knowledgeContext?.length || 0,
          tokens: Math.ceil((knowledgeContext?.length || 0) / 4),
          included: !!knowledgeContext && knowledgeContext !== "(kein Knowledge-Kontext verfügbar)"
        },
        disasterContext: {
          chars: disasterContext?.length || 0,
          tokens: disasterTokens || Math.ceil((disasterContext?.length || 0) / 4),
          preview: disasterContext?.substring(0, 80)
        },
        learnedResponses: {
          chars: learnedResponses?.length || 0,
          tokens: Math.ceil((learnedResponses?.length || 0) / 4),
          included: !!learnedResponses && learnedResponses !== "(keine gelernten Antworten verfügbar)"
        },
        memorySnippets: {
          chars: memorySnippets?.join?.("\n")?.length || 0,
          count: Array.isArray(memorySnippets) ? memorySnippets.length : 0
        },
        openQuestions: {
          count: llmInput.openQuestions?.length || 0,
          included: (llmInput.openQuestions?.length || 0) > 0
        }
      }
    };
  }

  const {format:contract,messages}=buildSimulationRequest(systemPrompt,userPrompt,simulationPhase,llmInput.roles?.active);
  systemPrompt=messages[0].content;

  // Prompt-Composition-Log schreiben
  if (promptCompositionDebug) {
    logPromptComposition(promptCompositionDebug);
  }

  // Token-Schätzung
  const totalChars = systemPrompt.length + userPrompt.length;
  const estimatedTokens = Math.ceil(totalChars / 4);
  
  logDebug("OPS-Prompt aufgebaut", {
    systemLen: systemPrompt.length,
    userLen: userPrompt.length,
    estimatedTokens,
    memorySnippets: Array.isArray(memorySnippets) ? memorySnippets.length : 0
  });

  if (estimatedTokens > 6000) {
    logDebug("WARNUNG: Prompt sehr groß", { estimatedTokens });
  }

  // ============================================================
  // Task-Config holen (alle Parameter aus zentraler Config)
  // ============================================================
  const taskType = llmInput.firstStep ? "start" : "operations";
  const taskConfig = (await getModelForTask(taskType));  // Gibt jetzt Task-Config zurück

  if (!taskConfig || !taskConfig.model) {
    throw new Error(`Keine gültige Task-Konfiguration für Task-Typ: ${taskType}`);
  }

  logTaskSelection(taskType, taskConfig);

  const body = {
    model: taskConfig.model,
    stream: false,
    format: contract,
    options: buildModelOptions(taskConfig),  // Alle Werte aus Task-Config
    messages
  };
  await applyThink(body, taskConfig.think, taskConfig.baseUrl);

  const { parsed, rawText, exchangeId } = await doLLMCallWithRetry(body, "ops", null, {
    returnFullResponse: true,
    timeoutMs: taskConfig.timeout,
    baseUrl: llmBaseUrlFor(taskConfig),
    simulationValidation: {phase:simulationPhase, activeRoles:llmInput.roles?.active||[], ...llmInput.validationContext}
  });

  // Validierung
  if (parsed) {
    const validation = validateOperationsJson(parsed);
    if (!validation.valid) {
      throw new Error("Operations-JSON ungültig: "+validation.error);
    }
  }

  setLLMHistoryMeta(parsed?.meta || {});

  return { parsed, rawText, systemPrompt, userMessage: userPrompt, messages, model: taskConfig.model, exchangeId };
}



/** LLM für QA-Chat (auch Streaming) */
export async function callLLMForChat(arg1, arg2, arg3) {
  if (typeof arg1 === "string" && typeof arg2 === "string") {
    const systemPrompt = arg1;
    const userPrompt = arg2;
    const overrides = arg3 || {};
    const taskType = overrides.taskType || "chat";
    const useStreaming = overrides.stream !== false;
    const externalOnToken = overrides.onToken || null;  // NEU: Externer Token-Callback

    // JSON-Format erzwingen für analysis Task-Typ (außer explizit deaktiviert)
    const requireJsonFormat = overrides.requireJson !== false && taskType === "analysis";

    // Task-Config holen (alle Defaults aus zentraler Config)
    const taskConfig = (await getModelForTask(taskType));

    // Wenn explizites Modell angegeben, nur Modellname überschreiben
    if (overrides.model) {
      taskConfig.model = overrides.model;
    }
    if (Number.isFinite(overrides.timeout)) {
      taskConfig.timeout = overrides.timeout;
    }

    logTaskSelection(taskType, taskConfig);

    const body = {
      model: taskConfig.model,
      stream: useStreaming,
      options: buildModelOptions(taskConfig, overrides),  // overrides nur für Spezialfälle
      messages: buildChatMessages(systemPrompt, userPrompt, overrides.history, overrides.numCtx ?? taskConfig.numCtx)
    };
    await applyThink(body, overrides.think ?? taskConfig.think, taskConfig.baseUrl);

    // JSON-Format für analysis erzwingen
    if (requireJsonFormat) {
      body.format = "json";
    }

    // Bei Streaming: Tokens intern sammeln und am Ende zurückgeben
    let collectedResponse = "";
    const tokenCollector = useStreaming ? (token) => {
      collectedResponse += token;
      // NEU: Auch externen Callback aufrufen wenn vorhanden
      if (externalOnToken) {
        externalOnToken(token);
      }
    } : null;

    // phaseLabel bestimmt das Antwortformat: "analysis" = JSON, "chat"/"situation-question" = Text
    const phaseLabel = taskType === "analysis" ? "analysis" :
                       taskType === "situation-question" ? "situation-question" : "chat";
    const result = await doLLMCallWithRetry(body, phaseLabel, tokenCollector, {
      timeoutMs: taskConfig.timeout,
      onExchangeId: overrides.onExchangeId,
      baseUrl: llmBaseUrlFor(taskConfig)
    });

    // Bei Streaming ist result leer, daher gesammelten Response zurückgeben
    return useStreaming ? collectedResponse : result;
  }

  const {
    question,
    stream = false,
    onToken,
    model,
    onExchangeId,
    taskType = "chat",
    bbox,
    history
  } = arg1 || {};
  const scopeQuestions = contextualChatQuestions(question, history);
  const retrievalQuery = scopeQuestions.join("\n");
  // Enhanced Context via Query-Router (inkl. Geo, Session, Memory, BBox-Enforcement)
  const chatTaskConfig = (await getModelForTask(taskType));
  const chatRag = chatTaskConfig?.rag;
  const { context: enhancedContext, knowledgeHit, intent, bboxFilter: resolvedBboxFilter, stats } = await getEnhancedContext(retrievalQuery, {
    scopeQuestions,
    maxChars: chatRag?.totalMaxChars ?? 3000,
    rag: chatRag,
    taskType,
    bbox
  });

  logDebug("Chat: Enhanced Context", {
    intentType: intent.type,
    confidence: intent.confidence,
    contextLength: stats.contextLength,
    bboxApplied: resolvedBboxFilter?.applyBbox || false
  });

  // enhancedContext enthält bereits BBOX-gefilterten Knowledge-Kontext vom Query-Router.
  // Zuvor wurde für semantische Intents ein redundanter getKnowledgeContextVector()-Aufruf
  // ohne BBOX-Filter gemacht, was die Geo-Fence umging.
  // Ohne Fundstelle steht der feste Text vor den übrigen Kontexten (Wetter, Pegel, Sitzung, Memory).
  const knowledgeContext = knowledgeHit === false && enhancedContext.trim()
    ? `${NO_KNOWLEDGE_HIT}\n\n${enhancedContext}`
    : enhancedContext;

  // Disaster Context abrufen (mit Filterregeln + Admin-Status Update)
  const { summary: disasterContext } = await getFilteredDisasterContextSummary({ maxLength: 1000 });

  // Learned Responses abrufen (basierend auf Frage)
  const learnedResponses = await getLearnedResponsesContext(retrievalQuery, { maxLength: 800 });

  const systemPrompt = await buildSystemPromptChat();
  const userPrompt = await buildUserPromptChat(question, knowledgeContext, disasterContext, learnedResponses);

  // ============================================================
  // Task-Config holen (alle Parameter aus zentraler Config)
  // ============================================================
  const taskConfig = (await getModelForTask("chat"));

  if (!taskConfig || !taskConfig.model) {
    throw new Error("Keine gültige Task-Konfiguration für Chat");
  }

  // Wenn explizites Modell angegeben, nur Modellname überschreiben
  if (model) {
    taskConfig.model = model;
  }

  logTaskSelection("chat", taskConfig);

  const body = {
    model: taskConfig.model,
    stream,
    options: buildModelOptions(taskConfig),  // Alle Werte aus Task-Config
    messages: buildChatMessages(systemPrompt, userPrompt, history, taskConfig.numCtx)
  };
  await applyThink(body, taskConfig.think, taskConfig.baseUrl);

  const answer = await doLLMCallWithRetry(body, "chat", onToken, {
    timeoutMs: taskConfig.timeout,
    onExchangeId,
    baseUrl: llmBaseUrlFor(taskConfig)
  });
  if (knowledgeHit !== false) return answer;
  // Hinweis kommt von ESAS, nicht vom Modell (beim Streaming als letzter Abschnitt)
  const note = `\n\nHinweis: ${NO_KNOWLEDGE_HIT}`;
  if (stream) onToken?.(note);
  return `${answer ?? ""}${note}`;
}


// ------------------- Streaming-Helfer ------------------------------------

function extractTokenFromStreamPayload(payload) {
  if (typeof payload !== "object" || payload === null) return "";
  const direct = payload.message?.content || payload.delta?.content;
  if (typeof direct === "string") return direct;
  if (typeof payload.response === "string") return payload.response;
  if (typeof payload.output === "string") return payload.output;
  return "";
}

function extractDataText(line) {
  const trimmed = line.trim();
  if (!trimmed || trimmed === "[DONE]") return null;

  if (trimmed.startsWith("data:")) return trimmed.slice(5).trim();

  // Ollama liefert standardmäßig newline-getrennte JSON-Objekte ohne SSE-Präfix
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) return trimmed;

  return trimmed;
}

function parseStreamBuffer(buffer, processPayload) {
  const parts = buffer.split("\n");
  const remainder = parts.pop();

  for (const part of parts) {
    const dataText = extractDataText(part);
    if (!dataText) continue;

    try {
      const json = JSON.parse(dataText);
      processPayload(json);
    } catch {
      // Ignoriere ungültiges JSON
    }
  }

  return remainder;
}


// ------------------- JSON-Reparatur --------------------------------------

async function requestJsonRepairFromLLM({
  invalidJson,
  model,
  options,
  phaseLabel,
  messageCount,
  baseUrl
}) {
  const repairBody = {
    model,
    stream: false,
    think: false,
    format: "json",
    options: {
      temperature: 0,
      seed: CONFIG.defaultSeed,
      // wie in der ursprünglichen Anfrage, sonst lädt Ollama das Modell für die Reparatur neu
      num_ctx: options.num_ctx,
      num_batch: options.num_batch,
      num_gpu: options.num_gpu,
      num_predict: 4000
    },
    messages: [
      {
        role: "system",
        content: await loadPromptTemplate("json_repair_system.txt")
      },
      {
        role: "user",
        content: `Repariere dieses JSON:\n\n${invalidJson.slice(0, 4000)}`
      }
    ]
  };

  let resp;
  let rawText = "";
  let parsed = null;

  try {
    // Reparatur auf demselben Server wie die ursprüngliche Anfrage (dort ist das Modell geladen)
    resp = await fetchWithTimeout(
      `${baseUrl || CONFIG.llmBaseUrl}/api/chat`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          Accept: "application/json; charset=utf-8"
        },
        body: JSON.stringify(repairBody)
      },
      CONFIG.llmRequestTimeoutMs
    );

    const buffer = await resp.arrayBuffer();
    const utf8Decoder = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true });
    rawText = utf8Decoder.decode(buffer);
    if (resp.ok && typeof rawText === "string" && rawText.trim()) {
      parsed = extractJsonObject(rawText);
    }

    if (!resp.ok) {
      logError("LLM-JSON-Reparatur-HTTP-Fehler", {
        status: resp.status,
        statusText: resp.statusText,
        body: rawText.slice(0, 200)
      });
    }
  } catch (error) {
    rawText = String(error);
    logError("LLM-JSON-Reparatur-Fehler", { error: rawText });
  }

  logLLMExchange({
    phase: "json_repair_response",
    model: repairBody.model,
    rawResponse: rawText.slice(0, 500),
    parsedResponse: parsed ? "OK" : null,
    extra: { phase: phaseLabel, messageCount }
  });

  return { parsed, rawText };
}


/**
 * Wrapper für doLLMCall mit Retry-Logik
 * @param {Object} body - Request Body
 * @param {string} phaseLabel - Phase (ops/chat)
 * @param {Function} onToken - Streaming Callback
 * @param {Object} options - Optionen
 * @param {number} maxRetries - Max Anzahl Retries (default: 3)
 * @returns {Promise<any>}
 */
async function doLLMCallWithRetry(body, phaseLabel, onToken, options = {}, maxRetries = RETRY_CONFIG.maxRetries) {
  const exchangeId = options.exchangeId
    || `llm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  if (typeof options.onExchangeId === "function") {
    options.onExchangeId(exchangeId);
  }

  const tracker = {
    exchangeId,
    phase: phaseLabel,
    model: body.model,
    startedAt: Date.now(),
    attemptCount: 0,
    durationMs: null,
    error: null,
    rawRequest: null,
    rawResponse: null,
    parsedResponse: null
  };

  let lastError;
  // Do not concatenate an already visible partial answer with a retry.
  const textStream = body.stream && ["chat", "situation-question"].includes(phaseLabel);
  let emittedText = false;
  const forwardToken = textStream && onToken ? (token) => {
    emittedText = true;
    onToken(token);
  } : onToken;
  let currentTimeout = options.timeoutMs || CONFIG.llmRequestTimeoutMs;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    tracker.attemptCount += 1;
    try {
      logDebug("LLM-Call Versuch", {
        attempt,
        maxRetries,
        phase: phaseLabel,
        timeout: currentTimeout
      });

      const result = await doLLMCall(body, phaseLabel, forwardToken, {
        ...options,
        exchangeId,
        exchangeTracker: tracker,
        timeoutMs: currentTimeout
      });

      tracker.durationMs = Date.now() - tracker.startedAt;
      storeLlmExchange(tracker);

      if (options.returnFullResponse && result && typeof result === "object") {
        return { ...result, exchangeId };
      }

      return result;
    } catch (err) {
      lastError = err;
      const errorMsg = String(err);

      // Prüfe ob Retry sinnvoll ist
      const isRetryable =
        err.code === 'INVALID_SIMULATION_RESPONSE' ||
        errorMsg.includes('timeout') ||
        errorMsg.includes('abort') ||
        errorMsg.includes('AbortError') ||
        errorMsg.includes('ECONNREFUSED') ||
        errorMsg.includes('ECONNRESET') ||
        errorMsg.includes('fetch failed') ||
        errorMsg.includes('network') ||
        errorMsg.includes('500') ||
        errorMsg.includes('502') ||
        errorMsg.includes('503') ||
        errorMsg.includes('504');

      if (!isRetryable || emittedText || attempt >= maxRetries) {
        logError("LLM-Call endgültig fehlgeschlagen", {
          attempt,
          maxRetries,
          phase: phaseLabel,
          error: errorMsg,
          retryable: isRetryable
        });
        tracker.durationMs = Date.now() - tracker.startedAt;
        tracker.error = errorMsg;
        storeLlmExchange(tracker);
        throw lastError;
      }

      if (err.code === 'INVALID_SIMULATION_RESPONSE') {
        tracker.validationFailures ??= [];
        tracker.validationFailures.push({attempt,error:errorMsg});
        body.messages = [...body.messages, {role:"user",content:"Die vorherige Ausgabe wurde vollständig abgelehnt. Erzeuge eine neue vollständige Antwort exakt nach dem verbindlichen JSON-Schema. Fehler: "+errorMsg}];
      }
      // Exponential Backoff berechnen
      const delay = Math.min(
        RETRY_CONFIG.baseDelay * Math.pow(2, attempt - 1),
        RETRY_CONFIG.maxDelay
      );

      // Timeout für nächsten Versuch erhöhen
      currentTimeout = Math.floor(currentTimeout * RETRY_CONFIG.timeoutMultiplier);

      logDebug("LLM-Call Retry", {
        attempt,
        maxRetries,
        delayMs: delay,
        nextTimeout: currentTimeout,
        phase: phaseLabel,
        error: errorMsg.slice(0, 100)
      });

      // Warten vor erneutem Versuch
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }

  throw lastError;
}

// Nur Denktext, keine Antwort: die Max Tokens waren vor der Antwort aufgebraucht. Ein neuer Versuch oder eine
// JSON-Reparatur würde genauso enden – daher klare Meldung statt leerer Antwort (kein Wiederholungsfall).
const THINKING_WITHOUT_ANSWER =
  "Das Modell hat im Denkmodus keine Antwort geliefert, meist weil die Max Tokens dafür nicht reichen. " +
  "Max Tokens der Aufgabe erhöhen oder den Denkmodus ausschalten (Adminpanel → KI-Modell-Verwaltung).";

async function doLLMCall(body, phaseLabel, onToken, options = {}) {
  // JSON-Format nur für Ops/Simulation/Analysis, NICHT für Chat oder Situation-Question
  // Situation-Question erwartet Text-Antworten, nicht JSON
  const textOnlyPhases = ["chat", "situation-question"];
  if (!textOnlyPhases.includes(phaseLabel)) {
    body.format ??= "json";
  }
  const tracker = options.exchangeTracker;
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const serializedRequest = JSON.stringify(body);
  const messageCount = messages.length;

  if (tracker && !tracker.rawRequest) {
    tracker.rawRequest = serializedRequest;
  }

  logDebug("LLM-Request", { model: body.model, phase: phaseLabel });

  // Anfrage IMMER in LLM.log protokollieren (vollständiger Request inkl. Prompts in rawRequest)
  logLLMExchange({
    phase: "request",
    model: body.model,
    rawRequest: serializedRequest,
    extra: { phase: phaseLabel, messageCount }
  });

  // Laufen Scan-Aufträge auf diesem Ollama-Server, erst danach anfragen; Scan-Modell dann entladen
  await yieldGpuToScan(options.baseUrl || CONFIG.llmBaseUrl, body.model, {
    log: (msg, extra) => logDebug(`[GPU] ${msg}`, extra),
  });

  let resp;
  try {
    // Ollama-Server der Aufgabe (Adminpanel); ohne Angabe der lokale Ollama
    resp = await fetchWithTimeout(
      `${options.baseUrl || CONFIG.llmBaseUrl}/api/chat`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Accept": "application/json; charset=utf-8",
          "Accept-Charset": "utf-8"
        },
        body: serializedRequest
      },
       options.timeoutMs || CONFIG.llmRequestTimeoutMs
    );
  } catch (error) {
    const errorStr = String(error);
    if (tracker) {
      tracker.rawResponse = errorStr;
      tracker.parsedResponse = null;
    }
    logError("LLM-HTTP-Fehler", { error: errorStr, phase: phaseLabel, baseUrl: options.baseUrl || CONFIG.llmBaseUrl });

    logLLMExchange({
      phase: "response_error",
      model: body.model,
      rawRequest: serializedRequest,
      rawResponse: errorStr,
      extra: { phase: phaseLabel, error: errorStr, messageCount }
    });

    throw error;
  }

  if (!resp.ok) {
    const rawText = await resp.text().catch(() => "");
    let parsedError = "";

    try {
      const parsed = JSON.parse(rawText);
      parsedError = parsed?.error || parsed?.message || "";
    } catch (err) {
      if (err) parsedError = "";
    }

    const responseSummary = parsedError || rawText || resp.statusText;
    const detailedMessage = `LLM-Fehler ${resp.status}: ${responseSummary}`;

    logError("LLM-HTTP-Fehler", {
      status: resp.status,
      statusText: resp.statusText,
      body: rawText
    });

    if (tracker) {
      tracker.rawResponse = rawText;
      tracker.parsedResponse = null;
    }

    logLLMExchange({
      phase: "response_error",
      model: body.model,
      rawRequest: serializedRequest,
      rawResponse: rawText,
      extra: {
        httpStatus: resp.status,
        httpStatusText: resp.statusText,
        phase: phaseLabel,
        messageCount
      }
    });

    throw new Error(detailedMessage);
  }

  // Content-Type Header validieren
  const contentType = resp.headers.get("content-type") || "";
  if (contentType && !contentType.toLowerCase().includes("utf-8")) {
    logDebug("LLM-Response Content-Type ohne explizites UTF-8", {
      contentType,
      phase: phaseLabel,
      hint: "Response wird trotzdem als UTF-8 dekodiert"
    });
  }

  // STREAMING-FALL
  if (body.stream) {
    const reader = resp.body?.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true });
    if (!reader) {
      throw new Error("Keine Streaming-Quelle für LLM verfügbar");
    }

    let buffer = "";
    let content = "";
    let rawStream = "";
    let completed = false;
    let streamError = null;
    let thinking = false;

    const processPayload = (json) => {
      if (json?.error) streamError = String(json.error);
      if (json?.done === true) completed = true;
      if (json?.message?.thinking) thinking = true; // Denktext nie ausgeben, nur die Antwort
      const token = extractTokenFromStreamPayload(json);
      if (token) {
        content += token;
        onToken?.(token);
      }
      if (json.done && typeof json.response === "string") {
        content = json.response;
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      rawStream += chunk;
      buffer += chunk;

      buffer = parseStreamBuffer(buffer, processPayload);
    }

    const rest = decoder.decode();
    rawStream += rest;
    buffer += rest;
    buffer = parseStreamBuffer(buffer, processPayload);
    // Ollama normally terminates each NDJSON record with a newline. Accept
    // a final record without one as well.
    if (buffer.trim()) parseStreamBuffer(buffer + "\n", processPayload);

    if (textOnlyPhases.includes(phaseLabel) && (streamError || !completed)) {
      if (tracker) {
        tracker.rawResponse = rawStream;
        tracker.parsedResponse = null;
      }
      throw new Error(streamError ? `LLM-Streamfehler: ${streamError}` : "LLM-Antwort unvollständig (kein done-Ereignis)");
    }
    if (thinking && !content.trim()) {
      if (tracker) {
        tracker.rawResponse = rawStream;
        tracker.parsedResponse = null;
      }
      throw new Error(THINKING_WITHOUT_ANSWER);
    }

    logLLMExchange({
      phase: "response_stream",
      model: body.model,
      rawRequest: serializedRequest,
      rawResponse: rawStream,
      parsedResponse: content,
      extra: { phase: phaseLabel, messageCount }
    });

    if (tracker) {
      tracker.rawResponse = rawStream;
      tracker.parsedResponse = content;
    }

    if (options?.returnFullResponse) {
      return { parsed: content, rawText: rawStream };
    }

    return content;
  }

  // NON-STREAMING-FALL
  const buffer = await resp.arrayBuffer();
  const utf8Decoder = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true });
  const rawText = utf8Decoder.decode(buffer);
  let parsed = null;

  if (typeof rawText === "string" && rawText.trim()) {
    // Zuerst: Parse die Ollama-Response
    const ollamaResponse = JSON.parse(rawText);

    // Extrahiere den eigentlichen Content
    if (textOnlyPhases.includes(phaseLabel) && ollamaResponse?.error) {
      throw new Error(`LLM-Fehler: ${ollamaResponse.error}`);
    }
    const content = ollamaResponse?.message?.content;
    if (ollamaResponse?.message?.thinking && !String(content || "").trim()) {
      if (tracker) tracker.rawResponse = rawText;
      throw new Error(THINKING_WITHOUT_ANSWER);
    }

    if (content && typeof content === "string") {
      // CHAT-MODUS: Text direkt zurückgeben, KEIN JSON-Parsing!
      if (textOnlyPhases.includes(phaseLabel)) {
        parsed = content;
      } else {
        // Für Ops/Simulation: JSON parsen
        if (options.simulationValidation) {
          const {phase,...context}=options.simulationValidation;
          const validation=validateSimulationResponse(content,phase,context);
          if(!validation.valid){
            if(tracker)tracker.rawResponse=rawText;
            throw Object.assign(new Error("Simulationsantwort ungültig: "+validation.error),{code:"INVALID_SIMULATION_RESPONSE"});
          }
          parsed=validation.parsed;
        } else parsed = extractJsonObject(content);
      }
    }
  }

  // JSON-Reparatur NUR für Nicht-Chat-Modi
  if (!parsed && options.simulationValidation) throw Object.assign(new Error("Simulationsantwort fehlt"),{code:"INVALID_SIMULATION_RESPONSE"});
  if (!parsed && !textOnlyPhases.includes(phaseLabel) && typeof rawText === "string" && rawText.trim()) {
    const { parsed: repaired } = await requestJsonRepairFromLLM({
      invalidJson: rawText,
      model: body.model,
      options: body.options,
      phaseLabel,
      messageCount,
      baseUrl: options.baseUrl
    });

    if (repaired) {
      parsed = repaired;
    }
  }

  // Antwort IMMER in LLM.log
  logLLMExchange({
    phase: "response",
    model: body.model,
    rawRequest: serializedRequest,
    rawResponse: rawText,
    parsedResponse: parsed,
    extra: { phase: phaseLabel, messageCount }
  });

  if (tracker) {
    tracker.rawResponse = rawText;
    tracker.parsedResponse = parsed ?? null;
  }

  if (options?.returnFullResponse) {
    return { parsed, rawText };
  }

  return textOnlyPhases.includes(phaseLabel) ? (parsed ?? "") : (parsed ?? rawText);
}


// ============================================================
// Exports für Multi-Modell Management
// ============================================================

export { getModelForTask };

/**
 * Prüft welche konfigurierten Modelle in Ollama verfügbar sind – je Aufgabe auf dem Server,
 * der der Aufgabe im Adminpanel zugeordnet ist.
 * @returns {Promise<Object>} - { available, missing, installed, installedByServer, serverErrors }
 *   installed = Modelle des lokalen Ollama (abwärtskompatibel)
 */
export async function checkConfiguredModels() {
  try {
    const config = await getActiveModelConfig();
    const servers = await listLlmServers();
    const serverById = new Map(servers.map((srv) => [srv.id, srv]));

    // Gewünschte Kombinationen Server + Modell sammeln (dedupliziert)
    const wanted = new Map();
    for (const taskConfig of Object.values(config.tasks || {})) {
      const model = config.globalModelOverride || taskConfig?.model;
      if (!model) continue;
      const server = serverById.has(taskConfig.server) ? taskConfig.server : "local";
      wanted.set(`${server}|${model}`, { server, model });
    }

    const usedServers = new Set([...wanted.values()].map((w) => w.server));
    // Embedding-Aufgaben verwenden einen eigenen konfigurierten Server.
    usedServers.add(serverById.has(config.embedding?.server) ? config.embedding.server : "local");
    const installedByServer = {};
    const serverErrors = {};
    for (const id of usedServers) {
      try {
        installedByServer[id] = await listAvailableLlmModels(serverById.get(id)?.baseUrl);
      } catch (err) {
        serverErrors[id] = String(err);
      }
    }

    const normalizeModel = (name) => name.lastIndexOf(":") > name.lastIndexOf("/") ? name : `${name}:latest`;
    const available = [];
    const missing = [];
    for (const { server, model } of wanted.values()) {
      const installedList = installedByServer[server] || [];
      const installedSet = new Set(installedList.map((m) => normalizeModel(m.name)));
      const entry = {
        key: model,  // Modellname als Key für Kompatibilität
        name: model,
        baseName: model.split(":")[0],
        server,
        serverLabel: serverById.get(server)?.label || server
      };
      if (installedSet.has(normalizeModel(model))) {
        available.push(entry);
      } else {
        missing.push(serverErrors[server] ? { ...entry, error: serverErrors[server] } : entry);
      }
    }

    return {
      available,
      missing,
      installed: installedByServer.local || [],
      installedByServer,
      serverErrors,
      activeConfig: config
    };
  } catch (err) {
    logError("Fehler beim Prüfen der Modelle", { error: String(err) });
    return {
      available: [],
      missing: [],
      installed: [],
      error: String(err)
    };
  }
}
