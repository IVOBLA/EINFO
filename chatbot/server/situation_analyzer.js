import {createOperationalWorkerLink} from "../../server/utils/operationalFetcherLink.mjs";
import {formatCuratedMemory,readSharedCuratedMemory,readRoleCuratedMemory} from "./curated_memory.js";
import {readRegionalContext} from "./regional_context.js";
import { normalizeChatHistory, contextualChatQuestions } from "./chat_history.js";
import { readCoreInputs } from "./einfo_io.js";
import {runWithChatbotBehavior} from "./chatbot_behavior_db.js";
import {readAiAnalysisConfig as readAnalysisConfig} from "./analysis_config_db.js";
// chatbot/server/situation_analyzer.js
//
// Situationsanalyse-System: Generiert rollenspezifische Handlungsvorschläge
// basierend auf der aktuellen Lage (funktioniert unabhängig vom Simulationsstatus)

import path from "path";
import { fileURLToPath } from "url";
import { normalizeGeoConfig, getTaskConfig, GEO_RAG_EXCLUDE_DOC_TYPES } from "./config.js";
import { logDebug, logError, logInfo } from "./logger.js";
// isSimulationRunning nicht mehr benötigt - KI-Analyse ist immer verfügbar
import { loadFilteringRules } from "./filtering_engine.js";
import { callLLMForChat } from "./llm_client.js";

import { NO_KNOWLEDGE_HIT, ROLE_DESCRIPTIONS, buildAnalysisEvidenceSummary, buildSituationAnalysisPrompts } from "./prompts.js";
import { OPERATIONAL_MIN, assembleSituationPrompt, fitSituationPrompt, knowledgeSection } from "./situation_prompt_budget.js";
import { createAnalysisOverview, readAnalysisData } from "./analysis_context.js";
import { getLLMSummarizedContext } from "./disaster_context.js";
import { setAnalysisContentStatus } from "../../server/routes/admin_filtering.js";
import { OPERATIONAL_EMPTY, OPERATIONAL_UNAVAILABLE, answerOperationalQuestion, formatOwnTasks, topIncidents } from "../../server/utils/operationalContext.mjs";
import { directOperationalOrder, parseOperationalQuestion, viennaParts } from "../../server/utils/operationalQuestion.mjs";
import { getKnowledgeContextWithSources, addToVectorRAG } from "./rag/rag_vector.js";
import { getCurrentSession } from "./rag/session_rag.js";
import { filterSuggestionsForRole, initSuggestionFilter, getExcludeContextForPrompt, feedbackLearningContext } from "./suggestion_filter.js";
import { detectContextualScope, shouldApplyGeoFence } from "./rag/geo_scope.js";
import { geoErrorMessage, isKnownGeoError } from "./geo/geo_errors.js";
import { isGeoQuestion, getEnhancedContext, detectChatIntent } from "./rag/query_router.js";

// PostGIS-Integration für Live-Geo-Kontext
import { isPostgisAvailable } from "./geo/postgis_geo.js";
import { getWebContext } from "./web/web_search.js";
import { getWeatherContext, getWeatherBrief } from "./weather/weather_context.js"; // Wetter (GeoSphere) – eigenes Modul
import { getPegelContext, getPegelBrief } from "./pegel/pegel_context.js"; // Pegel (BMLUK/eHYD) – eigenes Modul
import { rememberWebResults, getPendingWebResults, commitWebKnowledge, discardWebResults } from "./web/web_knowledge.js";

const __filename = fileURLToPath(import.meta.url);

// Prompt-Templates laden (einmalig beim Modulstart)
const __dirname = path.dirname(__filename);

// Pfade für Analyse-Storage
const ANALYSIS_DIR = path.resolve(__dirname, "../../server/data/situation_analysis");

const AI_ANALYSIS_DEFAULT_INTERVAL_MINUTES = 5;
const AI_ANALYSIS_MIN_INTERVAL_MINUTES = 1;

/**
 * Liest die BBox aus der Szenario-Konfiguration (SQL-Snapshot).
 * @returns {Promise<number[]|null>} [minLon, minLat, maxLon, maxLat] oder null
 */
async function readScenarioBbox() {

  const { scenario } = await readCoreInputs();
  return Array.isArray(scenario?.bbox) && scenario.bbox.length === 4 && scenario.bbox.every(Number.isFinite) ? scenario.bbox : null;

}

// In-Memory Cache
let regionalCacheKey = null;
async function validateRegionalCache(regional = undefined) {
  const current = regional === undefined ? await readRegionalContext({scopeOnly:true}) : regional;
  if (!current || current.key !== regionalCacheKey) analysisCache.clear();
  regionalCacheKey = current?.key ?? null;
  return current;
}
let analysisCache = new Map(); // role -> { timestamp, analysis }
const feedbackSnapshots=new Map();
let cacheLoaded = false;

// Analyse-Intervall (Default: 5 Minuten)
let analysisIntervalMs = 5 * 60 * 1000;
let analysisIntervalId = null;
let configPollTimer=null,configSyncing=null;

// Flag um gleichzeitige Analysen zu verhindern (Stream muss fertig sein bevor nächste Analyse startet)
let analysisInProgress = false;

// Zeitpunkt wann die letzte Analyse gestartet wurde (für Timer-Berechnung)
let lastAnalysisStartTime = null;

// Callback für SSE-Broadcast wenn Analyse fertig ist
let onAnalysisCompleteCallback = null;

/**
 * Setzt den Callback für SSE-Broadcast wenn eine Analyse abgeschlossen ist
 */
export function setOnAnalysisComplete(callback) {
  onAnalysisCompleteCallback = callback;
}

/**
 * Gibt zurück ob gerade eine Analyse läuft
 */
export function isAnalysisInProgress() {
  return analysisInProgress;
}

/**
 * Gibt den Timer-Status für die nächste Analyse zurück
 * Wird verwendet um im Frontend anzuzeigen, wann die nächste Analyse startet
 */
export function getAnalysisTimerStatus() {
  const now = Date.now();

  // Berechne Zeit bis zur nächsten Analyse
  let nextAnalysisInMs = null;
  let nextAnalysisInMinutes = null;

  if (analysisIntervalMs > 0 && lastAnalysisStartTime) {
    const timeSinceLastAnalysis = now - lastAnalysisStartTime;
    nextAnalysisInMs = Math.max(0, analysisIntervalMs - timeSinceLastAnalysis);
    nextAnalysisInMinutes = Math.ceil(nextAnalysisInMs / 60000);
  }

  return {
    analysisInProgress,
    lastAnalysisStartTime,
    analysisIntervalMs,
    analysisIntervalMinutes: analysisIntervalMs / 60000,
    nextAnalysisInMs,
    nextAnalysisInMinutes,
    isAutomatic: analysisIntervalMs > 0 && analysisIntervalId !== null
  };
}

/**
 * Holt gecachte Analyse für eine Rolle OHNE neue Analyse zu triggern
 * Gibt null zurück wenn kein Cache vorhanden ist
 */
