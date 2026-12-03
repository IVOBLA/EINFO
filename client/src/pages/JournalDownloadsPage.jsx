import React, { useCallback, useEffect, useState } from "react";
import EinsatztagebuchPanel from "./EinsatztagebuchPanel.jsx";

function periodLabel(period) {
  if (!period || period.status === "unavailable") return "Zeitraum nicht verfügbar";
  if (period.status === "empty") return "Noch keine Einträge";
  if (period.status === "unknown") return "Zeitraum unbekannt";
  const range = period.from === period.to ? period.from : period.from + " – " + period.to;
  return "Zeitraum: " + range + (period.status === "partial" ? " (nicht alle Einträge datiert)" : "");
}

export default function JournalDownloadsPage() {
  const [journals, setJournals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [denied, setDenied] = useState(false);
  const [downloading, setDownloading] = useState(null);
  const [etbOpen, setEtbOpen] = useState(false);
  const refresh = useCallback(async (signal, silent = false) => {
    if (!silent) setLoading(true);
    setError("");
    setDenied(false);
    try {
      const r = await fetch("/api/protokolle", { credentials: "include", cache: "no-store", signal });
      if (r.status === 401 || r.status === 403) { setDenied(true); setJournals([]); return; }
      if (!r.ok) throw new Error("Protokolle konnten nicht geladen werden.");
      const data = await r.json();
      // Technische/rollenbezogene Journale bleiben erhalten, gehören aber nicht auf diesen Schirm.
      setJournals(data.journals.filter(j => j.id !== "kontakte" && j.id !== "einsatzimport" && !/^Aufg_log_/.test(j.filename)));
    } catch (e) {
      if (e.name !== "AbortError") { setJournals([]); setError(e.message); }
    } finally { if (!signal?.aborted && !silent) setLoading(false); }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);

  const download = async (j,format="csv") => {
    setDownloading(j.id);
    setError("");
    try {
      const r = await fetch("/api/protokolle/" + encodeURIComponent(j.id) + "/download" + (format==="xlsx"?"?format=xlsx":""), { credentials: "include", cache: "no-store" });
      if (r.status === 401 || r.status === 403) { setDenied(true); setJournals([]); return; }
      if (!r.ok) throw new Error("Download fehlgeschlagen. Bitte aktualisieren und erneut versuchen.");
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = format==="xlsx"?j.filename.replace(/\.csv$/i,".xlsx"):j.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setError(e.message); }
    finally { setDownloading(null); }
  };

  return (
    <main className="h-full overflow-y-auto p-3 md:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div><h1 className="text-2xl font-bold">Protokolle</h1><p className="text-gray-600">Geschäftsbuch, Einsatztagebuch und Journale als CSV oder Excel-Datei herunterladen. Excel-Dateien anschließend im Browser-Download öffnen.</p></div>
        <button type="button" className="border rounded bg-white px-3 py-2" disabled={loading || !!downloading} onClick={() => refresh()}>Aktualisieren</button>
      </header>
      {loading && <p role="status">Protokolle werden geladen …</p>}
      {denied && <p role="alert" className="text-red-700">Keine Berechtigung für Protokolle. Bitte an den Administrator wenden.</p>}
      {error && <p role="alert" className="text-red-700 mb-3">{error}</p>}
      {!loading && !denied && <div className="grid gap-3">
        {journals.map(j => <article key={j.id} className="bg-white border rounded-lg p-4 grid grid-cols-2 md:grid-cols-[minmax(0,1fr)_10rem_11rem_10rem] items-center gap-3">
          <div className="col-span-2 min-w-0 md:col-span-1"><h2 className="font-semibold">{j.title}</h2><p className="text-sm text-gray-600">{j.description}</p><p className="text-xs text-gray-500">{j.filename}{!j.available && " – noch nicht vorhanden"}</p><p className="text-xs text-gray-700" data-testid={"journal-period-"+j.id}>{periodLabel(j.period)}</p></div>
          {j.id === "etb" ? <button type="button" className="col-span-2 md:col-span-1 border rounded px-4 py-2 w-full" aria-haspopup="dialog" onClick={()=>setEtbOpen(true)}>ETB öffnen</button> : <div className="hidden md:block" aria-hidden="true" />}
          <button type="button" disabled={!j.available || !!downloading} onClick={() => download(j)}
            className="w-full rounded bg-blue-700 text-white px-4 py-2 disabled:opacity-40"
            aria-label={j.title + " herunterladen"}>{downloading === j.id ? "Download …" : "CSV herunterladen"}</button>
          <button type="button" disabled={!j.available || !!downloading} onClick={()=>download(j,"xlsx")} className="w-full rounded bg-green-700 text-white px-4 py-2 disabled:opacity-40" aria-label={j.title+" als Excel-Datei herunterladen"} title="Excel-Datei herunterladen und anschließend in Excel öffnen">Excel (.xlsx)</button>
        </article>)}
        {etbOpen && <EinsatztagebuchPanel onClose={()=>setEtbOpen(false)} onSaved={()=>refresh(undefined,true)} />}
      </div>}
    </main>
  );
}
