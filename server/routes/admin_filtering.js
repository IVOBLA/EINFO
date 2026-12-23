import {createConfigModuleStore,getConfigModules} from "../services/configModuleStore.mjs";
import {validateFilteringRules} from "../utils/filteringRulesConfig.mjs";
import {aiAnalysisConfigStore} from "../services/aiAnalysisConfigStore.mjs";
import {User_requireAdmin} from "../User_auth.mjs";
import {syncAiAnalysisLoop} from "../chatbotRunner.js";
// server/routes/admin_filtering.js
//
// Admin-Endpunkte für Filter-Regeln Verwaltung und Monitoring

import express from "express";
import { withScenarioLifecycleLock } from "../utils/scenarioLifecycle.mjs";
import fsPromises from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const router = express.Router();

const rulesStore=createConfigModuleStore("filteringRules");
const learnedStore=createConfigModuleStore("learnedFilters");
const ANALYSIS_STATUS_FILE = path.resolve(__dirname, "../data/last_analysis_status.json");

// Vordefinierte Standard-Regeln (R1-R5)
const DEFAULT_RULES = {
  version: "1.0.0",
  limits: {
    max_total_tokens: 2500,
    max_context_size_kb: 50
  },
  rules: {
    R1_ABSCHNITTE_PRIORITAET: {
      enabled: true,
      description: "Filtert Abschnitte nach Priorität und zeigt die wichtigsten",
      applies_to: "board",
      priority_factors: [
        { field: "critical_incidents", operator: ">", value: 0, score: 100 },
        { field: "total_incidents", operator: ">=", value: 5, score: 50 },
        { field: "total_personnel", operator: ">=", value: 20, score: 30 },
        { field: "avg_personnel_per_incident", operator: ">=", value: 5, score: 20 }
      ],
      output: {
        max_items: 5
      }
    },
    R2_PROTOKOLL_RELEVANZ: {
      enabled: true,
      description: "Filtert Protokoll-Einträge nach Relevanz",
      applies_to: "protocol",
      scoring: {
        base_score: 0.5,
        factors: [
          { name: "Offene Fragen", pattern: "\\?", weight: 0.3, learnable: true },
          { name: "Ressourcen-Anfrage", keywords: ["anfordern", "anforderung", "benötigt", "brauchen", "verstärkung"], weight: 0.25, learnable: true },
          { name: "Statusmeldung", keywords: ["status", "lage", "situation", "aktuell"], weight: 0.15, learnable: true },
          { name: "Dringend", keywords: ["dringend", "sofort", "kritisch", "notfall", "alarm"], weight: 0.4, learnable: false },
          { name: "Warnung", keywords: ["warnung", "achtung", "gefahr", "vorsicht"], weight: 0.35, learnable: false }
        ]
      },
      output: {
        max_entries: 10,
        min_score: 0.6,
        show_score: false
      }
    },
    R3_TRENDS_ERKENNUNG: {
      enabled: true,
      description: "Erkennt Trends in der Einsatzentwicklung",
      applies_to: "board",
      time_windows: [60, 120],
      output: {
        forecast_horizon_minutes: 120
      }
    },
    R4_RESSOURCEN_STATUS: {
      enabled: true,
      description: "Analysiert den Ressourcen-Status und erkennt Engpässe",
      applies_to: "board",
      aggregation: {
        highlight_threshold: {
          utilization_percent: 80
        }
      }
    },
    R5_STABS_FOKUS: {
      enabled: false,
      description: "Aggregiert Daten für Stabs-Ansicht (nur kritische Einzeleinsätze)",
      applies_to: "all",
      scoring: {
        base_score: 0.5,
        factors: [
          { name: "Offene Fragen", pattern: "\\?", weight: 0.3, learnable: true, custom: false },
          { name: "Personen in Gefahr", keywords: ["eingeklemmt", "vermisst", "kind", "kinder", "verletzte", "bewusstlos"], weight: 0.5, learnable: true, custom: false },
          { name: "Evakuierung", keywords: ["evaku", "räumung", "räumen"], weight: 0.45, learnable: true, custom: false },
          { name: "Infrastruktur kritisch", keywords: ["strom", "wasserwerk", "damm", "brücke", "gas", "bahn", "öbb"], weight: 0.35, learnable: true, custom: false }
        ]
      },
      output: {
        min_score: 0.6,
        max_individual_incidents: 3,
        fallback_top_n_incidents: 5,
        show_score: false
      },
      max_individual_incidents: 3,
      min_required: 3,
      fallback_top_n: 5,
      stab_mode: {
        aggregate_to_sections: true,
        max_individual_incidents: 3,
        show_individual_incidents_only_if: [
          { field: "priority", value: "critical" },
          { field: "has_open_questions", value: true }
        ]
      }
    }
  }
};

async function loadRulesOrDefault(){
  return validateFilteringRules(await rulesStore.get());
}