export async function getCachedAnalysisForRole(role) {
  await validateRegionalCache();
  const normalizedRole = role.toUpperCase();
  if (!ROLE_DESCRIPTIONS[normalizedRole]) {
    return {
      error: `Unbekannte Rolle: ${role}`,
      validRoles: Object.keys(ROLE_DESCRIPTIONS)
    };
  }

  const cached = analysisCache.get(normalizedRole);
  if (!cached) {
    return {
      noCache: true,
      role: normalizedRole,
      message: "Noch keine Analyse durchgeführt"
    };
  }

  const now = Date.now();
  const cacheAge = now - cached.timestamp;

  return {
    ...cached.analysis,
    fromCache: true,
    cacheAge,
    nextAnalysisIn: Math.max(0, analysisIntervalMs - cacheAge),
    analysisInProgress
  };
}

// Intervall 0 = nur manuelle Auslösung (kein automatischer Loop)
function sanitizeAnalysisIntervalMinutes(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return AI_ANALYSIS_DEFAULT_INTERVAL_MINUTES;
  }
  // 0 ist erlaubt (nur manuelle Auslösung), sonst Minimum 1 Minute
  if (parsed > 0 && parsed < AI_ANALYSIS_MIN_INTERVAL_MINUTES) {
    return AI_ANALYSIS_MIN_INTERVAL_MINUTES;
  }
  return Math.floor(parsed);
}

/**
 * Gibt die aktuelle Analyse-Konfiguration zurück
 */
export async function getAnalysisConfig() {
  return await readAnalysisConfig();
}

/**
 * Initialisiert das Situationsanalyse-System
 */
export async function initSituationAnalyzer() {
  try {
    // Initialisiere Suggestion-Filter (lädt dismissed suggestions)
    await initSuggestionFilter();

    const cfg = await readAnalysisConfig();
    setAnalysisInterval(cfg.intervalMinutes);

    // Auto-start analysis loop if enabled and interval > 0
    if (cfg.enabled && cfg.intervalMinutes > 0) {
      startAnalysisLoop();
    }

    cacheLoaded = true;
    logInfo("Situationsanalyse-System initialisiert", {
      learnedSuggestionsCount: 0,
      analysisIntervalMinutes: cfg.intervalMinutes,
      loopStarted: cfg.enabled && cfg.intervalMinutes > 0
    });
  } catch (err) {
    logError("Fehler beim Initialisieren des Situationsanalyse-Systems", {
      error: String(err)
    });
  } finally {
    if(!configPollTimer){
      configPollTimer=setInterval(()=>syncAnalysisLoop().catch(()=>{}),10000);
      configPollTimer.unref?.();
    }
  }
}

/**
 * Prüft ob Situationsanalyse aktiv sein soll
 * (Immer aktiv - unabhängig vom Simulationsstatus)
 */
export function isAnalysisActive() {
  return true; // KI-Analyse ist immer verfügbar
}

/**
 * Gibt den Status der Situationsanalyse zurück
 */
export async function getAnalysisStatus() {
  await validateRegionalCache();
  const roles = Object.keys(ROLE_DESCRIPTIONS);
  const rolesAnalyzed = [];

  for (const role of roles) {
    const cached = analysisCache.get(role);
    if (cached && (Date.now() - cached.timestamp) < analysisIntervalMs) {
      rolesAnalyzed.push(role);
    }
  }

  return {
    isActive: isAnalysisActive(),
    analysisInterval: analysisIntervalMs,
    lastAnalysisTimes: Object.fromEntries(
      Array.from(analysisCache.entries()).map(([role, data]) => [role, data.timestamp])
    ),
    rolesAnalyzed,
    learnedSuggestionsCount: 0
  };
}

/**
 * Setzt das Analyse-Intervall
 * Bei Intervall 0: Loop wird gestoppt (nur manuelle Auslösung möglich)
 */
export function setAnalysisInterval(minutes) {
  const normalizedMinutes = sanitizeAnalysisIntervalMinutes(minutes);
  const nextMs=normalizedMinutes*60*1000;
  if(analysisIntervalMs===nextMs)return;
  analysisIntervalMs=nextMs;
  logInfo("Analyse-Intervall geändert", {
    intervalMinutes: normalizedMinutes,
    mode: normalizedMinutes === 0 ? "nur-manuell" : "automatisch"
  });

  if (analysisIntervalId) {
    clearInterval(analysisIntervalId);
    analysisIntervalId = null;
    // Nur neu starten wenn Intervall > 0
    if (normalizedMinutes > 0) {
      startAnalysisLoop();
    } else {
      logInfo("Automatische Analyse deaktiviert (Intervall=0, nur manuelle Auslösung)");
    }
  }
}

/**
 * Führt eine Gesamtanalyse für ALLE Rollen in einem LLM-Aufruf durch
 * Effizienter und konsistenter als einzelne Aufrufe pro Rolle
 *
 * WICHTIG: Diese Funktion wartet den LLM-Stream vollständig ab,
 * bevor weitere Schritte erfolgen. Das analysisInProgress-Flag
 * verhindert gleichzeitige Analysen.
 */
