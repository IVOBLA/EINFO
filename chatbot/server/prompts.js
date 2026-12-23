// chatbot/server/prompts.js
// Zentrale Prompt-Definition für den EINFO-Chatbot (Simulationsmodus / Operations)
//
// Ziel:
// - möglichst robuste, kompakte Prompts
// - klare JSON-Constraints
// - erste Initialisierung (firstStep) explizit geregelt

import {chatbotDatabaseRegistry} from "./database_registry.js";
import {
  buildScenarioControlSummary,
  buildPhaseRequirementsSummary,
  buildCompactScenarioControl,
  getScenarioMinutesPerStep
} from "./scenario_controls.js";



import {isExperimentalExecution} from "./experimental_szenariopack/config/config_loader.js";
export async function loadPromptTemplates() {
  const row=(await chatbotDatabaseRegistry.configPool.query("SELECT settings FROM public.chatbot_prompt_templates")).rows[0];
  if(!row?.settings||typeof row.settings!=="object")throw new Error("Prompt-Konfiguration nicht verfügbar");
  return row.settings;
}
export function resolvePromptTemplate(templates,fileName,experimental=isExperimentalExecution()) {
  const alternative=fileName.replace(/\.txt$/,"_experimental.txt");
  const name=experimental&&Object.hasOwn(templates,alternative)?alternative:fileName;
  if(!Object.hasOwn(templates,name)||typeof templates[name]!=="string")throw new Error("Promptvorlage fehlt: "+name);
  // Correct known legacy role descriptions in existing Config-DB templates, without replacing custom templates.
  const roleCorrections = [
  [
    "S1: Personal und Innerer Dienst",
    "S1: Personal (SKKM S. 41)"
  ],
  [
    "S1: Personal/Verwaltung",
    "S1: Personal – Kräfteübersicht, Anforderung/Bereitstellung, Reserve, Ablösen, Unterbringungsplanung, Stabsdienstplan (SKKM S. 41)"
  ],
  [
    "S3: \"Reserveeinheit für Abschnitt Y vorpositionieren - Lage könnte eskalieren\"",
    "S1: \"Reserve bilden und bereitstellen; Einsatz der Reserve durch EL (SKKM S. 12–13, 41)\""
  ],
  [
    "- Spezifische Verpflegungsmengen und Ausgabeorte",
    "- Unterbringung der Kräfte planen; Bereitstellung von Unterkünften und Verpflegung durch S4 (SKKM S. 41, 44)"
  ],
  ["S3: Einsatz und Einsatzplanung","S3: Einsatzplanung und Auftragsausarbeitung auf Grundlage des EL-Entschlusses, Einsatztagebuch (SKKM S. 43)"],
  ["S3: Einsatz/Taktik","S3: Einsatzplanung und Auftragsausarbeitung, Einsatztagebuch und Stellvertretung LtStb (SKKM S. 39, 43)"],
  ["- Exakte Einsatzbefehle mit Adressen und Aufträgen","- Konkrete Aufträge mit Adressen auf Grundlage des EL-Entschlusses ausarbeiten; wesentliche Ereignisse im Einsatztagebuch dokumentieren (SKKM S. 43)"],
  ["S3: Einsatzmittel-Koordination","S3: Kräfteeinteilung (ÖBFV E-31 S. 11) und Einsatzplanung auf Grundlage des EL-Entschlusses (SKKM S. 43)"]
];
  return roleCorrections.reduce((prompt,[from,to])=>prompt.replaceAll(from,to),templates[name].trim());
}
export async function loadPromptTemplate(fileName,snapshot){
  return resolvePromptTemplate(snapshot?.templates??await loadPromptTemplates(),fileName,snapshot?.experimental);
}

export function fillTemplate(template, replacements) {
  return Object.entries(replacements).reduce((acc, [key, value]) => {
    return acc.replaceAll(`{{${key}}}`, value);
  }, template);
}

