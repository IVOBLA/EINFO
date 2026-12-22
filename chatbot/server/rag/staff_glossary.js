// Deterministische Begriffserweiterung der Stichwortsuche (kein LLM). Fragen verwenden Alltagsbegriffe („Meldung“,
// „Leiter des Stabes“), die Quellen Fachbegriffe („Meldeaufnahmeformular“, „Leiter der Stabsarbeit“). Das Glossar
// (staff_glossary.json) liefert dafür je Eintrag höchstens einen zusätzlichen Abschnitt. Die Vektorsuche bleibt unberührt.
//
// Trefferregel: Der Abschnitt enthält den Fachbegriff und mindestens die Hälfte der übrigen inhaltlichen Wörter der
// Frage (Wortstamm). Ohne solche Wörter gibt es keinen Treffer. So verdrängt das Glossar keine Fundstellen von Fragen,
// die den Begriff nur nebenbei nennen (z. B. „Wie wird eine unbestätigte Meldung behandelt?“).
import fs from "fs";
import { createHash } from "crypto";

// Bei jeder Änderung der Trefferregel erhöhen: Der Wert fließt in den Fingerabdruck der Wissensbasis ein.
const RULES_VERSION = 2;
const MIN_COVERAGE = 0.5;
const MIN_CHAPTER_CHARS = 120; // kürzer: Eintrag im Inhaltsverzeichnis
const raw = fs.readFileSync(new URL("./staff_glossary.json", import.meta.url), "utf8");
export const staffGlossary = Object.freeze(JSON.parse(raw));
export const glossaryDigest = (glossary = staffGlossary) =>
  createHash("sha256").update(JSON.stringify([RULES_VERSION, glossary])).digest("hex");

const fold = (value) => value.toLowerCase().replace(/ä/g, "a").replace(/ö/g, "o").replace(/ü/g, "u").replace(/ß/g, "ss");
/**
 * PDF-Text vergleichbar machen: Umlaute, Silbentrennung am Zeilenende („Vertre- tung“) und Sperrschrift
 * („M e l d e …“). Bindestriche vor „und“/„oder“ („Ein- und Ausgang“) bleiben getrennte Wörter.
 */
