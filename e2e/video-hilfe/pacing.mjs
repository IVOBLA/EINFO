// Fixed geometry and pacing shared by both isolated recording suites.
import {readFileSync} from "node:fs";
export const VIEWPORT = Object.freeze({width: 1920, height: 1080});
export const DEVICE_SCALE = 1;
export const BEFORE_ACTION_MS = 650;
export const AFTER_ACTION_MS = 900;
export const AFTER_EXPLANATION_MS = 1100;
export const MIN_STEP_MS = 2500;
// Nur noch für die espeak-Arbeitskopie (Ton der Rohaufnahme). Die Haltezeit richtet sich
// nach estimatedSpeechMs, also nach derselben Rate wie die Stimme im fertigen Film.
export const SPEECH_WPM = 105;
// Einheitliches, gut lesbares Tipptempo (ms je Zeichen) für alle sichtbaren Eingaben.
export const TYPE_DELAY_MS = 90;

// Gleiche Aussprachetabelle und Zielrate wie final_candidate.voice() (speech.py).
const PRONUNCIATION = JSON.parse(readFileSync(new URL("./aussprache.json", import.meta.url), "utf8"));
export const TARGET_SPS = Number(PRONUNCIATION.zielSilbenProSekunde);
// \b in JavaScript kennt keine Umlaute (auch nicht mit u-Flag); wie in Python Unicode-Wortgrenze verwenden.
const W = "[\\p{L}\\p{N}_]";
const WORD_BOUNDARY = `(?:(?<!${W})(?=${W})|(?<=${W})(?!${W}))`;
const RULES = PRONUNCIATION.regeln.map(r => [new RegExp(r.muster.replaceAll("\\b", WORD_BOUNDARY), "gu" + (r.ignoreCase ? "i" : "")), r.ersatz.replace(/\\(\d)/g, "$$$1")]);
const {vorlauf: LEAD_S, satz: PAUSE_S, frage: PAUSE_FRAGE_S} = PRONUNCIATION.pausen;

export function spokenText(text) {
  let out = text;
  for (const [re, repl] of RULES) out = out.replace(re, repl);
  return out.replace(/\s{2,}/g, " ").trim();
}
export function syllables(text) {
  let n = 0;
  for (const word of text.match(/[\p{L}\p{N}_]+/gu) || []) {
    if (/^\d+$/.test(word)) { n += Math.max(1, word.length); continue; }
    n += (word.toLowerCase().replaceAll("tion", "tjon").replaceAll("qu", "qw").match(/äu|eu|ei|ai|au|ie|ee|aa|oo|[aeiouyäöü]/g) || []).length || 1;
  }
  return n;
}
export function sentences(text) {
  const protectedText = text.replace(/\b(?:z\.\s*B\.|d\.\s*h\.|u\.\s*a\.|bzw\.|Nr\.|ca\.|usw\.)/giu, m => m.replaceAll(".", "\uE000"))
    .replace(/(?<=\d)\.(?=\d)/g, "\uE000");
  return protectedText.trim().split(/(?<=[.!?])\s+/).map(s => s.replaceAll("\uE000", ".").trim()).filter(Boolean);
}
// Erwartete Dauer des fertigen Sprechertextes (Vorlauf, Sätze bei Zielrate, Satzpausen).
export function estimatedSpeechMs(text) {
  const parts = sentences(text);
  const pausen = parts.slice(0, -1).reduce((sum, s) => sum + (s.endsWith("?") ? PAUSE_FRAGE_S : PAUSE_S), 0);
  return Math.round(1000 * (LEAD_S + parts.reduce((sum, s) => sum + syllables(spokenText(s)) / TARGET_SPS, 0) + pausen));
}
export const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Takt wie im Unterricht: zuerst erklären, dann zeigen. Die erste Handlung wartet, bis der Sprecher begonnen hat,
// und solange noch viel Text folgt, bekommt jeder Klick mehr Zeit. Gegen Ende gilt der kurze Takt, damit das Bild nicht nachläuft.
export const RUHIG_VOR_MS = 1100;
export const RUHIG_NACH_MS = 1600;
let szene = {beginn: 0, sprechMs: 0};
export const erklaerungVorab = speechMs => Math.round(Math.min(2800, Math.max(700, speechMs * 0.18)));
// Bei sehr kurzem Text gilt durchgehend der kurze Takt, sonst liefe die Handlung länger als die Erklärung.
export const KURZER_TEXT_MS = 5000;
export const ruhig = (elapsedMs, speechMs) => speechMs >= KURZER_TEXT_MS && elapsedMs < speechMs * 0.55;
export function szeneBeginnt(speechMs) { szene = {beginn: performance.now(), sprechMs: speechMs}; }
const istRuhig = () => ruhig(performance.now() - szene.beginn, szene.sprechMs);
export const vorAktion = () => wait(istRuhig() ? RUHIG_VOR_MS : BEFORE_ACTION_MS);
export const nachAktion = () => wait(istRuhig() ? RUHIG_NACH_MS : AFTER_ACTION_MS);

export const stepHold = (speechMs, elapsedMs, requestedMs = 0) =>
  Math.max(AFTER_ACTION_MS, AFTER_EXPLANATION_MS, MIN_STEP_MS - elapsedMs,
    speechMs + AFTER_EXPLANATION_MS - elapsedMs, requestedMs);

// Each caption contains a short readable phrase; no giant paragraphs.
export function captionCues(text, start, end, maxChars = 76) {
  const groups = [];
  for (const word of text.trim().split(/\s+/)) {
    const last = groups.at(-1);
    if (!last || (last + " " + word).length > maxChars) groups.push(word);
    else groups[groups.length - 1] += " " + word;
  }
  const total = groups.reduce((sum, group) => sum + group.length, 0);
  let position = start;
  return groups.map((group, i) => {
    const next = i === groups.length - 1 ? end : position + (end - start) * group.length / total;
    const cue = {start: position, end: next, text: group};
    position = next;
    return cue;
  });
}