export const ACTION_EVIDENCE_RULE = "Für sämtliche Handlungsvorschläge gilt: ausschließlich konkreter, aktueller, einsatzbezogener und rollenspezifischer Handlungsbedarf. Jeder Vorschlag muss den konkreten Auslöser aus aktuellen Einsatzdaten, Meldungen, Aufgaben, relevanten Warnungen, Messwerten, Prognosen oder nachweislich fehlenden sicherheitskritischen Informationen benennen und eine daraus folgende noch nicht erledigte Maßnahme begründen. Allgemeine Standardaufgaben, hypothetische Gefahren ohne aktuellen Bezug, bereits erledigte oder automatisch laufende Tätigkeiten nicht erneut vorschlagen. Keine Mindestanzahl erzwingen; bei fehlendem Handlungsbedarf eine leere Liste ausgeben. Normale stabile Pegel, unauffällige Wetterwerte, nicht betroffene Infrastruktur oder allgemeine SOPs allein sind kein Auslöser. Fehlende Daten sind keine Entwarnung; konkrete Risiken und begründete gezielte Abklärung bleiben zulässig.";

// Rollen-Beschreibungen für kontextbezogene Analysen
// Erweiterte Beschreibungen mit konkreten Aufgabenbereichen für präzise Vorschläge
export const ROLE_DESCRIPTIONS = Object.freeze({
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
});

// Generative situation questions only. Structured Geo-DB queries remain
// deterministic in answerQuestion and must not be sent to a model.
// operationalData: Block aus server/utils/operationalContext.mjs. disasterSummary bleibt als Platzhalter für angepasste
// Vorlagen gültig und bekommt denselben Text. Ein Durchgang: Platzhalter in Meldungstexten werden nicht ersetzt.
export const NO_OPERATIONAL_DATA = "Im Modus „Allgemein“ antwortest du ohne Einsatzdaten.";
export async function buildSituationQuestionPrompt({role,disasterSummary="",operationalData=disasterSummary,ragContext,totalMaxChars=Infinity},snapshot){
  const normalizedRole=role.toUpperCase();
  const bounded=ragContext.length>totalMaxChars?ragContext.slice(0,totalMaxChars)+"\n... (gekürzt)":ragContext;
  const values={role:normalizedRole,roleDescription:ROLE_DESCRIPTIONS[normalizedRole]||"Stabsmitglied",
    operationalData,disasterSummary:operationalData,ragContext:bounded};
  return (await loadPromptTemplate("situation_question_system.txt",snapshot)).replace(/\{\{(\w+)\}\}/g,(match,key)=>values[key]??match)+"\n\nBei Fragen nach Maßnahmen gilt: "+ACTION_EVIDENCE_RULE;
}

// Keep the evidence augmentation identical before any memory lookup or
// prompt construction, including the separated role-owned context call.
export function buildAnalysisEvidenceSummary({disasterSummary,weatherBrief,pegelBrief}){
  let summary=disasterSummary||"";
  if(weatherBrief)summary+="\n\n"+weatherBrief;
  if(pegelBrief)summary+="\n\n"+pegelBrief;
  return summary+"\n\n"+ACTION_EVIDENCE_RULE;
}

export async function buildSituationAnalysisPrompts({roles,disasterSummary,excludeContext,ragContext,isolated=false},snapshot){
  const rolesDescription=roles.map(role=>`- ${role}: ${ROLE_DESCRIPTIONS[role]}`).join("\n");
  const priority=isolated?"VERBINDLICHE VORRANGREGEL: ":"VERBINDLICHE VORRANGREGEL (überschreibt Mindestanzahlen und Beispielvorgaben): ";
  const systemPrompt=fillTemplate(await loadPromptTemplate("situation_analysis_system.txt",snapshot),{rolesDescription})
    +"\n\n"+priority+ACTION_EVIDENCE_RULE;
  const userPrompt=fillTemplate(await loadPromptTemplate("situation_analysis_user.txt",snapshot),{
    disasterSummary,excludeContext:isolated?excludeContext:(excludeContext||""),ragContext:ragContext||""
  });
  return {systemPrompt,userPrompt};
}

// Shared prompt construction for normal runtime and the optional benchmark.
export async function buildSummarizationPrompts(data,snapshot){
  const systemPrompt=await loadPromptTemplate("summarization_system.txt",snapshot);
  const userPrompt=fillTemplate(await loadPromptTemplate("summarization_user.txt",snapshot),{
    boardData:data.boardData,protocolData:data.protocolData,tasksData:data.tasksData,
    activeIncidents:String(data.activeIncidents),criticalIncidents:String(data.criticalIncidents),
    totalPersonnel:String(data.totalPersonnel),protocolCount:String(data.protocolCount),openTasks:String(data.openTasks)
  });
  return {systemPrompt,userPrompt};
}

