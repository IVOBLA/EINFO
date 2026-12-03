// Separate from the ZIP backup workflow.
export function databaseRestoreUrl(base, target, confirmed, trusted) {
  if (!target || !confirmed || !trusted) throw new Error("Ziel, vollständiger Datenverlust und vertrauenswürdiger Dump müssen bestätigt werden.");
  return base + "/database/restore?" + new URLSearchParams({confirm:"true", trusted:"true", target});
}
export async function databaseRestoreResult(response) {
  let data;
  try { data = await response.json(); }
  catch { throw new Error("Keine gültige Serverantwort. Status prüfen; Rücksicherung nicht ungeprüft wiederholen."); }
  if (!response.ok || !data.ok) throw new Error(data.error || "Rücksicherung fehlgeschlagen");
  return data;
}
