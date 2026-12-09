// client/src/components/scan/ScanInboxPage.jsx
// Scan-Eingang der Meldestelle: Meldezettel am Netzwerkscanner einlesen (oder Bild hochladen),
// eingelesene Seiten öffnen (Formular wird vorbefüllt) oder verwerfen.
import React, { useRef, useState } from "react";
import { completeScan, discardScan, scanImageUrl, startScan, uploadScan, useScanConfig, useScanInbox } from "../../utils/scanApi.js";

const fmtTime = (ms) => (ms ? new Date(ms).toLocaleString("de-AT", { hour12: false }) : "");

export function scanOpenHash(item, returnTo = "/protokoll/scan") {
  const back = encodeURIComponent(returnTo);
  if (item.kind === "entry") return `/protokoll/edit/${item.nr}?scan=${item.id}&returnTo=${back}`;
  return `/protokoll/neu?scan=${item.id}&returnTo=${back}`;
}

export default function ScanInboxPage() {
  const config = useScanConfig();
  const canScan = !!config?.canScan;
  const inbox = useScanInbox(canScan);
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const fileRef = useRef(null);

  const effectiveSource = source || config?.source || "Feeder";
  const running = !!inbox.job?.running;

  async function onScan() {
    setBusy(true); setMsg(null);
    try { await startScan(effectiveSource); setMsg({ ok: true, text: "Scan gestartet – Seiten erscheinen nacheinander." }); inbox.reload(); }
    catch (e) { setMsg({ ok: false, text: e.message }); }
    finally { setBusy(false); }
  }

  async function onUpload(files) {
    if (!files?.length) return;
    setBusy(true); setMsg(null);
    let failed = 0, pages = 0;
    for (const file of files) {
      try {
        const result = await uploadScan(file);
        // PDF: je Seite ein Eintrag (items); Bilder: ein Eintrag
        const items = Array.isArray(result.items) && result.items.length ? result.items : [result.item].filter(Boolean);
        pages += items.length;
        const bad = items.find((it) => it?.status === "error");
        if (bad) throw new Error(items.length > 1 ? `Seite ${items.indexOf(bad) + 1}: ${bad.error || "Nicht auswertbar"}` : bad.error || "Nicht auswertbar");
      } catch (e) { failed++; setMsg({ ok: false, text: `${file.name}: ${e.message}` }); }
    }
    if (!failed) setMsg({ ok: true, text: `${pages} Seite${pages === 1 ? "" : "n"} eingelesen.` });
    setBusy(false);
    inbox.reload();
    if (fileRef.current) fileRef.current.value = "";
  }

  // Gespeichert, aber Ablage in der Dateiablage fehlgeschlagen: erneut ablegen (kein zweiter Protokolleintrag)
  async function onArchiveAgain(item) {
    setMsg(null);
    try { await completeScan(item.id, item.savedNr); setMsg({ ok: true, text: `Scan zu Meldung NR ${item.savedNr} abgelegt.` }); inbox.reload(); }
    catch (e) { setMsg({ ok: false, text: e.message }); }
  }

  async function onDiscard(item) {
    if (!window.confirm("Diesen Scan verwerfen? Er wird nicht ins Protokoll übernommen.")) return;
    try { await discardScan(item.id); inbox.reload(); } catch (e) { setMsg({ ok: false, text: e.message }); }
  }

  if (config && !config.enabled) {
    return <div className="p-4 bg-white rounded border text-sm text-gray-700">Der Meldezettel-Scan ist nicht aktiviert (Adminpanel → Eingabe &amp; Sprache → Meldezettel-Scan).</div>;
  }
  if (config && !canScan) {
    return <div className="p-4 bg-white rounded border text-sm text-gray-700">Der Scan-Eingang steht nur der Meldestelle zur Verfügung.</div>;
  }

  return (
    <div className="space-y-4">
      <div className="bg-white rounded border p-3 flex flex-wrap items-center gap-3">
        <div className="basis-full font-medium">Dateien manuell einlesen</div>
        <button type="button" onClick={() => fileRef.current?.click()} disabled={busy || !canScan}
          className="px-4 py-2 rounded-md text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50">Dateien hochladen</button>
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,application/pdf,.jpg,.jpeg,.png,.pdf" multiple className="hidden"
          onChange={(e) => onUpload([...e.target.files])} />
        <span className="text-sm text-gray-600">JPEG, PNG oder PDF (auch mehrseitig), mehrere Dateien möglich – kein Netzwerkscanner erforderlich.</span>
        {!config?.scanner && <div className="basis-full text-xs text-gray-500">Kein Netzwerkscanner eingerichtet. Der manuelle Upload ist unabhängig davon verfügbar.</div>}
        {config?.scanner && <div className="basis-full border-t pt-3 flex flex-wrap items-center gap-3">
        <span className="font-medium">Netzwerkscanner</span>
        <button type="button" onClick={onScan} disabled={busy || running || !config?.scanner}
          className="px-4 py-2 rounded-md text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50"
          title={!config?.scanner ? "Kein Scanner eingestellt (Adminpanel)" : undefined}>
          {running ? "Scan läuft…" : "Meldezettel scannen"}
        </button>
        <label className="text-sm flex items-center gap-2">
          Quelle
          <select className="border rounded px-2 py-1" value={effectiveSource} onChange={(e) => setSource(e.target.value)} disabled={running}>
            <option value="Feeder">Einzug (mehrere Blätter)</option>
            <option value="Platen">Glas (ein Blatt)</option>
          </select>
        </label>
        </div>}
        <div className="text-xs text-gray-500 basis-full">
          Nur Meldezettel mit Passmarken (Druckeinstellung im Adminpanel). Leerformulare werden zu neuen
          Einträgen, gedruckte Meldungen zu Ergänzungen der jeweiligen Meldung. Nichts wird ohne „Speichern“ übernommen.
        </div>
        {running && <div className="basis-full text-sm text-blue-800">Scan von {inbox.job.by}: {inbox.job.pages} Seite(n) eingelesen…</div>}
        {!running && inbox.lastJob?.error && <div className="basis-full text-sm text-rose-700">Letzter Scan: {inbox.lastJob.error}</div>}
        {msg && <div className={`basis-full text-sm ${msg.ok ? "text-emerald-700" : "text-rose-700"}`}>{msg.text}</div>}
      </div>

      {inbox.error && <div className="text-sm text-rose-700">{inbox.error}</div>}
      {!inbox.loading && !inbox.items.length && <div className="text-sm text-gray-500">Keine eingelesenen Meldezettel.</div>}

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {inbox.items.map((item) => (
          <div key={item.id} className={`bg-white rounded border p-3 flex gap-3 ${item.status === "error" ? "border-rose-300" : ""}`}>
            <a href={scanImageUrl(item.id)} target="_blank" rel="noreferrer" className="shrink-0">
              <img src={scanImageUrl(item.id)} alt="Scan" className="w-24 h-32 object-cover object-top border" />
            </a>
            <div className="min-w-0 flex-1 text-sm space-y-1">
              {item.status === "error" ? (
                <div className="text-rose-700 font-medium">Nicht auswertbar</div>
              ) : item.kind === "entry" ? (
                <div className="font-medium">Ergänzung zu Meldung NR {item.nr}{item.recipient ? ` (Blatt ${item.recipient})` : ""}</div>
              ) : (
                <div className="font-medium">Leerformular – neuer Eintrag</div>
              )}
              <div className="text-xs text-gray-500">{fmtTime(item.createdAt)} · {item.createdBy?.label}{item.origin === "upload" ? " · hochgeladen" : ""}</div>
              {item.status === "error" && <div className="text-xs text-rose-700">{item.error}</div>}
              {item.savedNr && (
                <div className="text-xs text-amber-800">Gespeichert als Meldung NR {item.savedNr} – Ablage in der Dateiablage fehlgeschlagen{item.archiveError ? `: ${item.archiveError}` : ""}</div>
              )}
              {item.status === "ready" && (
                <div className="text-xs text-gray-600">
                  {item.handwritten?.length ? `${item.handwritten.length} Feld(er) mit Handschrift` : "keine Handschrift erkannt"}
                  {item.warnings?.length ? ` · ${item.warnings.length} Hinweis(e)` : ""}
                  {item.ai ? ` · KI: ${{ queued: "wartet", running: `liest (${item.ai.done || 0}/${item.ai.total || "?"})`, done: "fertig", error: "Fehler", interrupted: "unterbrochen" }[item.ai.status] || item.ai.status}` : ""}
                </div>
              )}
              <div className="flex gap-2 pt-1">
                {item.status === "ready" && !item.savedNr && (
                  <button type="button" className="px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-xs"
                    onClick={() => { window.location.hash = scanOpenHash(item); }}>Öffnen</button>
                )}
                {item.savedNr && (
                  <button type="button" className="px-3 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white text-xs"
                    onClick={() => onArchiveAgain(item)}>Erneut ablegen</button>
                )}
                <button type="button" className="px-3 py-1 rounded border text-xs text-rose-700 hover:bg-rose-50" onClick={() => onDiscard(item)}>Verwerfen</button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Schaltfläche in der Meldungsübersicht (nur Meldestelle, nur wenn aktiviert) */
export function ScanInboxButton() {
  const config = useScanConfig();
  const canScan = !!config?.canScan;
  const inbox = useScanInbox(canScan);
  if (!canScan) return null;
  const open = inbox.items.length;
  return (
    <button type="button" onClick={() => { window.location.hash = "/protokoll/scan"; }}
      className="px-3 py-1.5 rounded-md border bg-white hover:bg-gray-50 text-sm" title="Meldezettel hochladen oder am Netzwerkscanner einlesen">
      Scan-Eingang{open ? ` (${open})` : ""}{inbox.job?.running ? " ⟳" : ""}
    </button>
  );
}