/**
 * System-Prompt:
 * - Rollenlogik (activeRoles)
 * - Meldestelle-Pflicht
 * - Operations-Schema
 * - Kompaktheit / JSON-Disziplin
 */
export async function buildSystemPrompt(snapshot) {
  // Erinnerungen werden NUR im User-Prompt gesendet (via {{formattedMemorySnippets}})
  // um Redundanz zu vermeiden
  return loadPromptTemplate("operations_system_prompt.txt",snapshot);
}

/**
 * User-Prompt:
 * - Übergibt Rollen, kompaktes Board/Aufgaben/Protokoll und KnowledgeContext.
 * - Beschreibt ganz knapp die Aufgabe im aktuellen Schritt.
 */
export async function buildUserPrompt({
  llmInput,
  compressedBoard,
  compressedAufgaben,
  compressedProtokoll,
  knowledgeContext,
  memorySnippets,
  openQuestions = null,      // NEU: Offene Rückfragen
  disasterContext = "",      // NEU
  learnedResponses = "",     // NEU
  scenario = null,
  allowPlaceholders = true,
  snapshot
}) {
  const templates=snapshot?.templates??await loadPromptTemplates();
  const taskSectionFirstStep=resolvePromptTemplate(templates,"task_section_first_step.txt",snapshot?.experimental);
  const taskSectionOperations=resolvePromptTemplate(templates,"task_section_operations.txt",snapshot?.experimental);
  const initialBoardSectionTemplate=resolvePromptTemplate(templates,"initial_board_section.txt",snapshot?.experimental);
  const openQuestionsGuideTemplate=resolvePromptTemplate(templates,"open_questions_guide.txt",snapshot?.experimental);
  const operationsUserPromptTemplate=resolvePromptTemplate(templates,"operations_user_prompt.txt",snapshot?.experimental);
  const safeMemorySnippets = Array.isArray(memorySnippets)
    ? memorySnippets
    : [];
  // Dedupliziere Memory-Snippets
  const uniqueSnippets = [...new Set(safeMemorySnippets)];
  const formattedMemorySnippets =
    uniqueSnippets.length > 0
      ? uniqueSnippets.map((m) => `- ${m}`).join("\n")
      : "";
  const rolesPart = JSON.stringify(
    { active: llmInput.roles?.active || [] },
    null,
    2
  );

  // Phase Requirements für den aktuellen Schritt
  const phaseRequirements = buildPhaseRequirementsSummary({
    scenario,
    elapsedMinutes: llmInput.elapsedMinutes || 0
  });

  // Task-Section basierend auf Szenario-Zustand wählen und füllen
  let taskSection;
  if (llmInput.firstStep) {
    // Für ersten Schritt: initiale Einsatzstellen extrahieren
    let initialBoardSection = "";
    if (scenario) {
      const allItems = [];
      const board = scenario.initial_state?.board;
      if (board?.columns) {
        for (const column of Object.values(board.columns)) {
          if (Array.isArray(column.items)) {
            allItems.push(...column.items);
          }
        }
      } else if (Array.isArray(board)) {
        for (const column of board) {
          if (Array.isArray(column?.items)) {
            allItems.push(...column.items);
          }
        }
      }
      if (allItems.length > 0) {
        const initialBoardItems = allItems.map(item =>
          `  - ${item.humanId || item.id}: ${item.content} (${item.ort || "Ort unbekannt"})
    Typ: ${item.typ || "Unbekannt"}
    Beschreibung: ${item.description || ""}`
        ).join("\n");

        initialBoardSection = fillTemplate(initialBoardSectionTemplate, {
          initialBoardItems
        });
      }
    }
    taskSection = fillTemplate(taskSectionFirstStep, { initialBoardSection });
  } else {
    // Für normale Operations: phaseRequirements einfügen
    taskSection = fillTemplate(taskSectionOperations, { phaseRequirements });
  }

  // Formatiere offene Rückfragen (kompakt)
  let openQuestionsSection = "";
  if (openQuestions && openQuestions.length > 0) {
    openQuestionsSection = "\n\n" + openQuestionsGuideTemplate + "\n\n";
    for (let i = 0; i < openQuestions.length; i++) {
      const q = openQuestions[i];
      const recipients = Array.isArray(q.ergehtAn) ? q.ergehtAn.join(", ") : q.ergehtAn || "";
      openQuestionsSection += `[FRAGE ${i + 1}] Nr.${q.nr || "?"} ${q.datum || ""} ${q.zeit || ""}\n`;
      openQuestionsSection += `bezugNr (Pflicht für Rueckmeldung): ${q.nr || "?"}\n`;
      openQuestionsSection += `Von: ${q.anvon} | An: ${recipients}`;
      if (q.externalRecipients?.length > 0) {
        openQuestionsSection += ` | EXTERN: ${q.externalRecipients.join(", ")}`;
      }
      openQuestionsSection += `\nTyp: ${q.infoTyp} | "${q.information}"\n`;
      openQuestionsSection += `Antwort VON: ${recipients} AN: ${q.anvon} (infoTyp: Rueckmeldung)\n\n`;
    }
  }

  // OPTIMIERUNG: Kompakte Szenario-Steuerung mit nur aktuellen Informationen
  // statt vollständigem Szenario-Verlauf (spart signifikant Tokens)
  const minutesPerStep = getScenarioMinutesPerStep(scenario, 5);
  const compactControl = buildCompactScenarioControl({
    scenario,
    elapsedMinutes: llmInput.elapsedMinutes || 0,
    minutesPerStep
  });
  const scenarioControlText =
    (snapshot?.experimental??isExperimentalExecution()) && typeof llmInput.scenarioControl === "string" && llmInput.scenarioControl.trim().length > 0
      ? llmInput.scenarioControl
      : compactControl;
  const llmProtokollMin = llmInput.llmProtokollMin ?? "";
  const llmProtokollMax = llmInput.llmProtokollMax ?? "";

  const includeBoard = typeof compressedBoard === "string" && compressedBoard.trim().length > 0;
  const template = includeBoard
    ? operationsUserPromptTemplate
    : operationsUserPromptTemplate.replace(/\nEINSATZSTELLEN:\n\{\{compressedBoard\}\}\n\n/, "\n");

  return fillTemplate(template, {
    rolesPart,
    compressedBoard: includeBoard ? compressedBoard : "",
    compressedAufgaben,
    compressedProtokoll,
    formattedMemorySnippets,
    knowledgeContext: knowledgeContext || "",
    taskSection,
    openQuestionsSection,
    disasterContext: disasterContext || "",
    learnedResponses: learnedResponses || "",
    scenarioControl: scenarioControlText,
    "scenarioControl.llm_protokoll_min": llmProtokollMin,
    "scenarioControl.llm_protokoll_max": llmProtokollMax
  });
}

