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
import { getFilteredDisasterContextSummary, getCachedLLMSummary } from "./disaster_context.js";
import { callLLMForChat } from "./llm_client.js";

import { loadPromptTemplate, fillTemplate } from "./prompts.js";
import { getKnowledgeContextWithSources, addToVectorRAG } from "./rag/rag_vector.js";
import { getCurrentSession } from "./rag/session_rag.js";
import { filterSuggestionsForRole, initSuggestionFilter, getExcludeContextForPrompt, feedbackLearningContext } from "./suggestion_filter.js";
import { detectContextualScope, shouldApplyGeoFence } from "./rag/geo_scope.js";
import { hasGeoContext, getEnhancedContext, detectContextualIntent, IntentTypes, resolveContextualDistrict } from "./rag/query_router.js";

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

const ACTION_EVIDENCE_RULE = "Für sämtliche Handlungsvorschläge gilt: ausschließlich konkreter, aktueller, einsatzbezogener und rollenspezifischer Handlungsbedarf. Jeder Vorschlag muss den konkreten Auslöser aus aktuellen Einsatzdaten, Meldungen, Aufgaben, relevanten Warnungen, Messwerten, Prognosen oder nachweislich fehlenden sicherheitskritischen Informationen benennen und eine daraus folgende noch nicht erledigte Maßnahme begründen. Allgemeine Standardaufgaben, hypothetische Gefahren ohne aktuellen Bezug, bereits erledigte oder automatisch laufende Tätigkeiten nicht erneut vorschlagen. Keine Mindestanzahl erzwingen; bei fehlendem Handlungsbedarf eine leere Liste ausgeben. Normale stabile Pegel, unauffällige Wetterwerte, nicht betroffene Infrastruktur oder allgemeine SOPs allein sind kein Auslöser. Fehlende Daten sind keine Entwarnung; konkrete Risiken und begründete gezielte Abklärung bleiben zulässig.";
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