function normalizeRules(inputRules = {}) {
  const normalizedRules = {
    ...inputRules,
    rules: {
      ...(inputRules.rules || {})
    }
  };
  let updated = false;

  const defaultR5 = DEFAULT_RULES.rules.R5_STABS_FOKUS;
  if (!normalizedRules.rules.R5_STABS_FOKUS) {
    normalizedRules.rules.R5_STABS_FOKUS = defaultR5;
    updated = true;
    return { normalizedRules, updated };
  }

  const r5 = { ...normalizedRules.rules.R5_STABS_FOKUS };
  if (!r5.scoring && r5.critical_scoring) {
    r5.scoring = { ...r5.critical_scoring };
    updated = true;
  } else if (!r5.scoring) {
    r5.scoring = { ...defaultR5.scoring };
    updated = true;
  } else {
    if (r5.scoring.base_score == null) {
      r5.scoring.base_score = defaultR5.scoring.base_score;
      updated = true;
    }
    if (!Array.isArray(r5.scoring.factors)) {
      r5.scoring.factors = defaultR5.scoring.factors;
      updated = true;
    }
  }

  if (!r5.output) {
    r5.output = { ...defaultR5.output };
    updated = true;
  } else {
    for (const [key, value] of Object.entries(defaultR5.output || {})) {
      if (r5.output[key] == null) {
        r5.output[key] = value;
        updated = true;
      }
    }
  }

  if (r5.output?.max_individual_incidents == null && r5.stab_mode?.max_individual_incidents != null) {
    r5.output.max_individual_incidents = r5.stab_mode.max_individual_incidents;
    updated = true;
  }
  if (r5.output?.fallback_top_n_incidents == null && r5.fallback_top_n != null) {
    r5.output.fallback_top_n_incidents = r5.fallback_top_n;
    updated = true;
  }
  if (r5.output?.min_score == null && r5.critical_scoring?.min_score != null) {
    r5.output.min_score = r5.critical_scoring.min_score;
    updated = true;
  }

  normalizedRules.rules.R5_STABS_FOKUS = r5;
  return { normalizedRules, updated };
}

/**
 * Stellt sicher, dass das Verzeichnis existiert
 */
async function ensureDir(filePath) {
  const dir = path.dirname(filePath);
  try {
    await fsPromises.mkdir(dir, { recursive: true });
  } catch (err) {
    // Verzeichnis existiert bereits
  }
}

/**
 * Speichert den letzten Analyse-Status in eine Datei
 * (wird von disaster_context.js im Chatbot-Server aufgerufen)
 */
export async function setLastAnalysisStatus(status) {
  const statusData = {
    ...status,
    timestamp: Date.now()
  };
  try {
    await ensureDir(ANALYSIS_STATUS_FILE);
    await fsPromises.writeFile(
      ANALYSIS_STATUS_FILE,
      JSON.stringify(statusData, null, 2),
      "utf8"
    );
  } catch (err) {
    console.error("Fehler beim Speichern des Analyse-Status:", err);
  }
}

/**
 * Was die letzte Lageanalyse an Einsatzdaten enthalten hat. Eigene Datei, weil Simulation und Chatbot-Seite den
 * Status oben bei jedem Aufruf überschreiben.
 */
const ANALYSIS_CONTENT_FILE = path.resolve(__dirname, "../data/last_analysis_content.json");
export async function setAnalysisContentStatus(content) {
  try {
    await ensureDir(ANALYSIS_CONTENT_FILE);
    await fsPromises.writeFile(ANALYSIS_CONTENT_FILE, JSON.stringify(content), "utf8");
  } catch (err) {
    console.error("Fehler beim Speichern des Analyse-Inhalts:", err);
  }
}
async function loadAnalysisContent() {
  try { return JSON.parse(await fsPromises.readFile(ANALYSIS_CONTENT_FILE, "utf8")); } catch { return null; }
}

/**
 * Lädt den letzten Analyse-Status aus der Datei
 */
async function loadLastAnalysisStatus() {
  try {
    const raw = await fsPromises.readFile(ANALYSIS_STATUS_FILE, "utf8");
    return JSON.parse(raw);
  } catch (err) {
    // Datei existiert noch nicht - OK
    return null;
  }
}

/**
 * GET /api/admin/filtering-rules/status
 * Gibt Status der Filterregeln und letzte Analyse zurück
 */
