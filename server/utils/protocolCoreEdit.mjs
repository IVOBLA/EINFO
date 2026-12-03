// server/utils/protocolCoreEdit.mjs
// Regeln, wann die Meldestelle die Inhaltsfelder einer gespeicherten Meldung noch ändern darf.

// Inhaltsfelder einer Meldung, die nach dem Speichern nur noch die Meldestelle ändern darf
const PROTOCOL_CORE_FIELDS = new Set(["datum", "zeit", "infoTyp", "anvon", "information", "betreff", "uebermittlungsart"]);
export function isProtocolCoreFieldPath(pathStr) {
  const root = String(pathStr || "").split(".")[0];
  return PROTOCOL_CORE_FIELDS.has(root);
}
/**
 * Meldestelle darf Inhaltsfelder ändern, solange die Meldung
 * nicht gedruckt (printCount 0), nicht erledigt (DuMeBest) und nicht bestätigt ist
 * (LtStb-Bestätigung, manuelle Bestätigung durch MS, direkt durch Stabsstelle kommuniziert).
 */
export function msCanEditCoreFields(entry) {
  if (!entry || entry.DuMeBest === true) return false;
  if ((Number(entry.printCount) || 0) > 0) return false;
  // printCount zählt nur den MS-Druck ("print"); auch der Einzeldruck anderer Rollen
  // ("print_single_non_ms") hat bereits ein Papierexemplar erzeugt.
  if (Array.isArray(entry.history) && entry.history.some((h) => String(h?.action || "").startsWith("print"))) return false;
  if (entry.otherRecipientConfirmation?.confirmed) return false;
  if (entry.msManualLtStbConfirmation?.confirmed) return false;
  if (entry.directCommunication) return false;
  return true;
}
