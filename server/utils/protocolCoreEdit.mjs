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
 * nicht im Mehrkopien-Druck verteilt (printCount 0), nicht erledigt (DuMeBest) und nicht bestätigt ist
 * (LtStb-Bestätigung, manuelle Bestätigung durch MS, direkt durch Stabsstelle kommuniziert).
 * Ein Einzeldruck („Drucken (1 Kopie)“) sperrt nicht: Er dient der Vorlage beim Leiter des Stabes,
 * dessen handschriftliche Änderungen die Meldestelle anschließend noch einarbeiten muss.
 */
export function msCanEditCoreFields(entry) {
  if (!entry || entry.DuMeBest === true) return false;
  if ((Number(entry.printCount) || 0) > 0) return false;
  // printCount und Historienaktion "print" stehen für den Mehrkopien-Druck; der Einzeldruck
  // ("print_single_non_ms") bleibt bewusst ohne Sperre.
  if (Array.isArray(entry.history) && entry.history.some((h) => String(h?.action || "") === "print")) return false;
  if (entry.otherRecipientConfirmation?.confirmed) return false;
  if (entry.msManualLtStbConfirmation?.confirmed) return false;
  if (entry.directCommunication) return false;
  return true;
}
