/**
 * Schutz gegen Doppel- und Mehrfacherfassung von Protokolleinträgen.
 *
 * Hintergrund (ESAS v1.4 Testlauf, 19./20.11.2026): Identische Meldungen wurden
 * mehrfach angelegt – teils im Abstand von ~10 ms (gleicher Speichervorgang
 * doppelt ausgelöst), teils nach 9–21 s (erneutes Speichern, weil bei langsamem
 * Netz keine Rückmeldung kam oder ein Fehler angezeigt wurde, obwohl der Server
 * bereits gespeichert hatte).
 *
 * Zwei Schutzstufen:
 * 1. Technische Dublette (Idempotenz): Der Client schickt pro Formular eine
 *    clientRequestId. Kommt dieselbe ID erneut, wird KEIN neuer Eintrag angelegt,
 *    sondern der bereits gespeicherte zurückgegeben.
 * 2. Inhaltliche Dublette: Gleiche Richtung, gleicher Typ, gleiches An/Von und
 *    gleicher Text innerhalb eines Zeitfensters -> Rückfrage an den Benutzer
 *    (HTTP 409 DUPLICATE_SUSPECT). Bestätigt der Benutzer, wird trotzdem angelegt.
 */

/** Zeitfenster für die inhaltliche Prüfung in Minuten (0 = deaktiviert). */
export function getDuplicateWindowMinutes(env = process.env) {
  const raw = env?.PROTOCOL_DUPLICATE_WINDOW_MIN;
  if (raw === undefined || raw === null || String(raw).trim() === "") return 10;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 10;
}

/** Bereinigt eine vom Client gelieferte Request-ID (max. 100 Zeichen, nur sichere Zeichen). */
export function sanitizeClientRequestId(value) {
  const s = String(value ?? "").trim();
  if (!s || s.length > 100) return "";
  return /^[A-Za-z0-9._:-]+$/.test(s) ? s : "";
}

/** Text normalisieren: Leerraum zusammenfassen, Groß-/Kleinschreibung ignorieren. */
export const normalizeText = (value) =>
  String(value ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/** An/Von normalisieren: (auch mehrfache) "Von:"/"An:"-Präfixe entfernen. */
export const normalizeAnvonForCompare = (value) =>
  normalizeText(String(value ?? "").replace(/^(?:\s*(?:von|an)\s*:\s*)+/i, ""));

const directionOf = (entry) => {
  const u = entry?.uebermittlungsart || {};
  const ein = u.ein === true || String(u.ein).toLowerCase() === "true";
  const aus = u.aus === true || String(u.aus).toLowerCase() === "true";
  return `${ein ? "ein" : ""}${aus ? "aus" : ""}`;
};

/** Zeitpunkt der Anlage (ms) aus der History; Fallback: kein Zeitpunkt. */
export const createdAtOf = (entry) => {
  const hist = Array.isArray(entry?.history) ? entry.history : [];
  const create = hist.find((h) => h && h.action === "create");
  const ts = Number(create?.ts);
  return Number.isFinite(ts) ? ts : null;
};

/** Sucht einen bereits angelegten Eintrag mit derselben clientRequestId. */
export function findByClientRequestId(all, clientRequestId) {
  if (!clientRequestId || !Array.isArray(all)) return null;
  for (let i = all.length - 1; i >= 0; i -= 1) {
    if (all[i]?.meta?.clientRequestId === clientRequestId) return all[i];
  }
  return null;
}

/**
 * Sucht einen inhaltlich gleichen Eintrag, der innerhalb des Zeitfensters
 * angelegt wurde. Liefert den jüngsten Treffer oder null.
 */
export function findContentDuplicate(all, candidate, { now = Date.now(), windowMinutes = getDuplicateWindowMinutes() } = {}) {
  if (!Array.isArray(all) || !windowMinutes) return null;
  const info = normalizeText(candidate?.information);
  if (!info) return null; // leere Meldungen nicht vergleichen
  const anvon = normalizeAnvonForCompare(candidate?.anvon);
  const typ = normalizeText(candidate?.infoTyp);
  const dir = directionOf(candidate);
  const since = now - windowMinutes * 60 * 1000;

  for (let i = all.length - 1; i >= 0; i -= 1) {
    const e = all[i];
    const ts = createdAtOf(e);
    if (ts === null || ts < since) continue;
    if (normalizeText(e?.information) !== info) continue;
    if (normalizeAnvonForCompare(e?.anvon) !== anvon) continue;
    if (normalizeText(e?.infoTyp) !== typ) continue;
    if (directionOf(e) !== dir) continue;
    return e;
  }
  return null;
}