// Rollen-Beschreibungen für kontextbezogene Analysen
// Erweiterte Beschreibungen mit konkreten Aufgabenbereichen für präzise Vorschläge
const ROLE_DESCRIPTIONS = {
  "LTSTB": `Leiter Technischer Einsatzleitung - Gesamtverantwortung und strategische Führung.
    KERNAUFGABEN: Lagebesprechungen einberufen, Einsatzschwerpunkte festlegen, Ressourcenverteilung zwischen Abschnitten entscheiden,
    Eskalation an übergeordnete Stellen (BH, LWZ), Koordination mit externen Stellen (Gemeinde, Polizei, Rettung).
    ENTSCHEIDUNGEN: Evakuierungsanordnungen, Alarmstufen-Änderungen, Anforderung Katastrophenhilfe Bundesheer`,

  "S1": `Stabsstelle 1 - Personal (SKKM S. 41).
    KERNAUFGABEN: Kräfteübersicht führen, Kräfte anfordern und bereitstellen, Reserven bilden und bereitstellen, Ablösen planen und durchführen, Unterbringung planen, Dienstplan für den Stab führen. Einsatz der Reserve durch EL (SKKM S. 12–13); Bereitstellung der Unterkünfte durch S4 (S. 44).
    MESSBARE ERGEBNISSE: Erfasste Kräfte, verfügbare Reserve, geplanter Ablösezeitpunkt (nur wenn belegt)`,

  "S2": `Stabsstelle 2 - Lage (SKKM S. 42).
    KERNAUFGABEN: Lagekarte mit allen Einsatzstellen führen, Pegelstände/Messwerte dokumentieren,
    Lagemeldungen zu festen Zeiten erstellen, Wetterdaten abfragen.
    MESSBARE ERGEBNISSE: Lagemeldung Nr. X erstellt, Pegel bei Y cm, Z aktive Einsatzstellen dokumentiert`,

  "S3": `Stabsstelle 3 - Einsatz (SKKM S. 43).
    KERNAUFGABEN: Beiträge zur Gesamtlage zusammenfassen, auf Grundlage des Entschlusses des Einsatzleiters Durchführung planen und Aufträge ausarbeiten, Einzelerledigungen zusammenfassen, Einsatztagebuch führen, Leiter der Stabsarbeit ersatzweise vertreten (SKKM S. 39, 43).
    MESSBARE ERGEBNISSE: dokumentierte Aufträge und Rückmeldungen, vorhandene ETB-Einträge`,

  "S4": `Stabsstelle 4 - Versorgung und Logistik.
    KERNAUFGABEN: Material beschaffen (Sandsäcke, Pumpen, Treibstoff mit Mengenangaben), Nachschub organisieren,
    Gerätewartung koordinieren, Betankung sicherstellen, Materiallager einrichten; Verpflegung und Unterkünfte bereitstellen (SKKM S. 44).
    MESSBARE ERGEBNISSE: X Sandsäcke bestellt/geliefert, Y Liter Diesel verfügbar, Materiallager bei Adresse Z`,

  "S5": `Stabsstelle 5 - Presse und Öffentlichkeitsarbeit.
    KERNAUFGABEN: Pressemitteilungen mit konkreten Fakten erstellen, Warndurchsagen formulieren (Inhalt, Gebiet),
    Social-Media-Updates, Bürgertelefon koordinieren, Pressekonferenzen organisieren.
    MESSBARE ERGEBNISSE: Pressemeldung um HH:MM, Warnung für Gebiet X, Bürgertelefon erreichbar unter Y`,

  "S6": `Stabsstelle 6 - Kommunikation und IT.
    KERNAUFGABEN: Funkverkehr organisieren (Kanäle, Rufgruppen), IT-Systeme betreuen, Relaisstationen aufbauen,
    Kommunikationsausfälle beheben, Einsatzleitsystem-Support.
    MESSBARE ERGEBNISSE: Funkkanal X aktiv, Relaisstation bei Y aufgebaut, IT-Problem Z behoben`
};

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

    // Kontext holen (NEU: wahlweise regelbasiert oder LLM-basiert)
    const { getFilteredDisasterContextSummary, getLLMSummarizedContext } = await import("./disaster_context.js");

    let disasterSummary;
    let fingerprint = null;
    let contextMode;
    let contextDuration = 0;

    // Use analysis task RAG config for limits
    const analysisCfg = await getTaskConfig("analysis");
    const analysisRag = analysisCfg.rag || {};
    const analysisSummaryMaxLength = analysisRag.disasterSummaryMaxLength ?? 2500;

    if (useLLMSummarization) {
      // LLM-basierte Zusammenfassung verwenden
      logInfo("Verwende LLM-basierte Zusammenfassung (2. LLM-Call)");
      const llmResult = await getLLMSummarizedContext({ maxLength: analysisSummaryMaxLength });
      disasterSummary = llmResult.summary;
      fingerprint = llmResult.fingerprint;
      contextMode = llmResult.llmUsed ? "llm" : "rules-fallback";
      contextDuration = llmResult.duration;

      logInfo("LLM-Zusammenfassung erhalten", {
        mode: contextMode,
        duration: contextDuration,
        summaryLength: disasterSummary.length
      });
    } else {
      // Regelbasierte Filterung verwenden (Standard)
      logInfo("Verwende regelbasierte Filterung");
      const { summary, fingerprint: fp } = await getFilteredDisasterContextSummary({ maxLength: analysisSummaryMaxLength });
      disasterSummary = summary;
      fingerprint = fp;
      contextMode = "rules";
    }

    // NEU: RAG-Kontext laden wenn aktiviert
    let ragContext = "";
    if (analysisConfig.useRagContext) {
      try {
        logInfo("Lade RAG-Kontext für Analyse");
        // Relevante Knowledge-Base-Informationen basierend auf der aktuellen Lage holen
        const ragQuery = `Einsatzlage: ${disasterSummary.substring(0, 500)}`;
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

    // Rollen-Beschreibungen für Prompt
    const rolesDescription = roles.map(r => `- ${r}: ${ROLE_DESCRIPTIONS[r]}`).join("\n");

    // Exclude-Kontext: Existierende Tasks + abgelehnte Vorschläge (kompakt)
    // Damit das LLM weiß, was es NICHT vorschlagen soll
    const excludeContext = await getExcludeContextForPrompt(roles);

    // Wetter (GeoSphere): Warnungen + überschrittene Schwellwerte an die Lagezusammenfassung anhängen
    const weatherBrief = await getWeatherBrief({ purpose: "situation", readSummary:async()=>regional?.weather }).catch(() => "");
    if (weatherBrief) disasterSummary = `${disasterSummary || ""}\n\n${weatherBrief}`;
    // Pegel: erhöhte Wasserführung / starker Anstieg an die Lagezusammenfassung anhängen
    const pegelBrief = await getPegelBrief({ purpose: "situation", readSummary:async()=>regional?.pegel }).catch(() => "");
    if (pegelBrief) disasterSummary = `${disasterSummary || ""}\n\n${pegelBrief}`;
    disasterSummary = `${disasterSummary || ""}\n\n${ACTION_EVIDENCE_RULE}`;

    const curated=await formatCuratedMemory(await readSharedCuratedMemory(disasterSummary),disasterSummary);
    if(curated)ragContext=curated+"\n\n"+ragContext;

    // LLM-Prompts aus Templates generieren
    const systemPrompt = fillTemplate(await loadPromptTemplate("situation_analysis_system.txt"), {
      rolesDescription
    }) + "\n\nVERBINDLICHE VORRANGREGEL (überschreibt Mindestanzahlen und Beispielvorgaben): " + ACTION_EVIDENCE_RULE;

    const userPrompt = fillTemplate(await loadPromptTemplate("situation_analysis_user.txt"), {
      disasterSummary,
      excludeContext: excludeContext || "", // Leer wenn keine Ausschlüsse
      ragContext: ragContext || "" // RAG Knowledge-Base Kontext (wenn aktiviert)
    });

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
        const isolatedSystem=fillTemplate(await loadPromptTemplate("situation_analysis_system.txt"),{rolesDescription:`- ${role}: ${ROLE_DESCRIPTIONS[role]}`})+"\n\nVERBINDLICHE VORRANGREGEL: "+ACTION_EVIDENCE_RULE;
        const isolatedUser=fillTemplate(await loadPromptTemplate("situation_analysis_user.txt"),{disasterSummary,
          excludeContext:await getExcludeContextForPrompt([role]),ragContext:[isolated,roleExperience,ragContext].filter(Boolean).join("\n\n")});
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

/**
 * Beantwortet eine direkte Frage zur Lage
 * Nutzt RAG (Vector + Session) für fundierte Antworten mit Quellenangaben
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
  const geoContext = forcedMode === "geo"
    ? true
    : (forcedMode === "lage" || forcedMode === "allgemein")
      ? false
      : hasGeoContext(retrievalQuery);

  // If RAG is disabled, skip retrieval entirely
  if (rag.enabled === false) {
    logDebug("answerQuestion: RAG deaktiviert via Config");
  }

  // Konfiguration lesen für Context-Modus (wie bei timergesteuerter Analyse)
  const analysisConfig = await readAnalysisConfig();
  const useLLMSummarization = analysisConfig.contextMode === "llm" ||
                              analysisConfig.llmSummarization?.enabled === true;

  // Kontext holen - entsprechend der Konfiguration
  let disasterSummary = "";
  if (rag.enabled !== false) {
    const summaryMaxLength = rag.disasterSummaryMaxLength ?? 1500;
    if (useLLMSummarization) {
      logDebug("Fragebeantwortung: Verwende gecachte LLM-Zusammenfassung");
      const cachedResult = await getCachedLLMSummary({ maxLength: summaryMaxLength });
      disasterSummary = cachedResult.summary;
      if (cachedResult.fromCache) {
        logDebug("Fragebeantwortung: Cache-Alter", {
          cacheAge: Date.now() - cachedResult.timestamp
        });
      } else {
        logDebug("Fragebeantwortung: Kein Cache vorhanden, Fallback auf regelbasiert");
      }
    } else {
      logDebug("Fragebeantwortung: Verwende regelbasierte Filterung");
      const { summary } = await getFilteredDisasterContextSummary({ maxLength: summaryMaxLength });
      disasterSummary = summary;
    }
  }

  // BBOX-Filter für RAG aufbauen — nur wenn shouldApplyGeoFence() true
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

    if (geoFenceActive) {
      const bbox = requestBbox || await readScenarioBbox();
      if (bbox) {
        ragFilters = { bbox, bboxDocTypes: taskGeo.bboxFilterDocTypes };
        logDebug("answerQuestion: BBOX-Filter aktiv", {
          bbox,
          docTypes: taskGeo.bboxFilterDocTypes,
          source: requestBbox ? "request" : "scenario_config",
          explicitScope: explicitScope.mode,
        });
      }
    } else {
      logDebug("answerQuestion: BBOX-Filter nicht angewendet (kein Geo-Bezug)", {
        explicitScope: explicitScope.mode,
        reason: explicitScope.reason,
      });
    }
  }

  // Geo-Quelle "db": Geo-Dokumente (Adressen/POI/Gebaeude) NICHT aus dem RAG
  // ziehen - Geodaten kommen ausschliesslich live aus PostGIS (getEnhancedContext).
  if (taskGeo.geoSource === "db") {
    ragFilters = { ...ragFilters, excludeDocTypes: GEO_RAG_EXCLUDE_DOC_TYPES };
  }

  // RAG-Context holen (parallel für Performance) - use task-specific limits
  const knowledgeTopK = rag.knowledgeTopK ?? 3;
  const knowledgeMaxChars = rag.knowledgeMaxChars ?? 1500;
  const knowledgeScoreThreshold = rag.knowledgeScoreThreshold ?? 0.2;
  const sessionTopK = rag.sessionTopK ?? 3;
  const sessionMaxChars = rag.sessionMaxChars ?? 1000;

  let vectorRagResult = { context: "", sources: [] };
  let sessionContext = "";

  if (rag.enabled !== false) {
    [vectorRagResult, sessionContext] = await Promise.all([
      getKnowledgeContextWithSources(retrievalQuery, {
        topK: knowledgeTopK,
        maxChars: knowledgeMaxChars,
        threshold: knowledgeScoreThreshold,
        filters: ragFilters
      }),
      getCurrentSession().getContextForQuery(retrievalQuery, {
        maxChars: sessionMaxChars,
        topK: sessionTopK
      })
    ]);
  }

  // RAG-Context zusammenbauen
  let ragContextSection = "";
  const allSources = [];

  if (vectorRagResult.context) {
    ragContextSection += "FACHLICHES WISSEN (Knowledge-Base):\n" + vectorRagResult.context + "\n\n";
    allSources.push(...vectorRagResult.sources.map(s => ({
      type: "knowledge",
      fileName: s.fileName,
      relevance: s.score,
      preview: s.preview
    })));
  }

  if (sessionContext) {
    ragContextSection += sessionContext;
    allSources.push({
      type: "session",
      fileName: "Aktuelle Einsatzdaten",
      relevance: 100,
      preview: "Live-Daten aus laufendem Einsatz"
    });
  }

  // PostGIS Geo-Context: Wenn Frage einen Geo-Bezug hat, Live-Daten aus PostGIS holen
  const postgisReady = await isPostgisAvailable();
  const geoIntent = geoContext ? detectContextualIntent(retrievalQuery, scopeQuestions) : null;
  const structuredGeo = geoIntent?.type?.startsWith("geo_");
  if (structuredGeo && (!postgisReady || taskGeo.geoSource === "rag")) {
    return {error:"Geo-Datenbank nicht verfügbar; keine vollständige Abfrage möglich."};
  }
  if (postgisReady && geoContext && taskGeo.geoSource !== "rag") {
    try {
      const bbox = ragFilters?.bbox || requestBbox || await readScenarioBbox();
      const geoResult = await getEnhancedContext(retrievalQuery, {
        scopeQuestions,
        bbox,
        scenarioConfig: { bbox },
        taskType: taskType,
      });
      // Structured database responses must never be passed through a generative model.
      if (structuredGeo && !geoResult?.data?._postgisContext) {
        return { error: "Keine verifizierten Geo-Daten verfügbar; keine Datenbankantwort möglich." };
      }
      // Structured database listings must not be reduced by the LLM or RAG character caps.
      if (geoResult?.data?.type === "geo_count" && geoResult.data.scope && Number.isSafeInteger(geoResult.data.count)) {
        const {count,scope} = geoResult.data;
        const answer = `Geo-Datenbank: ${count} Treffer (${scope}).`;
        if (onToken) onToken(answer);
        return { questionId: `q_${Date.now()}_${Math.random().toString(36).slice(2)}`, question, answer,
          sources: [{type:"postgis", fileName:"Geo-Datenbank (PostGIS)", relevance:100, preview:`${count} Treffer`}],
          confidence: null, timestamp: Date.now(), role: normalizedRole, context, ragUsed: true };
      }
      if (geoResult?.data?.type === "geo_list") {
        const { locations, totalAvailable, scope, page = 1, offset = 0 } = geoResult.data;
        const lines = locations.map((row, i) => {
          const tags = row.tags_json || {};
          const phone = tags["contact:phone"] || tags.phone;
          const website = tags["contact:website"] || tags.website;
          const coordinates = Number.isFinite(row.lat) && Number.isFinite(row.lon) ? ` | Koordinaten: ${row.lat}, ${row.lon}` : "";
          return `${offset + i + 1}. ${row.name || "Unbenannt"} [${row.category_norm || "Kategorie unbekannt"}] – ${row.address_full || row.address || row.municipality || "Adresse nicht hinterlegt"}${coordinates}${phone ? " | Telefon: " + phone : ""}${website ? " | Website: " + website : ""}`;
        });
        const answer = `Geo-Datenbank: ${totalAvailable} Treffer (${scope || "Abfragegebiet"}). Seite ${page}, ${locations.length} angezeigt.\n\n` +
          (lines.join("\n") || (totalAvailable ? "Diese Seite enthält keine Einträge. Bitte eine frühere Seite wählen." : "Keine passenden Einträge gefunden.")) +
          (offset + locations.length < totalAvailable ? `\n\nWeitere Datensätze vorhanden. Frage: „Seite ${page + 1}“.` : "");
        if (onToken) onToken(answer);
        return { questionId: `q_${Date.now()}_${Math.random().toString(36).slice(2)}`, question, answer,
          sources: [{type:"postgis", fileName:"Geo-Datenbank (PostGIS)", relevance:100, preview:`${totalAvailable} Treffer`}],
          confidence: null, timestamp: Date.now(), role: normalizedRole, context, ragUsed: true };
      }
      if (structuredGeo) {
        const answer = geoResult.data._postgisContext.trim();
        if (onToken) onToken(answer);
        return { questionId: `q_${Date.now()}_${Math.random().toString(36).slice(2)}`, question, answer,
          sources: [{type:"postgis", fileName:"Geo-Datenbank (PostGIS)", relevance:100, preview:"Direktes Abfrageergebnis"}],
          confidence: null, timestamp: Date.now(), role: normalizedRole, context, ragUsed: true };
      }
      if (forcedMode === "geo" && geoIntent?.type === IntentTypes.SEMANTIC) {
        return {error:"GEO-Abfrage nicht eindeutig erkannt. Bitte Objektart und Gebiet angeben."};
      }
      if (geoResult?.context) {
        ragContextSection += "\n\n" + geoResult.context;
        allSources.push({
          type: "postgis",
          fileName: "OSM/PostGIS Live-Daten",
          relevance: 95,
          preview: "Geografische Daten aus OpenStreetMap (PostGIS)"
        });
        logDebug("answerQuestion: PostGIS Geo-Kontext hinzugefügt", {
          contextLength: geoResult.context.length,
          intentType: geoResult.intent?.type,
        });
      }
    } catch (geoErr) {
      logError("answerQuestion: PostGIS Geo-Kontext Fehler", { error: String(geoErr) });
      if (geoContext) return { error: String(geoErr?.message || "").startsWith("Bezirksgrenzen fehlen.") ? geoErr.message : "Geo-Datenbankabfrage fehlgeschlagen", details: String(geoErr) };
      // Weiter ohne Geo-Kontext
    }
  }

  if (forcedMode === "geo" && (!postgisReady || taskGeo.geoSource === "rag")) return {error:"Geo-Datenbank nicht verfügbar oder nicht als Datenquelle aktiviert."};

  let regionalPromise;
  const regional=()=>regionalPromise ??= readRegionalContext();
  // Wetter (GeoSphere) bei Wetterfragen – sofern nicht bereits über den Geo-Kontext enthalten
  if (!ragContextSection.includes("WETTERLAGE")) {
    const weatherContext = await getWeatherContext({ query: retrievalQuery, purpose: "chat", readSummary:async()=>(await regional())?.weather }).catch(() => "");
    if (weatherContext) {
      ragContextSection = weatherContext + "\n\n" + ragContextSection;
      allSources.push({ type: "weather", fileName: "GeoSphere Austria (Wetter)", relevance: 95, preview: "Wetterwarnungen, Messwerte, Nowcast, Prognose" });
    }
  }
  // Pegel bei Pegel-/Hochwasserfragen – sofern nicht bereits enthalten
  if (!ragContextSection.includes("PEGEL (")) {
    const pegelContext = await getPegelContext({ query: retrievalQuery, purpose: "chat", readSummary:async()=>(await regional())?.pegel }).catch(() => "");
    if (pegelContext) {
      ragContextSection = pegelContext + "\n\n" + ragContextSection;
      allSources.push({ type: "pegel", fileName: "Pegel (ehyd.gv.at)", relevance: 95, preview: "Aktuelle Pegelstände, Trend, Wasserführung" });
    }
  }

  // Websuche (nur Chat/Situationsfragen - answerQuestion ist bei laufender Simulation gesperrt)
  // Vorrangige Quellen + optional Tool-Entscheidung des Modells. Fehler/offline -> ohne Web weiter.
  let webResult = { context: "", sources: [], results: [], used: false };
  try {
    webResult = await getWebContext(retrievalQuery, { knowledgeHint: ragContextSection });
    if (webResult.used) {
      ragContextSection = webResult.context + "\n" + ragContextSection;
      allSources.push(...webResult.sources);
    }
  } catch (webErr) {
    logError("answerQuestion: Websuche fehlgeschlagen", { error: String(webErr) });
  }

  // Private authorised memory goes only to the answer model, not web search.
  const curated=await formatCuratedMemory(options?.curatedMemory,retrievalQuery);
  if(curated)ragContextSection=curated+"\n\n"+ragContextSection;

  // Truncate combined context to totalMaxChars safety cap
  const totalMaxChars = rag.totalMaxChars ?? 12000;
  if (ragContextSection.length > totalMaxChars) {
    ragContextSection = ragContextSection.slice(0, totalMaxChars) + "\n... (gekürzt)";
  }

  // System-Prompt aus Template generieren
  const systemPrompt = fillTemplate(await loadPromptTemplate("situation_question_system.txt"), {
    role: normalizedRole,
    roleDescription: ROLE_DESCRIPTIONS[normalizedRole] || "Stabsmitglied",
    disasterSummary,
    ragContext: ragContextSection
  }) + "\n\nBei Fragen nach Maßnahmen gilt: " + ACTION_EVIDENCE_RULE;

  try {
    let answer;
    try {
      const llmOptions = {
        history,
        taskType // Eigener Task-Typ für Fragen (Text-Output, kein JSON)
      };
      // Enable streaming with external token callback if provided
      if (onToken) {
        llmOptions.stream = true;
        llmOptions.onToken = onToken;
      }
      answer = await callLLMForChat(systemPrompt, question, llmOptions);
    } catch (llmErr) {
      logError("LLM-Aufruf fehlgeschlagen bei Fragebeantwortung", {
        question,
        role: normalizedRole,
        error: String(llmErr)
      });
      return {
        error: "KI-Modell nicht erreichbar oder Anfrage fehlgeschlagen",
        details: String(llmErr)
      };
    }

    // Prüfe ob LLM-Antwort gültig ist
    if (!answer || typeof answer !== "string" || !answer.trim()) {
      logError("LLM gab leere Antwort bei Fragebeantwortung", {
        question,
        role: normalizedRole,
        responseType: typeof answer,
        responseLength: answer?.length || 0
      });
      return {
        error: "KI-Modell hat keine gültige Antwort geliefert",
        details: "Leere oder ungültige Antwort vom Modell"
      };
    }

    const questionId = `q_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

    // Web-Ergebnisse bis zum Feedback merken (Übernahme ins RAG/PostGIS erst bei "Hilfreich")
    if (webResult.used) {
      await rememberWebResults(questionId, question, webResult.results);
    }

    // Confidence basierend auf RAG-Quellen berechnen
    const hasRagSources = allSources.length > 0;
    const avgRelevance = hasRagSources
      ? allSources.reduce((sum, s) => sum + s.relevance, 0) / allSources.length / 100
      : 0.5;
    const confidence = hasRagSources ? Math.min(0.95, 0.6 + avgRelevance * 0.35) : 0.6;

    logInfo("Frage mit RAG beantwortet", {
      questionId,
      role: normalizedRole,
      ragSourcesCount: allSources.length,
      confidence: confidence.toFixed(2)
    });

    return {
      questionId,
      question,
      answer: answer.trim(),
      sources: allSources,
      confidence,
      timestamp: Date.now(),
      role: normalizedRole,
      context,
      ragUsed: hasRagSources
    };

  } catch (err) {
    logError("Fehler bei Fragebeantwortung", {
      question,
      role: normalizedRole,
      error: String(err)
    });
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
  if (helpful && question && answer) {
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
  if (!helpful && correction && question) {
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
