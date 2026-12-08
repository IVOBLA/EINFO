// Ein leeres Formular erzeugen, ohne eine Meldung anzulegen oder zu ändern.
export async function requestBlankFormPdf(fetchImpl = fetch) {
  const response = await fetchImpl("/api/protocol/blank/print", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  const result = await response.json();
  if (!response.ok || !result?.ok ||
      // Dateiname: protokoll_blank_<zeit>_<uuid>.pdf (seit den SQL-Druckbelegen mit UUID; ältere Form weiterhin gültig)
      !/^\/api\/protocol\/blank\/print\/file\/protokoll_blank_[0-9]+(?:_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?\.pdf$/.test(result.fileUrl || "")) {
    throw new Error(result?.error || "PDF-Erzeugung fehlgeschlagen");
  }
  return result.fileUrl;
}