export async function analyzeAllRoles(forceRefresh = false) {
  if (!isAnalysisActive()) {
    return {
      error: "Analyse nicht aktiv (Simulation läuft)",
      isActive: false
    };
  }

  // Verhindere gleichzeitige Analysen - Stream muss erst fertig sein
  if (analysisInProgress) {
    logDebug("Analyse übersprungen - vorherige Analyse läuft noch (Stream nicht fertig)");
    return {
      error: "Analyse läuft bereits",
      inProgress: true
    };
  }

  const now = Date.now();
  const roles = Object.keys(ROLE_DESCRIPTIONS);

  const regional = await validateRegionalCache(await readRegionalContext());
  // Cache prüfen - wenn alle Rollen noch gültig sind, Cache zurückgeben
  if (!forceRefresh) {
    const allCached = roles.every(role => {
      const cached = analysisCache.get(role);
      return cached && (now - cached.timestamp) < analysisIntervalMs;
    });

    if (allCached) {
      const cachedResults = {};
      for (const role of roles) {
        cachedResults[role] = analysisCache.get(role).analysis;
      }
      return {
        fromCache: true,
        timestamp: analysisCache.get(roles[0]).timestamp,
        roles: cachedResults,
        nextAnalysisIn: analysisIntervalMs - (now - analysisCache.get(roles[0]).timestamp)
      };
    }
  }

  if (analysisInProgress) return {error:"Analyse läuft bereits",inProgress:true};
  // Flag setzen BEVOR die Analyse startet (inkl. Datenaufbereitung)
  analysisInProgress = true;
  lastAnalysisStartTime = Date.now();
  logInfo("Starte Gesamtanalyse für alle Rollen (Stream wird abgewartet)");

  try {
    // Konfiguration lesen für Context-Modus
    const analysisConfig = await readAnalysisConfig();
    const useLLMSummarization = analysisConfig.contextMode === "llm" ||
                                analysisConfig.llmSummarization?.enabled === true;

    // Einsatzdaten: Überblick aus der ESAS-Datenbank oder die (nicht empfohlene) LLM-Zusammenfassung davon
    const operational = await readAnalysisData();
    const rules = (await loadFilteringRules()).rules;
    const overview = await createAnalysisOverview(operational, rules);
    const analysisCfg = await getTaskConfig("analysis");
    const analysisRag = analysisCfg.rag || {};
    const operationalMaxChars = analysisRag.operationalMaxChars ?? 10000;

    let contextMode = "rules", buildOperational = overview.build;
    if (useLLMSummarization) {
      logInfo("Verwende LLM-basierte Zusammenfassung (2. LLM-Call)");
      const llmResult = await getLLMSummarizedContext({ maxLength: operationalMaxChars });
      contextMode = llmResult.llmUsed ? "llm" : "rules-fallback";
      logInfo("LLM-Zusammenfassung erhalten", { mode: contextMode, duration: llmResult.duration, summaryLength: llmResult.summary.length });
      // Schlägt die Zusammenfassung fehl, kommt der Überblick aus der Datenbank.
      if (llmResult.llmUsed) buildOperational = maxChars => llmResult.summary.slice(0, maxChars);
    }
    let disasterSummary = buildOperational(operationalMaxChars);

    // NEU: RAG-Kontext laden wenn aktiviert
    let ragContext = "";
    if (analysisConfig.useRagContext) {
      try {
        logInfo("Lade RAG-Kontext für Analyse");
        // Relevante Knowledge-Base-Informationen basierend auf der aktuellen Lage holen
        // Suchtext aus den wichtigsten Einsatzstellen; die Zahlen im Kopf sagen der Wissenssuche nichts.
        const ragQuery = `Einsatzlage: ${operational.status === "ok" ? topIncidents(operational, rules).map(i => `${i.type} ${i.title}`.trim()).join("; ").slice(0, 500) : ""}`;
        const ragResult = await getKnowledgeContextWithSources(ragQuery, {
          topK: analysisRag.knowledgeTopK ?? 5,
          maxChars: analysisRag.knowledgeMaxChars ?? 2000
        });
        if (ragResult && ragResult.context) {
          // RAG-Kontext mit Header formatieren
          ragContext = `---
RELEVANTE INFORMATIONEN AUS DER WISSENSDATENBANK (SOPs, Richtlinien, Vorschriften):

${ragResult.context}`;
          logInfo("RAG-Kontext geladen", {
            contextLength: ragResult.context.length,
            sourcesCount: ragResult.sources?.length || 0
          });
        }
      } catch (ragErr) {
        logError("Fehler beim Laden des RAG-Kontexts", { error: String(ragErr) });
        // Fortfahren ohne RAG-Kontext
      }
    }

    const feedbackScope=await initSuggestionFilter();

    // Exclude-Kontext: Existierende Tasks + abgelehnte Vorschläge (kompakt)
    // Damit das LLM weiß, was es NICHT vorschlagen soll
    const excludeContext = await getExcludeContextForPrompt(roles);

    // Wetter (GeoSphere): Warnungen + überschrittene Schwellwerte an die Lagezusammenfassung anhängen
    const weatherBrief = await getWeatherBrief({ purpose: "situation", readSummary:async()=>regional?.weather }).catch(() => "");
    // Pegel: erhöhte Wasserführung / starker Anstieg an die Lagezusammenfassung anhängen
    const pegelBrief = await getPegelBrief({ purpose: "situation", readSummary:async()=>regional?.pegel }).catch(() => "");
    const evidence = summary => buildAnalysisEvidenceSummary({disasterSummary:summary,weatherBrief,pegelBrief});
    const curated=await formatCuratedMemory(await readSharedCuratedMemory(evidence(disasterSummary)),evidence(disasterSummary));

    // Platz im Prompt: Vorlagen, Wetter, Pegel und Ausschlüsse zuerst, dann kürzt ESAS Wissensbasis und Einsatzdaten.
    const prompts = (summary, rag) => buildSituationAnalysisPrompts({ roles, disasterSummary: evidence(summary), excludeContext, ragContext: rag });
    const templateChars = Object.values(await prompts("", "")).join("").length;
    const fitted = fitSituationPrompt({ numCtx: analysisCfg.numCtx, maxTokens: analysisCfg.maxTokens, templateChars, question: "", history: [],
      knowledge: ragContext, blocks: curated, operationalMaxChars, buildOperational });
    // Die Vorlage der Lageanalyse ist lang. Bei zu kleiner Context Size bleiben mindestens die Zahlen und die wichtigsten Einträge.
    disasterSummary = fitted.operational.length < Math.min(OPERATIONAL_MIN, disasterSummary.length) ? buildOperational(OPERATIONAL_MIN) : fitted.operational;
    ragContext = [fitted.blocks, fitted.knowledge].filter(part => part.trim()).join("\n\n");
    const promptChars = templateChars + ragContext.length + disasterSummary.length;
    logInfo("Lageanalyse: Prompt-Aufteilung in Zeichen", fitted.sizes);
    if (promptChars > fitted.limit) logError("Lageanalyse: Context Size zu klein, das Modell kürzt den Prompt", { benötigt: promptChars, verfügbar: fitted.limit });
    await setAnalysisContentStatus({ timestamp: Date.now(), contextMode, ...(contextMode === "llm" ? {} : { shown: overview.result()?.shown ?? null, total: overview.result()?.total ?? null }) });

    // LLM-Prompts aus Templates generieren
    const {systemPrompt,userPrompt}=await prompts(disasterSummary, ragContext);
    disasterSummary = evidence(disasterSummary);

    let llmResponse;
    try {
      // LLM-Stream wird vollständig abgewartet bevor die Funktion zurückkehrt
      llmResponse = await callLLMForChat(systemPrompt, userPrompt, {
        taskType: "analysis" // Verwendet alle Parameter aus analysis-Task-Config
      });
    } catch (llmErr) {
      logError("LLM-Aufruf fehlgeschlagen bei Gesamtanalyse", {
        error: String(llmErr)
      });
      return {
        error: "KI-Modell nicht erreichbar oder Anfrage fehlgeschlagen",
        details: String(llmErr)
      };
    }

    // Prüfe ob LLM-Antwort gültig ist (erst nach vollständigem Stream)
    if (!llmResponse || typeof llmResponse !== "string" || !llmResponse.trim()) {
      logError("LLM gab leere Antwort bei Gesamtanalyse", {
        responseType: typeof llmResponse,
        responseLength: llmResponse?.length || 0
      });
      return {
        error: "KI-Modell hat keine gültige Antwort geliefert",
        details: "Leere oder ungültige Antwort vom Modell"
      };
    }

    // JSON parsen
    let parsed;
    try {
      const jsonMatch = llmResponse.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        parsed = JSON.parse(jsonMatch[0]);
      } else {
        throw new Error("Kein JSON in der Antwort gefunden");
      }
    } catch (parseErr) {
      logError("JSON-Parse-Fehler bei Gesamtanalyse", {
        error: String(parseErr),
        response: llmResponse.substring(0, 500)
      });
      return {
        error: "Analyse-Ergebnis konnte nicht verarbeitet werden",
        details: String(parseErr)
      };
    }

    // Fallback: Malformed LLM response format detection and conversion
    // Some models output formats like: { ".": { "1)": "summary", "2)": { "\"S1\"": "..." } } }
    // This tries to convert such formats to the expected structure
    if (parsed && !parsed.situation && !parsed.rolesSuggestions) {
      const convertMalformedResponse = (obj) => {
        // Check for the weird "." key pattern
        const dotContent = obj["."] || obj[""] || Object.values(obj)[0];
        if (!dotContent || typeof dotContent !== "object") return null;

        // Try to extract summary from numbered key like "1)"
        let summaryText = "";
        let rolesData = null;
        for (const [key, value] of Object.entries(dotContent)) {
          if (key.match(/^1\)?$/)) {
            summaryText = typeof value === "string" ? value : "";
          } else if (key.match(/^2\)?$/) && typeof value === "object") {
            rolesData = value;
          }
        }

        if (!rolesData) return null;

        // Convert role suggestions from format { "\"S1\"": "text", ... } to expected format
        const rolesSuggestions = {};
        const validRoles = ["LTSTB", "S1", "S2", "S3", "S4", "S5", "S6"];

        for (const [key, value] of Object.entries(rolesData)) {
          // Remove extra quotes from keys like "\"S1\"" -> "S1"
          const cleanKey = key.replace(/^["']|["']$/g, "").toUpperCase();
          const matchedRole = validRoles.find(r => cleanKey.includes(r));
          if (!matchedRole) continue;

          // Parse suggestion text into structured format
          const suggestionText = typeof value === "string" ? value : "";
          const suggestions = suggestionText
            .split(/\\n|-\s+/)
            .filter(line => line.trim().length > 10)
            .map((line, i) => ({
              priority: "medium",
              title: line.trim().substring(0, 60) + (line.length > 60 ? "..." : ""),
              description: line.trim(),
              reasoning: "Automatisch aus LLM-Antwort extrahiert",
              category: "coordination",
              isProactive: false
            }));

          if (suggestions.length > 0) {
            rolesSuggestions[matchedRole] = suggestions;
          }
        }

        if (Object.keys(rolesSuggestions).length === 0) return null;

        logDebug("Malformed LLM response converted to expected format", {
          originalKeys: Object.keys(obj),
          convertedRoles: Object.keys(rolesSuggestions)
        });

        return {
          situation: {
            summary: summaryText || "Automatisch konvertierte Analyse",
            severity: "medium",
            criticalFactors: []
          },
          rolesSuggestions
        };
      };

      const converted = convertMalformedResponse(parsed);
      if (converted) {
        parsed = converted;
      }
    }

    // Analyse-ID für diese Runde
    const analysisId = `analysis_${now}_${Math.random().toString(36).substr(2, 9)}`;
    const situation = parsed.situation || { summary: "Keine Zusammenfassung", severity: "medium", criticalFactors: [] };

    const normalizeRoleSuggestions = (raw) => {
      const unwrapSuggestions = (value) => {
        if (Array.isArray(value)) return value;
        if (value && typeof value === "object" && Array.isArray(value.suggestions)) {
          return value.suggestions;
        }
        return [];
      };

      if (!raw) return {};
      if (Array.isArray(raw)) {
        return raw.reduce((acc, entry) => {
          if (!entry || typeof entry !== "object") return acc;
          const key = String(entry.role || entry.roleId || "").toUpperCase();
          if (key) {
            acc[key] = unwrapSuggestions(entry.suggestions);
          }
          return acc;
        }, {});
      }
      if (typeof raw === "object") {
        return Object.fromEntries(
          Object.entries(raw).map(([key, value]) => [String(key).toUpperCase(), unwrapSuggestions(value)])
        );
      }
      return {};
    };

    const normalizedRoleSuggestions = normalizeRoleSuggestions(
      parsed.rolesSuggestions || parsed.roleSuggestions || parsed.roles || parsed.suggestions
    );

    // Role-owned knowledge must never be in the shared multi-role prompt.
    // Only roles with relevant information get an additional, isolated call;
    // accept exclusively that role's result, never a changed common situation.
    const roleKnowledge=await readRoleCuratedMemory(roles,disasterSummary);
    for(const role of roles){
      const isolated=await formatCuratedMemory(roleKnowledge[role],disasterSummary);
      const roleExperience=feedbackLearningContext(role);
      if(!isolated&&!roleExperience)continue;
      try{
        const {systemPrompt:isolatedSystem,userPrompt:isolatedUser}=await buildSituationAnalysisPrompts({
          roles:[role],disasterSummary,isolated:true,excludeContext:await getExcludeContextForPrompt([role]),
          ragContext:[operational.status==="ok"?formatOwnTasks(operational,role):"",isolated,roleExperience,ragContext].filter(Boolean).join("\n\n")});
        const raw=await callLLMForChat(isolatedSystem,isolatedUser,{taskType:"analysis"});
        const match=String(raw).match(/\{[\s\S]*\}/);
        if(!match)continue;
        const scoped=JSON.parse(match[0]);
        const suggestionRows=normalizeRoleSuggestions(scoped.rolesSuggestions||scoped.roleSuggestions||scoped.roles||scoped.suggestions)[role];
        if(Array.isArray(suggestionRows)&&suggestionRows.length){
          const preserved=(normalizedRoleSuggestions[role]??[]).filter(s=>["high","critical"].includes(s.priority));
          const important=new Set(preserved.map(s=>String(s.title).trim().toLowerCase()));
          normalizedRoleSuggestions[role]=[...preserved,...suggestionRows.filter(s=>!important.has(String(s.title).trim().toLowerCase()))];
        }
      }catch(error){logError("Rollenwissen-Analyse fehlgeschlagen",{role,error:String(error)});}
    }

    // Für jede Rolle Cache aktualisieren
    const results = {};
    let totalFiltered = 0;
    for (const role of roles) {
      const roleSuggestions = normalizedRoleSuggestions[role] || [];

      // Vorschläge mit IDs versehen
      const suggestionsWithIds = roleSuggestions.map((s, i) => ({
        ...s,
        id: `sug_${now}_${role}_${i}`,
        analysisId,
        targetRole: role,
        status: "new",
        createdAt: now
      }));

      // POST-PROCESSING: Filtere Duplikate (existierende Tasks + dismissed)
      // Dies hält die Prompts klein, da die Filterung NACH der LLM-Generierung erfolgt
      const filteredSuggestions = await filterSuggestionsForRole(suggestionsWithIds, role);
      totalFiltered += suggestionsWithIds.length - filteredSuggestions.length;

      const analysis = {
        analysisId,
        timestamp: now,
        role,
        situation,
        suggestions: filteredSuggestions,
        nextAnalysisIn: analysisIntervalMs
      };

      results[role] = analysis;
    }

    const verified = await validateRegionalCache();
    if (verified?.key !== regional?.key) {
      analysisCache.clear();
      return {error:"KI-Analysebereich geändert oder nicht verfügbar – Analyse erneut starten"};
    }
    if(verified) for (const [role,analysis] of Object.entries(results)) analysisCache.set(role,{timestamp:now,analysis});
    if(verified&&feedbackScope?.id){
      feedbackSnapshots.set(analysisId,{scope:feedbackScope,roles:results});
      while(feedbackSnapshots.size>10)feedbackSnapshots.delete(feedbackSnapshots.keys().next().value);
    }

    logInfo("Gesamtanalyse abgeschlossen", {
      roles: roles.length,
      totalSuggestions: Object.values(results).reduce((sum, r) => sum + r.suggestions.length, 0),
      filteredDuplicates: totalFiltered,
      severity: situation.severity
    });

    // SSE-Broadcast dass Analyse fertig ist
    if (onAnalysisCompleteCallback) {
      try {
        onAnalysisCompleteCallback({
          analysisId,
          timestamp: now,
          situation,
          roles: Object.keys(results),
          nextAnalysisIn: analysisIntervalMs
        });
      } catch (callbackErr) {
        logError("Fehler beim SSE-Broadcast", { error: String(callbackErr) });
      }
    }

    return {
      analysisId,
      timestamp: now,
      situation,
      roles: results,
      nextAnalysisIn: analysisIntervalMs
    };

  } catch (err) {
    logError("Fehler bei Gesamtanalyse", { error: String(err) });
    return {
      error: "Analyse fehlgeschlagen",
      details: String(err)
    };
  } finally {
    // Flag IMMER zurücksetzen, egal ob Erfolg oder Fehler
    analysisInProgress = false;
    logDebug("Gesamtanalyse beendet, Flag zurückgesetzt");
  }
}

