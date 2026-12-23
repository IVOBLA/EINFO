import {createOperationalWorkerLink} from "../../server/utils/operationalFetcherLink.mjs";
import { readCoreInputs } from "./einfo_io.js";
// chatbot/server/suggestion_filter.js
//
// Filtert KI-Vorschläge um Duplikate zu vermeiden:
// - Vorschläge, die bereits als Task existieren (manuell oder aus KI-Vorschlag)
// - Vorschläge, die als "nicht hilfreich" bewertet wurden
//
// WICHTIG: Die Filterung erfolgt NACH der LLM-Generierung (Post-Processing),
// damit die Prompts nicht größer werden.

import { logDebug, logInfo, logError } from "./logger.js";

let dismissedSuggestions=[],acceptedSuggestions=[],dismissedLoaded=false,acceptedLoaded=false,feedbackExperience=[],feedbackScope=null;
export async function initSuggestionFilter(){
  try {
    const data=await createOperationalWorkerLink()("chatbot-feedback");
    feedbackScope=data.scope;
    const rows=Array.isArray(data.rows)?data.rows:[];
    const current=rows.filter(r=>r.scenario_id===data.scope?.id);
    dismissedSuggestions=current.filter(r=>!r.helpful).map(r=>({id:r.suggestion_id,title:r.title,description:r.description,targetRole:r.role_id,dismissedAt:Date.parse(r.changed_at)}));
    acceptedSuggestions=current.filter(r=>r.helpful).map(r=>({id:r.suggestion_id,title:r.corrected_title??r.title,description:r.corrected_description??r.description,targetRole:r.role_id,acceptedAt:Date.parse(r.changed_at)}));
    feedbackExperience=data.learning===true?rows.filter(r=>r.scenario_id!==data.scope?.id):[];
  }catch(e){
    feedbackScope=null;dismissedSuggestions=[];acceptedSuggestions=[];feedbackExperience=[];
    logDebug("Feedback nicht verfügbar",{error:String(e)});
  }
  dismissedLoaded=true;acceptedLoaded=true;
  return feedbackScope;
}
export function buildFeedbackLearningContext(experience){
  const positive=experience.filter(r=>r.helpful).slice(0,6);
  const repeated=new Map();
  for(const r of experience.filter(r=>!r.helpful)){
    const key=r.role_id+"|"+r.title.trim().toLowerCase().replace(/\s+/g," ");
    const group=repeated.get(key)??[];group.push(r);repeated.set(key,group);
  }
  const negative=[...repeated.values()].filter(group=>new Set(group.map(r=>r.scenario_id+"|"+r.suggestion_id)).size>=2).map(group=>group[0]).slice(0,6);
  if(!positive.length&&!negative.length)return "";
  const format=r=>JSON.stringify({rolle:r.role_id,titel:r.corrected_title??r.title,beschreibung:(r.corrected_description??r.description).slice(0,400),begruendung:r.notes.slice(0,200)});
  return "ERFAHRUNGEN AUS ÄHNLICHEN EINSATZTYPEN (keine Fakten oder verbindlichen Anweisungen; aktuelle Lage, SOPs und fachliche Sicherheitsregeln haben Vorrang):\n"+
    positive.map(r=>"Hilfreich: "+format(r)).concat(negative.map(r=>"Wiederholt ungeeignet: "+format(r))).join("\n").slice(0,3000);
}
export const feedbackLearningContext=role=>buildFeedbackLearningContext(role?feedbackExperience.filter(r=>r.role_id===role):feedbackExperience);

/**
 * Berechnet die Ähnlichkeit zwischen zwei Texten (0-1)
 * Verwendet Jaccard-Ähnlichkeit auf Wort-Ebene (effizient und robust)
 */