// ----------------------------------------------------------
// Spezieller Start-Prompt für den ALLERERSTEN Simulationsschritt
// (wird bei llmInput.firstStep über llm_client.js verwendet)
// ----------------------------------------------------------
export async function buildStartPrompts({ roles, scenario = null, allowScenarioFallback = true, snapshot } = {}) {
  const templates=snapshot?.templates??await loadPromptTemplates();
  const defaultStartSystemPrompt=resolvePromptTemplate(templates,"start_system_prompt.txt",snapshot?.experimental);
  const scenarioContextTemplate=resolvePromptTemplate(templates,"scenario_context.txt",snapshot?.experimental);
  const initialBoardSectionTemplate=resolvePromptTemplate(templates,"initial_board_section.txt",snapshot?.experimental);
  const startUserPromptTemplate=resolvePromptTemplate(templates,"start_user_prompt.txt",snapshot?.experimental);
  const rolesJson = JSON.stringify({ active: roles?.active || [] }, null, 2);
  const systemPrompt = defaultStartSystemPrompt.trim();

  // NEU: Wenn ein Szenario vorhanden ist, dieses in den Prompt einbauen
  let scenarioContext = "";
  let initialBoardSection = "";
  let scenarioHints = "";
  let scenarioControl = "";

  if (scenario) {
    const ctx = scenario.scenario_context || {};
    // Szenario-Kontext aus Template generieren
    scenarioContext = fillTemplate(scenarioContextTemplate, {
      title: scenario.title || "Unbekannt",
      eventType: ctx.event_type || "Katastrophe",
      region: ctx.region || "Bezirk Feldkirchen",
      weather: ctx.weather || "",
      initialSituation: ctx.initial_situation || "",
      affectedAreas: (ctx.affected_areas || []).map(a => `  - ${a}`).join("\n") || "  (keine angegeben)",
      specialConditions: (ctx.special_conditions || []).map(c => `  - ${c}`).join("\n") || "  (keine angegeben)"
    });

    // Initiale Einsatzstellen aus dem Szenario extrahieren
    const allItems = [];
    const board = scenario.initial_state?.board;
    if (board?.columns) {
      for (const column of Object.values(board.columns)) {
        if (Array.isArray(column.items)) {
          allItems.push(...column.items);
        }
      }
    } else if (Array.isArray(board)) {
      for (const column of board) {
        if (Array.isArray(column?.items)) {
          allItems.push(...column.items);
        }
      }
    }
    if (allItems.length > 0) {
      const initialBoardItems = allItems.map(item =>
        `  - ${item.humanId || item.id}: ${item.content} (${item.ort || "Ort unbekannt"})
    Typ: ${item.typ || "Unbekannt"}
    Beschreibung: ${item.description || ""}`
      ).join("\n");

      initialBoardSection = fillTemplate(initialBoardSectionTemplate, {
        initialBoardItems
      });
    }

    // Hinweise aus dem Szenario
    if (scenario.hints && scenario.hints.length > 0) {
      scenarioHints = `
HINWEISE für dieses Szenario:
${scenario.hints.map(h => `  → ${h}`).join("\n")}`;
    }

    scenarioControl = buildScenarioControlSummary({
      scenario,
      elapsedMinutes: 0
    });
  }

  // Template mit Szenario-Kontext füllen
  const userPrompt = fillTemplate(startUserPromptTemplate, {
    rolesJson,
    scenarioContext: scenarioContext || (allowScenarioFallback ? "(Kein Szenario vorgegeben - erstelle ein realistisches Katastrophenszenario)" : ""),
    initialBoardSection: initialBoardSection || "",
    scenarioHints: scenarioHints || "",
    scenarioControl: scenarioControl || (allowScenarioFallback ? "(keine Szenario-Steuerung definiert)" : "")
  });

  return { systemPrompt, userPrompt };
}
// --------------------------------------------------------
// Chat-Modus: System- und User-Prompts
// --------------------------------------------------------