router.get("/status", User_requireAdmin, async (req, res) => {
  try {
    const config=await getConfigModules(["filteringRules","learnedFilters"]);
    const rules=validateFilteringRules(config.filteringRules);
    // The seed represents the pre-learning state; no JSON fallback.
    const stored=config.learnedFilters;
    const learned=stored.last_updated?stored:null;

    // Erstelle Status-Übersicht
    const status = {
      rules: {
        version: rules.version,
        limits: rules.limits,
        definitions: Object.entries(rules.rules || {}).map(([id, rule]) => ({
          id,
          enabled: rule.enabled,
          description: rule.description,
          applies_to: rule.applies_to
        }))
      },

      learned: learned ? {
        version: learned.version,
        last_updated: learned.last_updated,
        contexts_analyzed: learned.context_effectiveness?.contexts_analyzed || 0,
        feedback_received: learned.context_effectiveness?.feedback_received || 0,
        avg_helpfulness: learned.context_effectiveness?.avg_helpfulness || 0,

        protocol_factors: Object.entries(learned.learned_weights?.protocol_factors || {}).map(([name, data]) => ({
          name,
          initial_weight: data.initial_weight,
          current_weight: data.current_weight,
          feedback_count: data.feedback_count,
          helpful_count: data.helpful_count,
          success_rate: data.success_rate
        }))
      } : null,

      lastAnalysis: (await loadLastAnalysisStatus())?.lastAnalysis || null,
      analysisContent: await loadAnalysisContent()
    };

    res.json(status);
  } catch (err) {
    console.error("Fehler beim Laden des Filter-Status:", err);
    res.status(err?.status||500).json({
      error: "Fehler beim Laden des Filter-Status",
      details: String(err)
    });
  }
});

/**
 * GET /api/admin/filtering-rules
 * Gibt vollständige Regel-Definition zurück
 */
router.get("/", User_requireAdmin, async (req, res) => {
  try {
    const rules = await loadRulesOrDefault();
    res.json(rules);
  } catch (err) {
    console.error("Fehler beim Laden der Regeln:", err);
    res.status(err?.status||500).json({
      error: "Fehler beim Laden der Regeln",
      details: String(err)
    });
  }
});

/**
 * PUT /api/admin/filtering-rules
 * Aktualisiert Regel-Definition (komplettes Überschreiben)
 */
router.put("/",User_requireAdmin,async(req,res)=>{
  try{
    const candidate=validateFilteringRules(req.body);
    const {normalizedRules}=normalizeRules(structuredClone(candidate));
    await rulesStore.update(()=>validateFilteringRules(normalizedRules),req.user?.id);
    res.json({success:true,message:"Regeln erfolgreich aktualisiert"});
  }catch(err){res.status(err?.status||500).json({error:err.message});}
});

/**
 * GET /api/admin/filtering-rules/learned
 * Gibt gelernte Filter zurück
 */
router.get("/learned", User_requireAdmin, async (req, res) => {
  try {res.json(await learnedStore.get());}
  catch(err){res.status(err?.status||503).json({error:"Gelernte Filter nicht verfügbar"});}
});

router.get("/ai-analysis-config",User_requireAdmin,async(_req,res)=>{
  try{res.json(await aiAnalysisConfigStore.get());}
  catch(err){res.status(err?.status||503).json({error:"AI-Analyse-Konfiguration nicht verfügbar"});}
});
router.put("/ai-analysis-config",User_requireAdmin,async(req,res)=>{
  try{
    const config=await aiAnalysisConfigStore.save(req.body,req.user?.id);
    await syncAiAnalysisLoop().catch(()=>{});
    res.json({success:true,message:"AI-Analyse-Konfiguration aktualisiert",config});
  }catch(err){res.status(err?.status||500).json({error:err.message});}
});

/**
 * POST /api/admin/filtering-rules/reset-learned
 * Setzt gelernte Gewichte zurück
 */
router.post("/reset-learned", User_requireAdmin, async (req, res) => {
  try {
    const { confirmReset } = req.body;

    if (!confirmReset) {
      return res.status(400).json({
        error: "Reset muss bestätigt werden",
        details: "Sende { confirmReset: true }"
      });
    }

    // Initialer Zustand
    const initialState = {
      version: "1.0.0",
      last_updated: Date.now(),
      learned_weights: {
        protocol_factors: {
          "Offene Fragen": {
            initial_weight: 1.2,
            current_weight: 1.2,
            adjustment_history: [],
            feedback_count: 0,
            helpful_count: 0,
            success_rate: 0
          },
          "Ressourcen-Anfrage": {
            initial_weight: 0.8,
            current_weight: 0.8,
            adjustment_history: [],
            feedback_count: 0,
            helpful_count: 0,
            success_rate: 0
          },
          "Statusmeldung": {
            initial_weight: 0.5,
            current_weight: 0.5,
            adjustment_history: [],
            feedback_count: 0,
            helpful_count: 0,
            success_rate: 0
          }
        }
      },
      context_effectiveness: {
        contexts_analyzed: 0,
        feedback_received: 0,
        avg_helpfulness: 0
      },
      disaster_type_preferences: {}
    };

    await learnedStore.update(()=>initialState,req.user?.id);

    res.json({
      success: true,
      message: "Gelernte Gewichte wurden zurückgesetzt"
    });
  } catch (err) {
    console.error("Fehler beim Reset:", err);
    res.status(err?.status||500).json({
      error: "Fehler beim Reset",
      details: String(err)
    });
  }
});

// Scenario GET/PUT are owned by operationalLifecycleRoutes.mjs.
export default router;
