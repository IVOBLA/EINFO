// client/src/utils/protokollFilter.js
// Filter der Protokollübersicht (reine Funktionen, ohne React – testbar).
//
// 1. Offen/Alle:  "open" blendet erledigte (DuMeBest === true) und verworfene Protokolle aus.
// 2. Rollenfilter: nur Protokolle, die an die Rolle gehen oder von ihr erstellt wurden.
// Beide Filter gelten GLEICHZEITIG (der Rollenfilter filtert die bereits nach
// Offen/Alle gefilterte Liste).

/** Gehört das Protokoll zur Rolle (Empfänger oder Ersteller)? */
export function matchesRole(item, roleId) {
  const roleUpper = String(roleId || "").toUpperCase();
  if (!roleUpper) return true;
  const matchesRecipient =
    Array.isArray(item?.ergehtAn) &&
    item.ergehtAn.some((r) => String(r).toUpperCase() === roleUpper);
  const createdRole = (
    item?.createdByRole ?? item?.meta?.createdByRole ??
    item?.createdBy ?? item?.erstelltVon ?? item?.geaendertVon ?? ""
  ).toString().toUpperCase();
  return matchesRecipient || createdRole === roleUpper;
}

/**
 * @param {object[]} items
 * @param {{ showFilter?: "open"|"all", roleFilter?: { scope?: string, roleId?: string } | null }} opts
 */
export function filterProtocols(items, { showFilter = "open", roleFilter = null } = {}) {
  let list = Array.isArray(items) ? items : [];
  if (showFilter === "open") list = list.filter((item) => !item?.DuMeBest && !item?.discarded);
  if (roleFilter?.scope === "role" && roleFilter.roleId) {
    list = list.filter((item) => matchesRole(item, roleFilter.roleId));
  }
  return list;
}
