// client/src/utils/protokollSort.js
// Sortierung der Protokollübersicht (reine Funktionen, ohne React – testbar).
//
// Regeln:
//  - Standard: Protokollnummer absteigend (neueste zuerst), wie bisher.
//  - Klick auf eine Spalte sortiert aufsteigend, erneuter Klick kehrt um.
//  - Leere/ungültige Werte stehen immer am Ende (unabhängig von der Richtung).
//  - Gleiche Werte werden nach Protokollnummer absteigend geordnet (stabil, eindeutig).
//  - Priorisierte Protokolle stehen ganz oben – aber NUR bis zu ihrer Erledigung
//    (DuMeBest === true). Erledigte priorisierte Protokolle sortieren ganz normal.

export const DEFAULT_SORT = Object.freeze({ key: "nr", dir: "desc" });

export const SORT_KEYS = Object.freeze([
  "done", "nr", "druck", "datum", "zeit", "kanal", "richtung", "von", "information", "typ",
]);

const collator = new Intl.Collator("de", { numeric: true, sensitivity: "base" });

/** Prüft/normalisiert einen (z. B. aus localStorage gelesenen) Sortierzustand. */
export function normalizeSort(value) {
  const key = value && typeof value === "object" ? value.key : null;
  const dir = value && typeof value === "object" ? value.dir : null;
  if (!SORT_KEYS.includes(key) || (dir !== "asc" && dir !== "desc")) return { ...DEFAULT_SORT };
  return { key, dir };
}

/** Klick auf eine Spalte: gleiche Spalte -> Richtung umkehren, neue Spalte -> aufsteigend. */
export function nextSort(current, key) {
  const cur = normalizeSort(current);
  if (!SORT_KEYS.includes(key)) return cur;
  if (cur.key === key) return { key, dir: cur.dir === "asc" ? "desc" : "asc" };
  return { key, dir: "asc" };
}

export function isDefaultSort(sort) {
  const s = normalizeSort(sort);
  return s.key === DEFAULT_SORT.key && s.dir === DEFAULT_SORT.dir;
}

/** Erledigt = "Durch Meldestelle erledigt" (Häkchen in der Übersicht). */
export const isDone = (item) => item?.DuMeBest === true;

/** Priorisiert, noch nicht erledigt und nicht verworfen -> bleibt ganz oben. */
export const isPinnedPriority = (item) => item?.prioritaet === true && !isDone(item) && !item?.discarded;

// ---- Schlüssel-Extraktion ---------------------------------------------------

const str = (v) => {
  if (v == null) return null;
  if (typeof v === "object") {
    const name = v.name ?? v.label ?? "";
    return String(name).trim() || null;
  }
  const s = String(v).trim();
  return s || null;
};

/** "2026-11-19", "19.11.2026", "19.11.26" -> 20261119 (Zahl) oder null. */
export function dateKey(value) {
  const s = str(value);
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3]);
  m = s.match(/^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4}|\d{2})(?!\d)/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return y * 10000 + Number(m[2]) * 100 + Number(m[1]);
  }
  return null;
}

/** "09:05", "9:05", "0905" -> Minuten seit Mitternacht oder null. */
export function timeKey(value) {
  const s = str(value);
  if (!s) return null;
  let m = s.match(/^(\d{1,2}):(\d{2})/);
  if (!m) m = s.match(/^(\d{2})(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

const channelOf = (item) => {
  const u = item?.uebermittlungsart || {};
  return str(u.kanal ?? u.kanalNr ?? u.art);
};

const directionOf = (item) => {
  const u = item?.uebermittlungsart || {};
  const parts = [];
  if (u.ein) parts.push("Eingang");
  if (u.aus) parts.push("Ausgang");
  return parts.length ? parts.join(" / ") : null;
};

// Häkchen-Spalte: verworfen (3) > erledigt (2) > durch LtStb bestätigt (1) > nichts (0)
const statusRank = (item) => {
  if (item?.discarded) return 3;
  if (isDone(item)) return 2;
  const c = item?.otherRecipientConfirmation || {};
  const role = String(c.byRole || "").toUpperCase();
  return c.confirmed && (role === "LTSTB" || role === "LTSTBSTV") ? 1 : 0;
};

const nrOf = (item) => {
  const n = Number(item?.nr);
  return Number.isFinite(n) ? n : null;
};

/**
 * Liefert den Sortierschlüssel (Zahl oder String) bzw. null für "leer".
 * options.printCount: Funktion item -> Druckanzahl (kommt aus der Übersicht).
 */
function keyOf(item, key, options) {
  switch (key) {
    case "done": return statusRank(item);
    case "nr": return nrOf(item);
    case "druck": {
      const fn = options?.printCount;
      const n = fn ? Number(fn(item)) : Number(item?.printCount);
      return Number.isFinite(n) ? n : 0;
    }
    case "datum": {
      const d = dateKey(item?.datum);
      if (d == null) return null;
      return d * 10000 + (timeKey(item?.zeit) ?? 0); // Datum, dann Uhrzeit
    }
    case "zeit": {
      const t = timeKey(item?.zeit);
      if (t == null) return null;
      return t * 100000000 + (dateKey(item?.datum) ?? 0); // Uhrzeit, dann Datum
    }
    case "kanal": return channelOf(item);
    case "richtung": return directionOf(item);
    case "von": return str(item?.anvon);
    case "information": return str(item?.information);
    case "typ": return str(item?.infoTyp);
    default: return null;
  }
}

function compareKeys(ka, kb) {
  if (typeof ka === "number" && typeof kb === "number") return ka - kb;
  return collator.compare(String(ka), String(kb));
}

/** Vergleichsfunktion für zwei Protokolle gemäß Sortierzustand. */
export function compareProtocols(a, b, sort, options) {
  const { key, dir } = normalizeSort(sort);
  const sign = dir === "asc" ? 1 : -1;
  const ka = keyOf(a, key, options);
  const kb = keyOf(b, key, options);

  if (ka == null && kb != null) return 1; // leer immer ans Ende
  if (ka != null && kb == null) return -1;
  if (ka != null && kb != null) {
    const c = compareKeys(ka, kb);
    if (c !== 0) return c * sign;
  }
  // Tiebreaker: Protokollnummer absteigend
  const na = nrOf(a) ?? 0;
  const nb = nrOf(b) ?? 0;
  return nb - na;
}

/**
 * Sortiert (ohne das Original zu verändern). Priorisierte, noch nicht erledigte
 * Protokolle stehen zuerst; innerhalb der Gruppen gilt der Sortierzustand.
 */
export function sortProtocols(items, sort, options) {
  const list = Array.isArray(items) ? [...items] : [];
  const s = normalizeSort(sort);
  const sign = s.dir === "asc" ? 1 : -1;
  return list.map(item => ({
    item, priority: Number(isPinnedPriority(item)),
    key: keyOf(item, s.key, options), nr: nrOf(item) ?? 0,
  })).sort((a, b) => {
    if (a.priority !== b.priority) return b.priority - a.priority;
    if (a.key == null && b.key != null) return 1;
    if (a.key != null && b.key == null) return -1;
    if (a.key != null && b.key != null) {
      const cmp = compareKeys(a.key, b.key);
      if (cmp !== 0) return cmp * sign;
    }
    return b.nr - a.nr;
  }).map(entry => entry.item);
}
