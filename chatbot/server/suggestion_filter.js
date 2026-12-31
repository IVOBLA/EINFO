import {createOperationalWorkerLink} from "../../server/utils/operationalFetcherLink.mjs";
import { readCoreInputs } from "./einfo_io.js";
// chatbot/server/suggestion_filter.js
//
// Filtert KI-Vorschläge um Duplikate zu vermeiden:
// - Vorschläge, die gegenüber einer offenen Aufgabe nichts Neues enthalten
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

const STOPWORDS = new Set(("aber alle allen als auch auf aus bei beim bis das dass dem den der des die dies diese dieser durch "
  + "ein eine einem einen einer eines erneut für gegen hat haben ihr ihre ist kann mit muss nach nicht noch nur oder per sein seine "
  + "sich sie sind sofort soll sowie über und unter vom von vor weiter weitere werden wird wurde wurden zum zur zwischen "
  + "aktuell aktuelle aktuellen aktueller lfd nr uhr").split(" "));
// „S3 plant …“ nennt die Stelle, keine Zahl. Ohne diese Ausnahme gleicht „S3“ jeder Aufgabe mit einer 3.
const ROLE_LABEL = /(?<![\p{L}\p{N}])(?:S[1-6]|LtStb(?:Stv)?)(?![\p{L}\p{N}])/giu;
const stem = (word) => {
  const short = word.replace(/(?:ungen|ung|en|er|es|em|e|n|s)$/, "");
  return short.length >= 4 ? short : word;
};

/**
 * Zerlegt einen Text für den Vergleich mit Aufgaben:
 * words = bedeutungstragende Wörter, names = davon großgeschriebene (Orte, Namen, Dinge), marks = Zahlen und Einzelbuchstaben („Zone A“).
 */
function comparableText(text) {
  const words = new Set(), names = new Set(), marks = new Set();
  for (const token of String(text ?? "").replace(ROLE_LABEL, " ").match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (/\d/.test(token) || /^\p{Lu}$/u.test(token)) { marks.add(token.toLowerCase()); continue; }
    const word = token.toLowerCase();
    if (word.length < 3 || STOPWORDS.has(word)) continue;
    words.add(stem(word));
    if (/^\p{Lu}/u.test(token)) names.add(stem(word));
  }
  return { words, names, marks };
}

const containsAll = (part, whole) => [...part].every((entry) => whole.has(entry));
// „Brückentragfähigkeit“ und „Tragfähigkeit der Brücke“ meinen dasselbe. Nur für den Hinweis, nie zum Ausblenden.
const hasRelated = (word, words) => words.has(word)
  || [...words].some((other) => Math.min(word.length, other.length) >= 6 && (word.includes(other) || other.includes(word)));
const share = (part, whole) => part.size ? [...part].filter((word) => hasRelated(word, whole)).length / part.size : 0;

/**
 * Vergleicht einen Vorschlag mit einer Aufgabe derselben Rolle.
 * duplicate: Der Vorschlag enthält gegenüber der Aufgabe nichts Neues (kein anderer Ort, keine andere Zahl).
 * similar:   Die Titel überschneiden sich deutlich. Ob es dieselbe Aufgabe ist, entscheidet der Mensch.
 */
export function compareWithTask(suggestion, task) {
  const title = comparableText(suggestion.title), text = comparableText(`${suggestion.title ?? ""} ${suggestion.description ?? ""}`);
  const taskTitle = comparableText(task.title), taskText = comparableText(`${task.title ?? ""} ${task.desc ?? task.description ?? ""}`);
  const duplicate = title.words.size > 0 && taskTitle.words.size > 0
    && containsAll(title.words, taskText.words) && containsAll(text.names, taskText.words) && containsAll(text.marks, taskText.marks)
    && containsAll(taskTitle.words, text.words) && containsAll(taskTitle.marks, text.marks);
  const own = share(title.words, taskText.words), other = share(taskTitle.words, text.words);
  const shared = [...text.words].filter((word) => hasRelated(word, taskText.words)).length;
  const similar = duplicate || (shared >= 2 && (other === 1 || Math.min(own, other) >= 0.5));
  return { duplicate, similar, score: own + other };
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

const isDone = (task) => (task.status || "").toLowerCase() === "erledigt";

/**
 * Lädt die offenen Aufgaben einer Rolle, auf Wunsch auch die erledigten.
 * Immer nur die eigenen: Ein Hinweis auf Aufgaben anderer Stellen würde deren Leserecht umgehen.
 */
async function loadTasksForRole(role, { includeDone = false } = {}) {
  const normalizedRole = role.toUpperCase().replace(/[^A-Z0-9_-]/g, "");

  const snapshot = await readCoreInputs();
  return (snapshot.taskBoards[normalizedRole]?.items ?? []).filter((item) => (includeDone && isDone(item))
    || ["neu", "in bearbeitung", "new", "in progress"].includes((item.status || "").toLowerCase()));
}

/**
 * Filtert Vorschläge für eine Rolle
 * Entfernt:
 * - Vorschläge, die gegenüber einer offenen Aufgabe nichts Neues enthalten
 * - Vorschläge die als "nicht hilfreich" bewertet wurden
 * - NEU: Vorschläge die bereits in Tasks konvertiert wurden (akzeptiert)
 * Kennzeichnet mit similarTask {title, status}:
 * - Vorschläge, die einer offenen oder erledigten Aufgabe ähneln. Sie bleiben sichtbar, weil neuer Bedarf dahinterstehen kann.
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
  const existingTasks = await loadTasksForRole(role, { includeDone: true });

  const filteredSuggestions = [];
  let filteredByTask = 0;
  let filteredByDismissed = 0;
  let filteredByAccepted = 0;
  let marked = 0;

  for (const suggestion of suggestions) {
    const matches = existingTasks.map((task) => ({ task, ...compareWithTask(suggestion, task) })).filter((match) => match.similar);
    if (matches.some((match) => match.duplicate && !isDone(match.task))) {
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

    // similarTask immer selbst setzen: Eine gleichnamige Angabe aus der Modellantwort zählt nicht.
    const { similarTask: _fromModel, ...clean } = suggestion;
    const best = matches.sort((a, b) => b.score - a.score)[0]?.task;
    if (best) marked++;
    filteredSuggestions.push(best ? { ...clean, similarTask: { title: best.title, status: best.status } } : clean);
  }

  if (filteredByTask > 0 || filteredByDismissed > 0 || filteredByAccepted > 0 || marked > 0) {
    logInfo("Vorschläge gefiltert", {
      role,
      original: suggestions.length,
      filtered: filteredSuggestions.length,
      byExistingTask: filteredByTask,
      byDismissed: filteredByDismissed,
      byAccepted: filteredByAccepted,
      markedSimilar: marked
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
