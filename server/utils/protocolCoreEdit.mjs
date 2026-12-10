// server/utils/protocolCoreEdit.mjs
import { isDeepStrictEqual } from "node:util";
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

/**
 * Die Meldestelle vervollständigt den Kanal (Stabsstellen erfassen ihn nicht) bis „Erledigt“,
 * auch nach Druck oder Bestätigung. Nicht bei per E-Mail direkt kommunizierten Meldungen; ein von einer
 * Stabsstelle erfasster Eingang (directCommunication.via "eingang") bekommt den Kanal weiterhin von der MS.
 */
export function msCanCompleteChannel(entry) {
  return !!entry && entry.DuMeBest !== true && !blocksChannelCompletion(entry.directCommunication);
}
/** E-Mail-Direktversand legt den Kanal selbst fest; ein Stabsstellen-Eingang nicht. */
export function blocksChannelCompletion(dc) {
  return !!(dc && typeof dc === "object" && dc.role && dc.via !== "eingang");
}
/** true, wenn in der Übermittlungsart ausschließlich ein bisher leerer Kanal ergänzt wird. */
export function isChannelOnlyChange(previous, next) {
  const a = previous?.uebermittlungsart || {}, b = next?.uebermittlungsart || {};
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (key !== "kanalNr" && !isDeepStrictEqual(a[key], b[key])) return false;
  }
  return !String(a.kanalNr ?? "").trim() && !!String(b.kanalNr ?? "").trim();
}