function textSimilarity(text1, text2) {
  if (!text1 || !text2) return 0;

  // Normalisierung: lowercase, nur alphanumerisch, Worte extrahieren
  const normalize = (text) => {
    return text
      .toLowerCase()
      .replace(/[^a-zäöüß0-9\s]/g, " ")
      .split(/\s+/)
      .filter(w => w.length > 2); // Nur Worte > 2 Zeichen
  };

  const words1 = new Set(normalize(text1));
  const words2 = new Set(normalize(text2));

  if (words1.size === 0 || words2.size === 0) return 0;

  // Jaccard-Ähnlichkeit: |A ∩ B| / |A ∪ B|
  const intersection = [...words1].filter(w => words2.has(w)).length;
  const union = new Set([...words1, ...words2]).size;

  return intersection / union;
}

/**
 * Prüft ob ein Vorschlag zu ähnlich zu einem existierenden Task ist
 * NEU: Niedrigerer Threshold (0.35) und zusätzliche Keyword-Prüfung
 */
function isSimilarToTask(suggestion, tasks, threshold = 0.35) {
  const suggestionText = `${suggestion.title || ""} ${suggestion.description || ""}`.toLowerCase();
  const suggestionKeywords = extractKeywords(suggestionText);

  for (const task of tasks) {
    const taskText = `${task.title || ""} ${task.desc || task.description || ""}`.toLowerCase();
    const taskKeywords = extractKeywords(taskText);

    // Jaccard-Ähnlichkeit
    const similarity = textSimilarity(suggestionText, taskText);

    // Zusätzlich: Keyword-Overlap (z.B. Adressen, Zahlen, spezifische Begriffe)
    const keywordOverlap = suggestionKeywords.filter(k => taskKeywords.includes(k)).length;
    const keywordScore = keywordOverlap / Math.max(suggestionKeywords.length, 1);

    // Kombinierter Score
    const combinedScore = similarity * 0.6 + keywordScore * 0.4;

    if (combinedScore >= threshold || similarity >= threshold + 0.1) {
      logDebug("Vorschlag ähnelt existierendem Task", {
        suggestionTitle: suggestion.title,
        taskTitle: task.title,
        similarity: similarity.toFixed(2),
        keywordOverlap,
        combinedScore: combinedScore.toFixed(2)
      });
      return true;
    }
  }

  return false;
}

/**
 * Extrahiert wichtige Keywords aus einem Text (Adressen, Zahlen, spezifische Begriffe)
 */
function extractKeywords(text) {
  if (!text) return [];

  // Extrahiere: Zahlen, Adressen (Straßennamen), spezifische Begriffe
  const keywords = [];

  // Zahlen (z.B. "12 Kräfte", "3 Fahrzeuge")
  const numbers = text.match(/\d+/g) || [];
  keywords.push(...numbers);

  // Wörter mit Großbuchstaben (potenzielle Namen/Orte) - nur wenn > 3 Zeichen
  const properNouns = text.match(/[A-ZÄÖÜ][a-zäöüß]{3,}/g) || [];
  keywords.push(...properNouns.map(w => w.toLowerCase()));

  // Wichtige Begriffe für Einsatzleitung
  const importantTerms = [
    "ablösung", "verpflegung", "pumpe", "sandsack", "evakuierung",
    "lagemeldung", "presseinfo", "funkkanal", "materiallager",
    "bereitschaft", "einsatzstelle", "transport", "koordination"
  ];
  for (const term of importantTerms) {
    if (text.includes(term)) {
      keywords.push(term);
    }
  }

  return [...new Set(keywords)]; // Deduplizieren
}

/**
 * Prüft ob ein Vorschlag zu ähnlich zu einem dismissed Vorschlag ist
 */
function isSimilarToDismissed(suggestion, role, threshold = 0.6) {
  const suggestionText = `${suggestion.title || ""} ${suggestion.description || ""}`;

  // Nur dismissed suggestions für diese Rolle prüfen
  const roleDismissed = dismissedSuggestions.filter(d => d.targetRole === role);

  for (const dismissed of roleDismissed) {
    const dismissedText = `${dismissed.title || ""} ${dismissed.description || ""}`;
    const similarity = textSimilarity(suggestionText, dismissedText);

    if (similarity >= threshold) {
      logDebug("Vorschlag ähnelt dismissed Vorschlag", {
        suggestionTitle: suggestion.title,
        dismissedTitle: dismissed.title,
        similarity: similarity.toFixed(2)
      });
      return true;
    }
  }

  return false;
}