export function normalizeForGlossary(value) {
  return fold(String(value ?? ""))
    .replace(/(?:(?<![a-z0-9])[a-z] ){4,}[a-z](?![a-z0-9])/g, (run) => run.replaceAll(" ", ""))
    .replace(/([a-z])\s?-{1,2} (?!und |oder |bzw)([a-z])/g, "$1$2")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
// Grober Wortstamm für den Vergleich gebeugter Formen: „Aufträge“ → „auftrag“, „arbeitet“ → „arbeit“.
export function stem(word) {
  let result = word;
  for (let i = 0; i < 2; i++) {
    const next = result.replace(/(?:ungen|ung|ern|en|er|em|es|et|e|n|s|t)$/, "");
    if (next.length < 4 || next === result) break;
    result = next;
  }
  return result;
}

const prepared = new WeakMap();
function prepare(glossary) {
  if (!prepared.has(glossary)) {
    const words = (list) => (list || []).map(normalizeForGlossary);
    prepared.set(glossary, {
      stopwords: new Set(words(glossary.stopwords)),
      sources: glossary.preferredSources || [],
      entries: glossary.entries.map((entry) => ({ id: entry.id, triggers: words(entry.triggers), terms: words(entry.terms),
        ignore: new Set(words(entry.ignore)),
        // Alltagswort → Fachwort des Kapitels, nur für den Vergleich („Treibstoff“ zählt als „Versorgung“).
        synonyms: new Map((entry.synonyms || []).flatMap(({ term, words: list }) => words(list).map((word) => [stem(word), stem(normalizeForGlossary(term))]))),
        title: normalizeForGlossary(entry.heading?.replace("{N}", "")),
        heading: entry.heading ? new RegExp("\\b" + normalizeForGlossary(entry.heading.replace("{N}", "")) + " (\\d)\\b", "g") : null }))
    });
  }
  return prepared.get(glossary);
}
const has = (text, phrase) => (" " + text + " ").includes(" " + phrase + " ");

/**
 * Ausgelöste Glossareinträge mit den übrigen inhaltlichen Wortstämmen der Frage. Die Kapitelsuche lösen auch die
 * Abkürzungen S1–S6 („S4“, „SG 4“, „Sachgebiet 4“) aus; dann kommt nur das Kapitel mit dieser Nummer in Frage.
 */
export function expandStaffQuery(query, glossary = staffGlossary) {
  const { stopwords, entries } = prepare(glossary);
  const question = normalizeForGlossary(query);
  const named = [...question.matchAll(/\b(?:s|sg |sachgebiet(?:e?s)? )([1-6])\b/g)].map((match) => match[1]);
  return entries.filter((entry) => (entry.heading && named.length) || entry.triggers.some((trigger) => has(question, trigger))).map((entry) => {
    let rest = " " + question + " ";
    for (const phrase of [...entry.triggers, ...entry.terms]) rest = rest.replaceAll(" " + phrase + " ", " ");
    const words = rest.trim().split(" ").filter((word) => word.length > 2 && !stopwords.has(word) && !entry.ignore.has(word));
    let stems = words.map(stem).map((item) => entry.synonyms.get(item) || item);
    // Wörter der Überschrift („Aufgaben“) stehen in jedem Kapitel und unterscheiden nichts.
    if (entry.heading) stems = stems.filter((item) => !entry.title.includes(item));
    return { ...entry, stems: [...new Set(stems)], numbers: entry.heading ? named : [] };
  }).filter((entry) => entry.stems.length > 0 || entry.numbers.length > 0);
}

// Vergleichstext je Abschnitt nur einmal bilden: Der Index hat rund 2000 Abschnitte, die Suche läuft bei jeder Frage.
const normalizedText = new WeakMap();
function normalizedChunk(chunk, text) {
  const known = normalizedText.get(chunk);
  if (known?.text === text) return known.value;
  const value = normalizeForGlossary(text);
  normalizedText.set(chunk, { text, value });
  return value;
}

// Bei Überschriften zählt nur der Text des jeweiligen Kapitels, denn ein Abschnitt kann mehrere Sachgebiete enthalten.
// Das Kapitel endet an der nächsten Gliederungsnummer oder Seitenzeile („4 5 5 aufgaben“, „2006 12 15 seite“).
function passages(text, entry) {
  if (!entry.heading) return entry.terms.some((term) => has(text, term)) ? [text] : [];
  return [...text.matchAll(entry.heading)].filter((match) => !entry.numbers.length || entry.numbers.includes(match[1])).map((match) => text.slice(match.index).split(/ \d+ \d+ \d+ (?=[a-z])/)[0])
    .filter((chapter) => chapter.length >= MIN_CHAPTER_CHARS);
}

/**
 * Zusätzliche Stichworttreffer für eine Frage, höchstens einer je Glossareintrag. Reihenfolge bei gleicher Abdeckung:
 * bevorzugte Quelle, vollständigeres Kapitel bzw. Häufigkeit des Fachbegriffs, Reihenfolge im Index.
 * @param {string} query
 * @param {Array<{text:string,fileName?:string}>} chunks
 * @param {number[]} indices zulässige Abschnitte (nach den vorhandenen Filtern)
 * @param {{glossary?:object, textOf?:(chunk:object)=>string}} options
 * @returns {number[]} Indizes der Abschnitte
 */
export function staffGlossaryMatches(query, chunks, indices, { glossary = staffGlossary, textOf = (chunk) => chunk.text } = {}) {
  const { sources } = prepare(glossary);
  const result = [];
  for (const entry of expandStaffQuery(query, glossary)) {
    let best = null;
    for (const index of indices) {
      const chunk = chunks[index];
      if (!chunk?.text) continue;
      for (const passage of passages(normalizedChunk(chunk, textOf(chunk)), entry)) {
        const coverage = entry.stems.length ? entry.stems.filter((item) => passage.includes(item)).length / entry.stems.length : 1;
        if (coverage < MIN_COVERAGE) continue;
        const rank = [coverage, sources.some((name) => chunk.fileName?.startsWith(name)) ? 1 : 0,
          entry.heading ? passage.length : entry.terms.reduce((sum, term) => sum + passage.split(term).length - 1, 0)];
        const better = best && rank.map((value, i) => value - best.rank[i]).find((difference) => difference !== 0);
        if (!best || better > 0) best = { index, rank };
      }
    }
    if (best && !result.includes(best.index)) result.push(best.index);
  }
  return result;
}
