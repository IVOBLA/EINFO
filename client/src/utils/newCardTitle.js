// Keep the title requirement consistent for all three card kinds.
export function resolveNewCardTitle({ title, typ, cardKind }) {
  const explicit = String(title ?? "").trim();
  const fallback = cardKind === "incident"
    ? String(typ ?? "").replace(/^T\d+\s*,?\s*/i, "").trim()
    : "";
  const resolved = explicit || fallback;
  if (resolved) return { title: resolved, error: "" };
  const error = cardKind === "area" ? "Bitte eine freie Bezeichnung für den Bereich eingeben."
    : cardKind === "section" ? "Bitte eine Bezeichnung für den Abschnitt eingeben."
    : "Bitte einen Titel eingeben oder einen Einsatztyp auswählen.";
  return { title: "", error };
}