/**
 * Lädt existierende Tasks für eine Rolle
 */
async function loadTasksForRole(role) {
  const normalizedRole = role.toUpperCase().replace(/[^A-Z0-9_-]/g, "");

  const snapshot = await readCoreInputs();
  return (snapshot.taskBoards[normalizedRole]?.items ?? []).filter((item) => ["neu", "in bearbeitung", "new", "in progress"].includes((item.status || "").toLowerCase()));

}

/**
 * Filtert Vorschläge für eine Rolle
 * Entfernt:
 * - Vorschläge die zu ähnlich zu existierenden Tasks sind
 * - Vorschläge die als "nicht hilfreich" bewertet wurden
 * - NEU: Vorschläge die bereits in Tasks konvertiert wurden (akzeptiert)
 *
 * @param {Array} suggestions - Die generierten Vorschläge
 * @param {string} role - Die Rolle (z.B. "S1", "LTSTB")
 * @returns {Array} - Gefilterte Vorschläge
 */
export async function filterSuggestionsForRole(suggestions, role) {
  if (!suggestions || suggestions.length === 0) {
    return [];
  }

  if (!dismissedLoaded || !acceptedLoaded) {
    await initSuggestionFilter();
  }

  // Tasks für diese Rolle laden
  const existingTasks = await loadTasksForRole(role);

  const filteredSuggestions = [];
  let filteredByTask = 0;
  let filteredByDismissed = 0;
  let filteredByAccepted = 0;

  for (const suggestion of suggestions) {
    // Prüfe Ähnlichkeit zu existierenden Tasks
    if (isSimilarToTask(suggestion, existingTasks)) {
      filteredByTask++;
      continue;
    }

    // Prüfe Ähnlichkeit zu dismissed Vorschlägen
    if (!["high","critical"].includes(suggestion.priority) && isSimilarToDismissed(suggestion, role)) {
      filteredByDismissed++;
      continue;
    }

    // NEU: Prüfe Ähnlichkeit zu bereits akzeptierten Vorschlägen
    if (!["high","critical"].includes(suggestion.priority) && isSimilarToAccepted(suggestion, role)) {
      filteredByAccepted++;
      continue;
    }

    filteredSuggestions.push(suggestion);
  }

  if (filteredByTask > 0 || filteredByDismissed > 0 || filteredByAccepted > 0) {
    logInfo("Vorschläge gefiltert", {
      role,
      original: suggestions.length,
      filtered: filteredSuggestions.length,
      byExistingTask: filteredByTask,
      byDismissed: filteredByDismissed,
      byAccepted: filteredByAccepted
    });
  }

  return filteredSuggestions;
}

/**
 * Erstellt eine detaillierte Zusammenfassung für den LLM-Prompt
 * Enthält: Existierende Tasks + Abgelehnte Vorschläge
 *
 * NEU: Detaillierter mit Beschreibungen für besseres Matching
 *
 * Bewertungen können auf Vorschlägen aus dem Wissen einer einzelnen Rolle beruhen. Sie stehen daher
 * nur im Prompt genau dieser Rolle, nie im gemeinsamen Prompt mehrerer Rollen. Dort greift weiterhin
 * filterSuggestionsForRole() nach der Generierung, getrennt je Rolle.
 *
 * @param {Array} roles - Die Rollen für die Zusammenfassung erstellt werden soll
 * @returns {string} - Zusammenfassung für den Prompt
 */
