// client/src/utils/wordlist.js
//
// Texteingabe-Hilfen: Konfiguration (Admin-Schalter) und österreichische Wortliste für Wortvorschläge.
// Die Liste wird nur geladen, wenn Wortvorschläge aktiv sind, und dank ?v=<Version> vom Browser
// dauerhaft zwischengespeichert (eine Übertragung je Arbeitsplatz – wichtig bei langsamem Netz).
// Die Suche läuft vollständig im Browser (keine Anfrage je Tastendruck).

const CONFIG_TTL_MS = 60_000;
const MIN_TYPED = 3;      // Wortvorschläge erst ab 3 getippten Buchstaben
const MIN_EXTRA = 2;      // Vorschlag muss mindestens 2 Zeichen ergänzen

let cfgCache = { at: 0, value: null, inflight: null };
let list = { version: null, index: null, inflight: null };

const OFF = { wordlist: false, wordlistVersion: null, spellcheck: false, lang: "de-AT" };

export async function loadTextInputConfig(force = false) {
  const now = Date.now();
  if (!force && cfgCache.value && now - cfgCache.at < CONFIG_TTL_MS) return cfgCache.value;
  if (!cfgCache.inflight) {
    cfgCache.inflight = fetch("/api/textinput/config", { credentials: "include", cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((v) => {
        // Server ohne diese Funktion/offline: Rechtschreibprüfung bleibt Browser-Standard (undefined)
        cfgCache = { at: Date.now(), value: v?.ok ? v : { ...OFF, spellcheck: undefined }, inflight: null };
        return cfgCache.value;
      });
  }
  return cfgCache.inflight;
}

/** Index: Kleinbuchstaben sortiert (für Binärsuche) + Rang (Häufigkeit) + Originalschreibung */
export function buildIndex(words) {
  const items = words.map((w, rank) => ({ lc: w.toLowerCase(), w, rank }));
  items.sort((a, b) => (a.lc < b.lc ? -1 : a.lc > b.lc ? 1 : a.rank - b.rank));
  return items;
}

export function parseWordlist(text) {
  const out = [];
  for (const line of String(text).split("\n")) {
    const w = line.trim();
    if (w && !w.startsWith("#")) out.push(w);
  }
  return out;
}

export async function loadWordlist(version) {
  if (!version) return null;
  if (list.version === version && list.index) return list.index;
  if (list.inflight && list.version === version) return list.inflight;
  list = { version, index: null, inflight: null };
  list.inflight = fetch(`/api/textinput/wordlist?v=${encodeURIComponent(version)}`, { credentials: "include" })
    .then((r) => {
      // Nur eine erfolgreiche Antwort zwischenspeichern: ein vorübergehender Fehler (z. B. 404, weil der
      // Admin die Wortliste kurz abgeschaltet hat) darf keine leere Liste dauerhaft festschreiben (Codex-Review).
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.text();
    })
    .then((t) => { const idx = buildIndex(parseWordlist(t)); if (list.version === version) list.index = idx; return idx; })
    .catch(() => null)
    .finally(() => { if (list.version === version) list.inflight = null; });
  return list.inflight;
}

function lowerBound(items, key) {
  let lo = 0, hi = items.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (items[mid].lc < key) lo = mid + 1; else hi = mid; }
  return lo;
}

/**
 * Wortvorschläge für das getippte Wortende `token` (häufigste zuerst).
 * Groß geschriebener Anfang (Satzanfang) -> Vorschlag ebenfalls groß; sonst Originalschreibung
 * (Hauptwörter bleiben groß: "hal" -> "Halle").
 */
export function suggestWords(index, token, limit = 6, exclude = new Set()) {
  if (!index?.length || !token || token.length < MIN_TYPED) return [];
  const t = token.toLowerCase();
  const matches = [];
  for (let i = lowerBound(index, t); i < index.length && index[i].lc.startsWith(t); i++) {
    if (index[i].lc.length >= t.length + MIN_EXTRA) matches.push(index[i]);
  }
  const upper = token[0] !== token[0].toLowerCase();
  // Groß getippt -> meist ein Hauptwort gemeint: Wörter, die im Wörterbuch groß stehen, zuerst
  // ("Hal" -> Halle, Haltung … vor halten); sonst nur nach Häufigkeit.
  const isUpper = (w) => w[0] !== w[0].toLowerCase();
  matches.sort((a, b) => (upper ? (isUpper(a.w) ? 0 : 1) - (isUpper(b.w) ? 0 : 1) : 0) || a.rank - b.rank);
  const out = [];
  const seen = new Set([...exclude].map((x) => x.toLowerCase()));
  for (const m of matches) {
    const w = upper ? m.w[0].toUpperCase() + m.w.slice(1) : m.w;
    const key = w.toLowerCase();
    if (seen.has(key)) continue; // "Halten"/"halten" nur einmal
    seen.add(key);
    out.push(w);
    if (out.length >= limit) break;
  }
  return out;
}
