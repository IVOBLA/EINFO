// client/src/utils/thesaurus.js
//
// Reine Logik (ohne React): Wort vor dem Cursor finden, Vorschlaege berechnen,
// Vorschlag einfuegen. Laedt den Thesaurus einmalig und cached ihn im Modul.

const MIN_CHARS = 2;
const MAX_SUGGESTIONS = 6;
const TOKEN_RE = /[\p{L}\p{N}-]+$/u;

let cache = null;
let loadedAt = 0;
let inflight = null;
let epoch = 0;

export async function loadThesaurus() {
  if (cache && Date.now()-loadedAt<15000) return cache;
  if (!inflight) {
    const mine=epoch;
    const request=fetch("/api/thesaurus", { credentials: "include", cache:"no-store" })
      .then(r => {if(!r.ok)throw new Error("Thesaurus nicht verfügbar");return r.json();})
      .then(d => {
        const entries=Array.isArray(d?.entries)?d.entries:[];
        if(epoch===mine){cache=entries;loadedAt=Date.now();}
        return epoch===mine?entries:loadThesaurus();
      })
      .catch(() => []) // Eingabe bleibt auch ohne Vorschläge möglich
      .finally(() => {if(inflight===request)inflight=null;});
    inflight=request;
  }
  return inflight;
}

export function invalidateThesaurus() { epoch++;cache=null;inflight=null; }

/** Wort direkt vor dem Cursor: { token, start } oder null */
export function tokenBeforeCaret(text, caret) {
  const m = TOKEN_RE.exec(String(text).slice(0, caret));
  if (!m || m[0].length < MIN_CHARS) return null;
  return { token: m[0], start: caret - m[0].length };
}

/** Rangfolge: exaktes Kuerzel > Kuerzel-Praefix > Langtext-Praefix > Wortanfang im Langtext */
export function suggest(entries, token) {
  const t = token.toLowerCase();
  const scored = [];
  for (const e of entries) {
    const k = e.kurz.toLowerCase();
    const x = e.text.toLowerCase();
    if (x === t) continue; // schon ausgeschrieben
    let score = -1;
    if (k === t) score = 0;
    else if (k.startsWith(t)) score = 1;
    else if (x.startsWith(t)) score = 2;
    else if (t.length >= 3 && x.split(/[\s(]+/).some((w) => w.startsWith(t))) score = 3;
    if (score >= 0) scored.push({ score, e });
  }
  scored.sort((a, b) => a.score - b.score || a.e.kurz.length - b.e.kurz.length);
  return scored.slice(0, MAX_SUGGESTIONS).map((s) => s.e);
}

/** Ersetzt das Wort [start, caret) durch den Langtext; liefert neuen Text + Cursorposition */
export function applySuggestion(text, start, caret, replacement) {
  const next = text.slice(0, start) + replacement + text.slice(caret);
  return { value: next, caret: start + replacement.length };
}
