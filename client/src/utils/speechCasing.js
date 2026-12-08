// client/src/utils/speechCasing.js
//
// Groß-/Kleinschreibung für die Spracherkennung des Browsers (Chrome/Edge, lokal). Deren Erkennung liefert
// Deutsch weitgehend klein und ohne Satzzeichen. Whisper schreibt selbst korrekt – dort wird nichts geändert.
// Korrigiert wird nur, was sicher ist:
//   - Satzanfang (Feldbeginn bzw. nach . ! ? :) groß
//   - Wörter, die in der österreichischen Wortliste NUR groß (Hauptwort) bzw. NUR klein stehen
//   - Wörter mit beiden Schreibungen ("essen"/"Essen"): groß nach Artikel bzw. "zum/zur/im/am/beim …"
//   - unbekannte Wörter (Zusammensetzungen): groß bei bekanntem Hauptwort am Ende ("geschäftsbuch" → "Buch")
//     oder typischer Hauptwortendung (-ung, -heit, -keit, -schaft, -tion …)
//   - Stabsfunktionen: S1–S6, LtStb, LtStbStv
// Alles andere bleibt, wie es erkannt wurde.

const ARTICLES = new Set(["der", "die", "das", "den", "dem", "des", "ein", "eine", "einen", "einem", "einer", "eines",
  "kein", "keine", "keinen", "keinem", "keiner", "keines", "zum", "zur", "im", "am", "beim", "vom", "ins", "ans",
  "dieser", "diese", "dieses", "diesen", "diesem", "jeder", "jede", "jedes", "jeden", "jedem", "alle", "allen", "mehrere"]);
const NOUN_ENDING = /(?:ung|heit|keit|schaft|tion|tät|ismus|nis|ment|ling|ität|eur)(?:en|s|ses|se)?$/;
const WORD = /[A-Za-zÄÖÜäöüß]+/g;

const upperFirst = (w) => w[0].toUpperCase() + w.slice(1);
const lowerFirst = (w) => w[0].toLowerCase() + w.slice(1);
const isUpper = (w) => w[0] !== w[0].toLowerCase();

function lowerBound(items, key) {
  let lo = 0, hi = items.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (items[mid].lc < key) lo = mid + 1; else hi = mid; }
  return lo;
}

/** Schreibweisen eines Wortes in der Wortliste: "upper" | "lower" | "both" | null (unbekannt) */
export function lookupCase(index, word) {
  if (!index?.length) return null;
  const lc = word.toLowerCase();
  let up = false, low = false;
  for (let i = lowerBound(index, lc); i < index.length && index[i].lc === lc; i++) {
    if (isUpper(index[i].w)) up = true; else low = true;
  }
  return up && low ? "both" : up ? "upper" : low ? "lower" : null;
}

// Unbekannte Zusammensetzung: endet sie auf ein bekanntes Hauptwort (mind. 4 Buchstaben)?
function compoundNoun(index, lc) {
  for (let k = 4; k <= lc.length - 3; k++) {
    const tail = lc.slice(lc.length - k);
    if (lookupCase(index, tail) === "upper") return true;
  }
  return NOUN_ENDING.test(lc);
}

/**
 * @param text           erkannter Text (eine Äußerung)
 * @param index          Wortliste (buildIndex) oder null – dann nur Satzanfänge
 * @param sentenceStart  beginnt der Text an einem Satzanfang (Feldbeginn oder nach . ! ? :)?
 */
export function fixSpeechCasing(text, index, { sentenceStart = false } = {}) {
  // Stabsfunktionen einheitlich: "s3" → "S3", "ltstb" → "LtStb", "ltstbstv" → "LtStbStv"
  const src = String(text ?? "").replace(/\bs([1-6])\b/gi, "S$1").replace(/\bltstbstv\b/gi, "LtStbStv").replace(/\bltstb\b/gi, "LtStb");
  let out = "", last = 0, prevWord = "", atStart = sentenceStart;
  for (const m of src.matchAll(WORD)) {
    const between = src.slice(last, m.index);
    if (/[.!?:]\s*$/.test(between)) atStart = true;
    let w = m[0];
    if (atStart) {
      w = upperFirst(w);
    } else if (w.length > 1 && w === w.toLowerCase() || isUpper(w) && w.slice(1) === w.slice(1).toLowerCase()) {
      const kind = lookupCase(index, w);
      if (kind === "upper") w = upperFirst(w);
      else if (kind === "lower") w = lowerFirst(w);
      else if (kind === "both") { if (ARTICLES.has(prevWord)) w = upperFirst(w); }
      else if (kind === null && index?.length && w.length >= 7 && compoundNoun(index, w.toLowerCase())) w = upperFirst(w);
    }
    out += between + w;
    last = m.index + m[0].length;
    prevWord = m[0].toLowerCase();
    atStart = false;
  }
  return out + src.slice(last);
}