/**
 * Holt Analyse für eine spezifische Rolle (aus Cache oder triggert Gesamtanalyse)
 */
export async function analyzeForRole(role, forceRefresh = false) {
  if (!isAnalysisActive()) {
    return {
      error: "Analyse nicht aktiv (Simulation läuft)",
      isActive: false
    };
  }

  const normalizedRole = role.toUpperCase();
  if (!ROLE_DESCRIPTIONS[normalizedRole]) {
    return {
      error: `Unbekannte Rolle: ${role}`,
      validRoles: Object.keys(ROLE_DESCRIPTIONS)
    };
  }

  // Cache prüfen
  await validateRegionalCache();
  const cached = analysisCache.get(normalizedRole);
  const now = Date.now();
  if (!forceRefresh && cached && (now - cached.timestamp) < analysisIntervalMs) {
    return {
      ...cached.analysis,
      fromCache: true,
      cacheAge: now - cached.timestamp,
      nextAnalysisIn: analysisIntervalMs - (now - cached.timestamp)
    };
  }

  // Gesamtanalyse durchführen (analysiert alle Rollen auf einmal)
  const allResults = await analyzeAllRoles(forceRefresh);

  if (allResults.error) {
    return allResults;
  }

  // Ergebnis für die angeforderte Rolle zurückgeben
  return allResults.roles[normalizedRole] || {
    error: `Keine Analyse für Rolle ${normalizedRole} gefunden`
  };
}

