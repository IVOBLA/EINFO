// server/utils/protocolNr.mjs
// Zentrale Vergabe der automatischen Protokollnummer.
//
// Bisher gab es drei eigene Kopien von "höchste Nummer + 1" (Kanban-Server, Chatbot-Worker,
// Mail-Import). Jetzt gibt es genau eine Regel. Aufruf immer innerhalb von withProtocolLock,
// direkt vor dem Einfügen des Eintrags, damit Lesen, Vergeben und Schreiben nicht auseinanderfallen.

/** Nummer eines Eintrags als positive ganze Zahl, sonst null (auch "12", "NR"/"Nr"-Varianten). */
export function parseProtocolNr(entry) {
  // Felder der Reihe nach prüfen und die erste GÜLTIGE Nummer nehmen ({ nr: "", NR: 5 } -> 5)
  for (const raw of [entry?.nr, entry?.Nr, entry?.NR]) {
    if (raw === null || raw === undefined || raw === "") continue;
    const n = typeof raw === "number" ? raw : Number(String(raw).trim());
    // nur sichere ganze Zahlen: darüber lässt sich nicht mehr zuverlässig hochzählen (n + 1 === n)
    if (Number.isSafeInteger(n) && n > 0) return n;
  }
  return null;
}

/** Höchste vergebene Nummer (0 bei leerer/ungültiger Liste). */
export function maxProtocolNr(list) {
  let max = 0;
  for (const entry of Array.isArray(list) ? list : []) {
    const n = parseProtocolNr(entry);
    if (n !== null && n > max) max = n;
  }
  return max;
}

/**
 * Nächste freie Nummer: höchste vorhandene + 1. Zusätzlich wird sichergestellt, dass die Nummer
 * wirklich von keinem Eintrag verwendet wird (Absicherung gegen unerwartete Daten).
 */
export function allocateNextNr(list) {
  const entries = Array.isArray(list) ? list : [];
  const used = new Set();
  for (const entry of entries) { const n = parseProtocolNr(entry); if (n !== null) used.add(n); }
  let candidate = maxProtocolNr(entries) + 1;
  while (used.has(candidate)) candidate++;
  if (!Number.isSafeInteger(candidate)) throw new Error("Protokollnummern erschöpft (Zahlenbereich überschritten)");
  return candidate;
}

/** Doppelt vergebene Nummern: [{ nr, count }] – zur Diagnose, es wird nichts verändert. */
export function findDuplicateNrs(list) {
  const counts = new Map();
  for (const entry of Array.isArray(list) ? list : []) {
    const n = parseProtocolNr(entry);
    if (n !== null) counts.set(n, (counts.get(n) || 0) + 1);
  }
  return [...counts.entries()].filter(([, c]) => c > 1).map(([nr, count]) => ({ nr, count })).sort((a, b) => a.nr - b.nr);
}
