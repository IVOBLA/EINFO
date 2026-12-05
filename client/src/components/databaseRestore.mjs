// Separate from the ZIP backup workflow.
export function databaseRestoreUrl(base, target, confirmed, trusted, role, sha256) {
  if (!["core","config","geo","system"].includes(role) || target!=="einfo_"+role || !confirmed || !trusted) throw new Error("Ziel, vollständiger Datenverlust und vertrauenswürdiger Dump müssen bestätigt werden.");
  if (role==="system" && !/^[a-f0-9]{64}$/.test(sha256||"")) throw new Error("Unabhängige SHA-256 des Systempakets erforderlich.");
  return base + "/database/restore?" + new URLSearchParams({confirm:"true", trusted:"true", role, target,...(role==="system"?{sha256}:{})});
}
export async function databaseRestoreResult(response) {
  let data;
  try { data = await response.json(); }
  catch { throw new Error("Keine gültige Serverantwort. Status prüfen; Rücksicherung nicht ungeprüft wiederholen."); }
  if (!response.ok || !data.ok) throw new Error(data.error || "Rücksicherung fehlgeschlagen");
  return data;
}