// Antworten mit Einsatzdaten dürfen nie dauerhaft in die Wissensbasis. Gespeichert wird nur, was hier ausdrücklich als
// allgemeine Antwort vermerkt ist; nach einem Neustart unbekannte Fragen gelten als Antwort mit Einsatzdaten.
const answersWithoutOperationalData = new Set();
const newQuestionId = () => `q_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
function rememberGeneralAnswer(questionId) {
  answersWithoutOperationalData.add(questionId);
  while (answersWithoutOperationalData.size > 500) answersWithoutOperationalData.delete(answersWithoutOperationalData.values().next().value);
}
const operationalSource = (data, result) => {
  const at = viennaParts(data.now).time;
  return { type: "operational", fileName: "ESAS-Datenbank", relevance: 100, preview: result?.shown
    ? `Stand ${at}, enthalten: ${result.shown.openIncidents} von ${result.total.openIncidents} offenen Einsatzstellen, ${result.shown.messages} von ${result.total.messages} Meldungen`
    : `Stand ${at}, direkt aus der Datenbank` };
};

/**
 * Direkte Antwort aus der ESAS-Datenbank oder null. Braucht kein Modell und kommt deshalb auch während der KI-Analyse.
 * @param {{operational?:object, mode?:string|null, history?:object[]}} options operational: Daten des Hauptservers mit den Rechten des Fragenden
 */
export async function answerFromDatabase(question, role, { operational = null, mode = null, history = [] } = {}) {
  if (!isAnalysisActive() || mode === "geo" || mode === "allgemein" || contextualChatQuestions(question, normalizeChatHistory(history)).length > 1) return null;
  let answer = null;
  if (operational?.status === "ok") {
    const result = answerOperationalQuestion(operational, question, { role: role.toUpperCase() });
    if (result.kind === "direct") answer = result.text;
  } else if (operational && directOperationalOrder(parseOperationalQuestion(question))) {
    answer = operational.status === "empty" ? OPERATIONAL_EMPTY : OPERATIONAL_UNAVAILABLE;
  }
  if (!answer) return null;
  return { questionId: newQuestionId(), question, answer, direct: true, confidence: null, timestamp: Date.now(), role: role.toUpperCase(), ragUsed: false,
    sources: operational.status === "ok" ? [operationalSource(operational)] : [] };
}

const directGeoAnswer = ({ question, role, context, onToken, answer, preview }) => {
  if (onToken) onToken(answer);
  return { questionId: newQuestionId(), question, answer, sources: [{ type: "postgis", fileName: "Geo-Datenbank (PostGIS)", relevance: 100, preview }],
    confidence: null, timestamp: Date.now(), role, context, ragUsed: true };
};
function formatGeoList({ locations, totalAvailable, scope, page = 1, offset = 0, note = "" }) {
  const lines = locations.map((row, i) => {
    const tags = row.tags_json || {};
    const phone = tags["contact:phone"] || tags.phone;
    const website = tags["contact:website"] || tags.website;
    const coordinates = Number.isFinite(row.lat) && Number.isFinite(row.lon) ? ` | Koordinaten: ${row.lat}, ${row.lon}` : "";
    return `${offset + i + 1}. ${row.name || "Unbenannt"} [${row.category_norm || "Kategorie unbekannt"}] – ${row.address_full || row.address || row.municipality || "Adresse nicht hinterlegt"}${note && row.distance_m > 0 ? ` | Entfernung: ${row.distance_m} m` : ""}${coordinates}${phone ? " | Telefon: " + phone : ""}${website ? " | Website: " + website : ""}`;
  });
  return `Geo-Datenbank: ${totalAvailable} Treffer (${scope || "Abfragegebiet"}). Seite ${page}, ${locations.length} angezeigt.\n\n` +
    (lines.join("\n") || (totalAvailable ? "Diese Seite enthält keine Einträge. Bitte eine frühere Seite wählen." : "Keine passenden Einträge gefunden.")) +
    (offset + locations.length < totalAvailable ? `\n\nWeitere Datensätze vorhanden. Frage: „Seite ${page + 1}“.` : "") + (note ? "\n\n" + note : "");
}

/**
 * Beantwortet eine Frage im Lage-Chat. Welche Quellen gelten, hängt vom Modus ab:
 *   Automatisch (null)  Einsatzdaten, Wissensbasis, bei Ortsbezug die Geo-Datenbank
 *   lage                Einsatzdaten und Wissensbasis
 *   geo                 nur Geo-Datenbank, Einsatzstellen nur als Bezugspunkt
 *   allgemein           nur Wissensbasis, keine Einsatzdaten
 * options.operational kommt vom Hauptserver. Sitzungsspeicher und Simulationsgedächtnis werden hier nie verwendet.
 */
export async function answerQuestion(question, role, context = "aufgabenboard", requestBbox = null, options = null) {
  if (!isAnalysisActive()) {
    return {
      error: "Fragen nicht möglich (Simulation läuft)",
      isActive: false
    };
  }

  const normalizedRole = role.toUpperCase();
  const taskType = "situation-question";
  const taskCfg = await getTaskConfig(taskType);
  const rag = taskCfg.rag || {};
  const onToken = options?.onToken || null;
  const history = normalizeChatHistory(options?.history);
  const scopeQuestions = contextualChatQuestions(question, history);
  const retrievalQuery = scopeQuestions.join("\n");
  const forcedMode = options?.mode || null; // "lage"|"geo"|"allgemein"|null
  const withOperational = forcedMode !== "allgemein";
  const operational = options?.operational ?? { status: "unavailable" };
  const geoContext = forcedMode === "geo" || (!forcedMode && isGeoQuestion(scopeQuestions));

  const direct = await answerFromDatabase(question, normalizedRole, { operational: options?.operational, mode: forcedMode, history });
  if (direct) {
    if (onToken) onToken(direct.answer);
    return { ...direct, context };
  }

  // BBOX-Filter für die Wissensbasis aufbauen — nur wenn shouldApplyGeoFence() true
  const taskGeo = normalizeGeoConfig(taskCfg.geo);
  let ragFilters = {};
  if (taskGeo.bboxFilterEnabled) {
    const explicitScope = detectContextualScope(scopeQuestions);
    const geoFenceActive = shouldApplyGeoFence({
      question: retrievalQuery,
      intent: null, // Intent nicht verfügbar in situation_analyzer
      hasGeoContext: geoContext,
      explicitScope,
    });
    const bbox = geoFenceActive ? requestBbox || await readScenarioBbox() : null;
    if (bbox) ragFilters = { bbox, bboxDocTypes: taskGeo.bboxFilterDocTypes };
    logDebug("answerQuestion: BBOX-Filter", { active: Boolean(bbox), explicitScope: explicitScope.mode, reason: explicitScope.reason });
  }

  // Geo-Quelle "db": Geo-Dokumente (Adressen/POI/Gebaeude) NICHT aus dem RAG
  // ziehen - Geodaten kommen ausschliesslich live aus PostGIS (getEnhancedContext).
  if (taskGeo.geoSource === "db") {
    ragFilters = { ...ragFilters, excludeDocTypes: GEO_RAG_EXCLUDE_DOC_TYPES };
  }

  const allSources = [];
  let blocks = "";
  const addBlock = (text, source, { first = false } = {}) => {
    blocks = first ? text + "\n\n" + blocks : blocks + (blocks ? "\n\n" : "") + text;
    allSources.push(source);
  };

  // Geo-Datenbank: Strukturierte Ergebnisse werden direkt angezeigt und nie durch ein Sprachmodell geschickt.
  const postgisReady = geoContext && await isPostgisAvailable();
  if (forcedMode === "geo" && (!postgisReady || taskGeo.geoSource === "rag")) return {error:"Geo-Datenbank nicht verfügbar oder nicht als Datenquelle aktiviert."};
  const geoIntent = geoContext ? detectChatIntent(retrievalQuery, scopeQuestions) : null;
  const structuredGeo = geoIntent?.type?.startsWith("geo_");
  if (structuredGeo && (!postgisReady || taskGeo.geoSource === "rag")) {
    return {error:"Geo-Datenbank nicht verfügbar; keine vollständige Abfrage möglich."};
  }
  if (forcedMode === "geo" && !structuredGeo) return {error:"GEO-Abfrage nicht eindeutig erkannt. Bitte Objektart und Gebiet angeben."};
  if (structuredGeo) {
    try {
      const bbox = ragFilters?.bbox || requestBbox || await readScenarioBbox();
      const geoResult = await getEnhancedContext(retrievalQuery, {
        scopeQuestions,
        bbox,
        scenarioConfig: { bbox },
        taskType: taskType,
        operationalChat: true,
        incidents: operational.status === "ok" ? operational.incidents : [],
        areas: operational.status === "ok" ? operational.areas : []
      });
      const data = geoResult?.data;
      const reply = (answer, preview) => directGeoAnswer({ question, role: normalizedRole, context, onToken, answer, preview });
      if (!data?._postgisContext) {
        return { error: "Keine verifizierten Geo-Daten verfügbar; keine Datenbankantwort möglich." };
      }
      // Structured database listings must not be reduced by the LLM or RAG character caps.
      if (data?.type === "geo_count" && data.scope && Number.isSafeInteger(data.count))
        return reply(`Geo-Datenbank: ${data.count} Treffer (${data.scope}).${data.note ? "\n\n" + data.note : ""}`, `${data.count} Treffer`);
      if (data?.type === "geo_list") return reply(formatGeoList(data), `${data.totalAvailable} Treffer`);
      return reply(data._postgisContext.trim(), "Direktes Abfrageergebnis");
    } catch (geoErr) {
      // Keine Antwort ohne verifizierte Geo-Daten.
      return { error: geoErrorMessage(geoErr, question), ...(isKnownGeoError(geoErr) ? { code: geoErr.code } : {}) };
    }
  }

  // Wissensbasis samt Fachbegriffsliste
  let knowledge = "", knowledgeMissing = false;
  if (rag.enabled !== false) {
    const found = await getKnowledgeContextWithSources(retrievalQuery, {
      topK: rag.knowledgeTopK ?? 3,
      maxChars: rag.knowledgeMaxChars ?? 1500,
      threshold: rag.knowledgeScoreThreshold ?? 0.2,
      filters: ragFilters,
      glossary: true
    });
    if (found.context) {
      knowledge = knowledgeSection(found.context);
      allSources.push(...found.sources.map(s => ({ type: "knowledge", fileName: s.fileName, relevance: s.score, preview: s.preview })));
    } else {
      knowledgeMissing = true;
      knowledge = knowledgeSection("");
    }
  }

  let regionalPromise;
  const regional=()=>regionalPromise ??= readRegionalContext();
  // Wetter (GeoSphere) bei Wetterfragen, Pegel bei Pegel-/Hochwasserfragen
  const weatherContext = await getWeatherContext({ query: retrievalQuery, purpose: "chat", readSummary:async()=>(await regional())?.weather }).catch(() => "");
  if (weatherContext) addBlock(weatherContext, { type: "weather", fileName: "GeoSphere Austria (Wetter)", relevance: 95, preview: "Wetterwarnungen, Messwerte, Nowcast, Prognose" }, { first: true });
  const pegelContext = await getPegelContext({ query: retrievalQuery, purpose: "chat", readSummary:async()=>(await regional())?.pegel }).catch(() => "");
  if (pegelContext) addBlock(pegelContext, { type: "pegel", fileName: "Pegel (ehyd.gv.at)", relevance: 95, preview: "Aktuelle Pegelstände, Trend, Wasserführung" }, { first: true });

  // Websuche: Vorrangige Quellen + optional Tool-Entscheidung des Modells. Fehler/offline -> ohne Web weiter.
  // Einsatzdaten gehen nie an die Websuche.
  let webResult = { context: "", sources: [], results: [], used: false };
  try {
    webResult = await getWebContext(retrievalQuery, { knowledgeHint: [knowledge, blocks].filter(Boolean).join("\n\n") });
    if (webResult.used) {
      blocks = webResult.context + "\n" + blocks;
      allSources.push(...webResult.sources);
    }
  } catch (webErr) {
    logError("answerQuestion: Websuche fehlgeschlagen", { error: String(webErr) });
  }

  // Private authorised memory goes only to the answer model, not web search.
  const curated=await formatCuratedMemory(options?.curatedMemory,retrievalQuery);
  if(curated)blocks=curated+"\n\n"+blocks;

  // Einsatzdaten mit den Rechten des Fragenden. Fehlen sie, steht das ausdrücklich im Prompt.
  let selection = null, buildOperational = null;
  if (withOperational) {
    const rules = operational.status === "ok" ? (await loadFilteringRules().catch(() => null))?.rules ?? null : null;
    buildOperational = budget => {
      if (operational.status === "empty") return OPERATIONAL_EMPTY;
      if (operational.status !== "ok") return OPERATIONAL_UNAVAILABLE;
      selection = answerOperationalQuestion(operational, scopeQuestions, { role: normalizedRole, budget, rules, allowDirect: false });
      return selection.text;
    };
  }

  try {
    const prompt = await assembleSituationPrompt({ role: normalizedRole, question, history, task: taskCfg, knowledge, blocks, buildOperational });
    logInfo("Lage-Chat: Prompt-Aufteilung in Zeichen", prompt.sizes);
    if (withOperational && operational.status === "ok") allSources.unshift(operationalSource(operational, selection));

    let answer;
    try {
      answer = await callLLMForChat(prompt.systemPrompt, question, { history: prompt.history, taskType, ...(onToken ? { stream: true, onToken } : {}) });
    } catch (llmErr) {
      logError("LLM-Aufruf fehlgeschlagen bei Fragebeantwortung", { role: normalizedRole, error: String(llmErr) });
      return {
        error: "KI-Modell nicht erreichbar oder Anfrage fehlgeschlagen",
        details: String(llmErr)
      };
    }

    // Prüfe ob LLM-Antwort gültig ist
    if (!answer || typeof answer !== "string" || !answer.trim()) {
      logError("LLM gab leere Antwort bei Fragebeantwortung", { role: normalizedRole, responseType: typeof answer, responseLength: answer?.length || 0 });
      return {
        error: "KI-Modell hat keine gültige Antwort geliefert",
        details: "Leere oder ungültige Antwort vom Modell"
      };
    }
    answer = answer.trim();
    // Hinweis kommt von ESAS, nicht vom Modell. Bei Fragen, die Einsatzdaten treffen, wäre er ohne Aussage.
    if (knowledgeMissing && !selection?.matched) {
      const note = `\n\nHinweis: ${NO_KNOWLEDGE_HIT}`;
      if (onToken) onToken(note);
      answer += note;
    }

    const questionId = newQuestionId();
    if (!withOperational) rememberGeneralAnswer(questionId);

    // Web-Ergebnisse bis zum Feedback merken (Übernahme ins RAG/PostGIS erst bei "Hilfreich")
    if (webResult.used) {
      await rememberWebResults(questionId, question, webResult.results);
    }

    // Confidence basierend auf den Quellen berechnen
    const hasRagSources = allSources.length > 0;
    const avgRelevance = hasRagSources
      ? allSources.reduce((sum, s) => sum + s.relevance, 0) / allSources.length / 100
      : 0.5;
    const confidence = hasRagSources ? Math.min(0.95, 0.6 + avgRelevance * 0.35) : 0.6;

    logInfo("Frage beantwortet", { questionId, role: normalizedRole, sources: allSources.length, confidence: confidence.toFixed(2) });

    return {
      questionId,
      question,
      answer,
      sources: allSources,
      confidence,
      timestamp: Date.now(),
      role: normalizedRole,
      context,
      ragUsed: hasRagSources
    };

  } catch (err) {
    logError("Fehler bei Fragebeantwortung", { role: normalizedRole, error: String(err) });
    return {
      error: "Frage konnte nicht beantwortet werden",
      details: String(err)
    };
  }
}

/**
 * Speichert Feedback zu einem Vorschlag (binäres System)
 */
export async function saveSuggestionFeedback({suggestionId,analysisId,helpful,userNotes,editedContent,userId,userRole,scope}) {
  const snapshot=feedbackSnapshots.get(analysisId);
  const original=snapshot?.roles?.[userRole]?.suggestions?.find(s=>s.id===suggestionId);
  if(!original||snapshot.scope.id!==scope?.id||snapshot.scope.generation!==scope?.generation)
    throw Object.assign(Error("Vorschlag nicht mehr gültig"),{status:409});
  const data=await createOperationalWorkerLink()("chatbot-feedback",{
    suggestionId,analysisId,helpful,actorId:userId,role:userRole,
    title:original.title,description:original.description??"",notes:userNotes??"",
    correctedTitle:editedContent?.title??null,correctedDescription:editedContent?.description??null
  },scope);
  await initSuggestionFilter();
  return data;
}

/**
 * Speichert Feedback zu einer Frage/Antwort (binäres System)
 * - Bei "Hilfreich": Frage+Antwort ins Session-RAG + Vector-RAG speichern
 * - Bei "Nicht hilfreich" mit Korrektur: Korrigierte Antwort speichern
 */
export async function saveQuestionFeedback({
  questionId,
  question,
  answer,
  helpful,
  correction,
  userId,
  userRole
}) {
  const feedbackId = `fb_q_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

  const feedbackData = {
    feedbackId,
    questionId,
    helpful,
    correction: correction || "",
    userId: userId || "anonymous",
    userRole: userRole || "unknown",
    timestamp: Date.now()
  };

  // Web-Ergebnisse dieser Antwort: bei "Hilfreich" übernehmen, sonst verwerfen
  const pendingWeb = await getPendingWebResults(questionId);
  const storable = answersWithoutOperationalData.has(questionId);
  const answerIsZeitgebunden = !!pendingWeb?.results?.some((r) => r.zeitgebunden);
  if (pendingWeb) {
    if (helpful) {
      feedbackData.webCommit = "gestartet";
      // Im Hintergrund: LLM-Namenszuordnung + Geocoding dauern, Feedback soll sofort zurückkommen
      commitWebKnowledge(questionId, { confirmedBy: userRole || userId || "unknown" })
        .catch((err) => logError("Web-Übernahme fehlgeschlagen", { questionId, error: String(err) }));
    } else {
      await discardWebResults(questionId);
    }
  }

  // Bei "Hilfreich" -> Frage+Antwort ins Session-RAG + Vector-RAG speichern
  // Ausnahme: Antwort beruht auf zeitgebundenen Webdaten (Wetter, Pegel ...) -> nicht dauerhaft speichern
  // und jede Antwort mit Einsatzdaten: Sie wäre nach dem Einsatz falsch und bliebe trotzdem in der Wissensbasis.
  if (helpful && question && answer && storable) {
    const ragEntryId = `qa_${questionId}`;
    const ragText = `Frage: ${question}\nAntwort: ${answer}`;

    try {
      // 1. Ins Session-RAG speichern (für aktuelle Session)
      const session = getCurrentSession();
      await session.add(ragEntryId, ragText, {
        type: "verified_qa",
        questionId,
        userId,
        userRole,
        source: "user_verified"
      });

      // 2. Ins Vector-RAG speichern (persistent für alle Sessions) - nicht bei zeitgebundenen Webdaten
      const vectorResult = answerIsZeitgebunden
        ? { success: false, skipped: "zeitgebunden" }
        : await addToVectorRAG(ragText, {
          fileName: "verified_answers",
          id: ragEntryId
        });

      logInfo("Hilfreiche Antwort ins RAG aufgenommen", {
        feedbackId,
        questionId,
        ragEntryId,
        vectorSuccess: vectorResult.success,
        vectorSkipped: vectorResult.skipped || null
      });
    } catch (err) {
      logError("Fehler beim Speichern ins RAG", {
        feedbackId,
        error: String(err)
      });
    }
  }

  // Bei "Nicht hilfreich" mit Korrektur -> Korrigierte Antwort speichern
  if (!helpful && correction && question && storable) {
    const correctionId = `correction_${questionId}`;
    const correctionText = `Frage: ${question}\nKorrigierte Antwort: ${correction}`;

    try {
      // Ins Session-RAG speichern
      const session = getCurrentSession();
      await session.add(correctionId, correctionText, {
        type: "correction",
        originalQuestionId: questionId,
        userId,
        userRole,
        source: "user_correction"
      });

      // Ins Vector-RAG speichern (persistent)
      const vectorResult = await addToVectorRAG(correctionText, {
        fileName: "user_corrections",
        id: correctionId
      });

      logInfo("Korrektur ins RAG aufgenommen", {
        feedbackId,
        questionId,
        correctionId,
        vectorSuccess: vectorResult.success
      });
    } catch (err) {
      logError("Fehler beim Speichern der Korrektur ins RAG", {
        feedbackId,
        error: String(err)
      });
    }
  }

  logInfo("Frage-Feedback gespeichert", {
    feedbackId,
    questionId,
    helpful,
    hasCorrection: !!correction,
    hasAnswer: !!answer
  });

  return feedbackData;
}

