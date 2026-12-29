// chatbot/server/prompts.js
// Zentrale Prompt-Definition für Chat, Lage-Chat, Lageanalyse und Zusammenfassung. Die Simulation braucht keine Vorlage:
// ihr Prompt entsteht aus dem Drehbuch (server/utils/scenarioRecognition.mjs).

import {chatbotDatabaseRegistry} from "./database_registry.js";



export async function loadPromptTemplates() {
  const row=(await chatbotDatabaseRegistry.configPool.query("SELECT settings FROM public.chatbot_prompt_templates")).rows[0];
  if(!row?.settings||typeof row.settings!=="object")throw new Error("Prompt-Konfiguration nicht verfügbar");
  return row.settings;
}
export function resolvePromptTemplate(templates,name) {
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
  return resolvePromptTemplate(snapshot?.templates??await loadPromptTemplates(),fileName);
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
  "LTSTB": `Leiter der Stabsarbeit (SKKM S. 39), zugleich Stellvertreter des Einsatzleiters.
    KERNAUFGABEN: Stab führen und Sachgebiete koordinieren, Stabsarbeit organisieren, Stabsbesprechungen einberufen und leiten,
    Prioritäten und Ziele mit dem Einsatzleiter abstimmen, Schnittstelle zum Einsatzleiter und zu Behörden, Einsatzorganisationen und Einrichtungen.
    ENTSCHEIDUNGEN: Entscheidungen über den Einsatz trifft der Einsatzleiter. Der LtStb legt ihm Entscheidungsvorschläge des Stabes vor`,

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