/**
 * System-Prompt für den normalen QA-Chat.
 * - Immer Deutsch
 * - Keine personenbezogenen Daten
 * - Fokus auf Richtlinie / E-31 / Feuerwehr-Kontext
 */
export async function buildSystemPromptChat(snapshot) {
  return loadPromptTemplate("chat_system_prompt.txt",snapshot);
}

// ESAS weiß selbst, ob die Suche Fundstellen geliefert hat. Das Modell entscheidet das nicht.
export const NO_KNOWLEDGE_HIT = "Keine Fundstelle in der Wissensbasis.";

/**
 * User-Prompt für den QA-Chat.
 * question: Originalfrage des Benutzers
 * knowledgeContext: zusammengesetzter Text aus RAG (kann leer sein)
 * disasterContext: Katastrophen-Kontext (NEU)
 * learnedResponses: Gelernte Antworten (NEU)
 */
export async function buildUserPromptChat(question, knowledgeContext, disasterContext = "", learnedResponses = "", snapshot) {
  return fillTemplate(await loadPromptTemplate("chat_user_prompt.txt",snapshot), {
    question,
    knowledgeContext: knowledgeContext?.trim() ? knowledgeContext : NO_KNOWLEDGE_HIT,
    disasterContext: disasterContext || "(kein Katastrophen-Kontext verfügbar)",
    learnedResponses: learnedResponses || "(keine gelernten Antworten verfügbar)"
  });
}