/**
 * Startet den automatischen Analyse-Loop
 * Analysiert alle Rollen in einem einzigen LLM-Aufruf
 *
 * Der Loop wird gestartet wenn:
 * - KI-Analyse aktiviert ist UND Chatbot gestartet wird (via syncAnalysisLoop)
 * - Chatbot bereits läuft UND Checkbox für KI-Analyse im Admin Panel gesetzt wird
 *
 * WICHTIG: Der LLM-Stream wird bei jeder Analyse vollständig abgewartet
 * bevor die nächste Analyse gestartet werden kann (analysisInProgress-Flag)
 */
export function startAnalysisLoop() {
  if (analysisIntervalId) {
    logDebug("Analyse-Loop läuft bereits");
    return;
  }

  // Bei Intervall 0: Kein automatischer Loop (nur manuelle Auslösung)
  if (analysisIntervalMs <= 0) {
    logDebug("Analyse-Loop nicht gestartet (Intervall=0, nur manuelle Auslösung)");
    return;
  }

  analysisIntervalId = setInterval(async () => {
    if (!isAnalysisActive()) {
      logDebug("Analyse übersprungen (Simulation aktiv)");
      return;
    }

    // analysisInProgress wird in analyzeAllRoles() geprüft
    // Falls vorherige Analyse noch läuft (Stream nicht fertig), wird übersprungen
    try {
      const cfg=await readAnalysisConfig();
      if(!cfg.enabled||cfg.intervalMinutes===0){stopAnalysisLoop();return;}
      await runWithChatbotBehavior(()=>analyzeAllRoles(true));
    } catch (err) {
      logError("Fehler bei automatischer Gesamtanalyse", { error: String(err) });
    }
  }, analysisIntervalMs);

  logInfo("Analyse-Loop gestartet", {
    intervalMs: analysisIntervalMs,
    mode: "all-roles-at-once"
  });
}