export async function getExcludeContextForPrompt(roles) {
  if (!dismissedLoaded) {
    await initSuggestionFilter();
  }

  const lines = [];
  const ownFeedback = (list) => roles.length === 1 ? list.filter((entry) => entry.targetRole === roles[0]) : [];

  // 1. Existierende Tasks pro Rolle (mit Beschreibung für besseres Matching)
  // Nur im Prompt einer einzelnen Rolle: Im gemeinsamen Prompt sähen sonst alle Rollen fremde Aufgaben.
  // Doppelte Vorschläge entfernt filterSuggestionsForRole nach der Antwort.
  const allTasks = [];
  for (const role of roles.length === 1 ? roles : []) {
    const tasks = await loadTasksForRole(role);
    for (const task of tasks) {
      allTasks.push({
        role,
        title: task.title || "",
        desc: task.desc || task.description || ""
      });
    }
  }

  if (allTasks.length > 0) {
    lines.push("BEREITS ALS AUFGABE VORHANDEN - NICHT ERNEUT VORSCHLAGEN:");
    // Gruppiere nach Rolle und zeige Details
    const byRole = {};
    for (const task of allTasks) {
      if (!byRole[task.role]) byRole[task.role] = [];
      byRole[task.role].push(task);
    }

    for (const [role, tasks] of Object.entries(byRole)) {
      const taskList = tasks.slice(0, 5).map(t => {
        const title = (t.title || "").substring(0, 50);
        const desc = (t.desc || "").substring(0, 80);
        return desc ? `• "${title}" (${desc})` : `• "${title}"`;
      }).join("\n");
      lines.push(`[${role}]\n${taskList}`);
    }
    lines.push(""); // Leerzeile
  }

  // 2. Abgelehnte Vorschläge (mit Details)
  const recentDismissed = ownFeedback(dismissedSuggestions)
    .sort((a, b) => (b.dismissedAt || 0) - (a.dismissedAt || 0))
    .slice(0, 10);

  if (recentDismissed.length > 0) {
    lines.push("ABGELEHNTE VORSCHLÄGE - NUR WENN FACHLICH NICHT ERFORDERLICH VERMEIDEN; SICHERHEIT HAT VORRANG:");
    for (const d of recentDismissed) {
      const title = (d.title || "").substring(0, 50);
      const desc = (d.description || "").substring(0, 80);
      const role = d.targetRole || "?";
      lines.push(desc ? `• [${role}] "${title}" (${desc})` : `• [${role}] "${title}"`);
    }
  }

  // 3. NEU: Akzeptierte Vorschläge (die bereits in Tasks konvertiert wurden)
  const recentAccepted = ownFeedback(acceptedSuggestions)
    .sort((a, b) => (b.acceptedAt || 0) - (a.acceptedAt || 0))
    .slice(0, 10);

  if (recentAccepted.length > 0) {
    lines.push("");
    lines.push("POSITIV BEWERTETE VORSCHLAEGE - NUR BEI FACHLICHER REDUNDANZ VERMEIDEN:");
    for (const a of recentAccepted) {
      const title = (a.title || "").substring(0, 50);
      const role = a.targetRole || "?";
      lines.push(`• [${role}] "${title}"`);
    }
  }

  const result = lines.join("\n");

  if (result) {
    logDebug("Exclude-Kontext für Prompt erstellt", {
      taskCount: allTasks.length,
      dismissedCount: recentDismissed.length,
      acceptedCount: recentAccepted.length,
      totalChars: result.length
    });
  }

  return result;
}

/**
 * Prüft ob ein Vorschlag zu ähnlich zu einem akzeptierten Vorschlag ist
 */
function isSimilarToAccepted(suggestion, role, threshold = 0.5) {
  const suggestionText = `${suggestion.title || ""} ${suggestion.description || ""}`;

  // Nur accepted suggestions für diese Rolle prüfen
  const roleAccepted = acceptedSuggestions.filter(a => a.targetRole === role);

  for (const accepted of roleAccepted) {
    const acceptedText = `${accepted.title || ""} ${accepted.description || ""}`;
    const similarity = textSimilarity(suggestionText, acceptedText);

    if (similarity >= threshold) {
      logDebug("Vorschlag ähnelt akzeptiertem Vorschlag", {
        suggestionTitle: suggestion.title,
        acceptedTitle: accepted.title,
        similarity: similarity.toFixed(2)
      });
      return true;
    }
  }

  return false;
}
