// Druckregeln der Meldungsmaske (Meldestelle).
//
// Meldestelle:
//  - Nach „Erledigt“ (DuMeBest) druckt sie die Mehrkopien gemäß Empfängerliste („Drucken“).
//  - Bei einem gespeicherten EINGANG darf sie vor „Erledigt“ eine einzelne Kopie drucken
//    („Drucken (1 Kopie)“), damit sie die erfasste Meldung dem Leiter des Stabes zur
//    Kontrolle vorlegen kann. Für Ausgänge bleibt der Druck bis „Erledigt“ gesperrt:
//    Ausgänge entstehen bei einer Stabsstelle, die selbst druckt.
//  - Eine verworfene Meldung wird nicht verteilt; eine Kopie mit dem Vermerk „VERWORFEN“ ist für die Ablage möglich.

/** Liefert true, wenn der gespeicherte Eintrag ein Eingang ist. */
export function isSavedIncoming(serverItem) {
  const u = serverItem?.uebermittlungsart;
  if (!u || typeof u !== "object") return false;
  if (u.ein === true) return true;
  return u.richtung === "ein";
}

/**
 * Druckart für die Meldestelle.
 * @returns {"bundle"|"single"|"none"}
 *   bundle – Mehrkopiendruck nach Erledigt
 *   single – Einzeldruck eines gespeicherten, nicht erledigten Eingangs
 *   none   – Druck derzeit nicht möglich
 */
export function meldestellePrintMode({ serverItem, isEditMode }) {
  if (!isEditMode || !serverItem) return "none";
  if (serverItem.discarded) return "single";
  if (serverItem.DuMeBest === true) return "bundle";
  if (isSavedIncoming(serverItem)) return "single";
  return "none";
}

/**
 * Die Meldestelle ergänzt einen leeren Kanal (Stabsstellen erfassen ihn nicht) bis „Erledigt“ –
 * auch nach Druck oder Bestätigung. Ein eingetragener Kanal wird nicht überschrieben; nicht bei
 * direkt kommunizierten Meldungen.
 */
export function msMayCompleteChannel({ isEditMode, isMeldestelle, serverItem, directCommunication }) {
  const savedChannel = String(serverItem?.uebermittlungsart?.kanalNr ?? "").trim();
  return !!(isEditMode && isMeldestelle && serverItem && !serverItem.discarded && serverItem.DuMeBest !== true && !directCommunication && !savedChannel);
}
