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
      !/^\/api\/protocol\/blank\/print\/file\/protokoll_blank_[0-9]+\.pdf$/.test(result.fileUrl || "")) {
    throw new Error(result?.error || "PDF-Erzeugung fehlgeschlagen");
  }
  return result.fileUrl;
}