/**
 * Stoppt den automatischen Analyse-Loop
 *
 * Der Loop wird gestoppt wenn:
 * - Chatbot gestoppt wird (Prozess beendet sich -> Timer wird automatisch gestoppt)
 * - Checkbox für KI-Analyse im Admin Panel entfernt wird (via syncAnalysisLoop)
 */
export function stopAnalysisLoop() {
  if (analysisIntervalId) {
    clearInterval(analysisIntervalId);
    analysisIntervalId = null;
    logInfo("Analyse-Loop gestoppt");
  }
}

export async function syncAnalysisLoop(){
  if(configSyncing)return configSyncing;
  configSyncing=(async()=>{
    try{
      const cfg=await readAnalysisConfig();
      setAnalysisInterval(cfg.intervalMinutes);
      if(cfg.enabled&&cfg.intervalMinutes>0)startAnalysisLoop();
      else stopAnalysisLoop();
      return {enabled:cfg.enabled,intervalMinutes:cfg.intervalMinutes,running:Boolean(analysisIntervalId),manualOnly:cfg.intervalMinutes===0};
    }catch(error){stopAnalysisLoop();throw error;}
  })().finally(()=>{configSyncing=null;});
  return configSyncing;
}

// Export des aktuellen Disaster-Contexts
export { getCurrentDisasterContext } from "./disaster_context.js";
