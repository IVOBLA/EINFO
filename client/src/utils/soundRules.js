// client/src/utils/soundRules.js
// Gemeinsame Regel für den Hinweiston (Einsatzboard, Aufgabenboard, Protokoll):
// Ton NUR für Einträge, die
//   1) neu sind (beim letzten Laden noch nicht vorhanden) – nie beim ersten Laden/Neuladen der Seite,
//   2) nicht vom angemeldeten Benutzer selbst angelegt wurden.
// Änderungen an bestehenden Einträgen lösen keinen Ton aus.

/** Kennungen des angemeldeten Benutzers (klein geschrieben) für den Vergleich mit createdBy. */
export function userIdentifiers(user) {
  return [user?.displayName, user?.username, user?.name, user?.id]
    .filter((v) => v !== undefined && v !== null && String(v).trim() !== "")
    .map((v) => String(v).trim().toLowerCase());
}

/** true, wenn createdBy zum angemeldeten Benutzer gehört. */
export function isCreatedByUser(createdBy, ids) {
  if (!createdBy || !Array.isArray(ids) || !ids.length) return false;
  return ids.includes(String(createdBy).trim().toLowerCase());
}

/**
 * Neue IDs, für die ein Ton gespielt werden soll.
 * @param {Iterable<string>} prevIds   beim letzten Laden bekannte IDs (null = erstes Laden)
 * @param {Array<object>}    items     aktuelle Einträge
 * @param {(item)=>string}   getId
 * @param {(item)=>boolean}  isOwn     true = vom angemeldeten Benutzer angelegt
 */
export function newForeignIds(prevIds, items, getId, isOwn) {
  if (!prevIds) return [];                       // erstes Laden: Ausgangsstand, kein Ton
  const prev = prevIds instanceof Set ? prevIds : new Set(prevIds);
  const out = [];
  for (const item of items || []) {
    const id = String(getId(item) ?? "");
    if (!id || prev.has(id)) continue;
    if (isOwn(item)) continue;
    out.push(id);
  }
  return out;
}
