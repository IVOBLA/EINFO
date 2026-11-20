// client/src/components/BackupPanel.jsx
// Adminpanel: automatische Sicherung (Intervall, Aufbewahrung), Liste der Sicherungen mit Rücksicherung,
// Download und externe Sicherung per SFTP/SSH.
import React, { useCallback, useEffect, useState } from "react";

const API = "/api/admin/backup";

async function call(method, path, body) {
  const r = await fetch(`${API}${path}`, {
    method,
    credentials: "include",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { error: text }; }
  if (!r.ok || data?.ok === false) throw new Error(data?.error || r.statusText || "Fehler");
  return data;
}

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString("de-AT") : "–");
const fmtSize = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const KIND = { auto: "automatisch", manual: "manuell", "pre-restore": "vor Rücksicherung" };

export default function BackupPanel({ locked = false }) {
  const [state, setState] = useState(null);
  const [cfg, setCfg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    try {
      const s = await call("GET", "");
      setState(s);
      setCfg((cur) => cur ?? s.config);
    } catch (e) { setErr(e.message); }
  }, []);

  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, [load]);

  const act = async (fn, okMsg) => {
    setErr(""); setMsg(""); setBusy(true);
    try { const r = await fn(); if (okMsg) setMsg(typeof okMsg === "function" ? okMsg(r) : okMsg); await load(); }
    catch (e) { setErr(e.message || "Fehler"); await load(); }
    finally { setBusy(false); }
  };

  const setExt = (k, v) => setCfg((c) => ({ ...c, external: { ...c.external, [k]: v } }));
  const disabled = locked || busy;

  if (!cfg) return (
    <details className="border rounded p-3"><summary className="cursor-pointer font-medium">Sicherung</summary>
      <div className="mt-2 text-sm text-gray-600">{err || "Lade …"}</div></details>
  );

  return (
    <details className="border rounded p-3">
      <summary className="cursor-pointer font-medium">Sicherung (automatisch, Rücksicherung, extern)</summary>
      <div className="mt-3 grid gap-4 max-w-3xl text-sm">
        {state?.configError && <div className="text-red-700">{state.configError}</div>}
        {(msg || err) && (
          <div>
            {msg && <div className="text-green-700">{msg}</div>}
            {err && <div className="text-red-700">{err}</div>}
          </div>
        )}

        {/* Einstellungen */}
        <section className="grid gap-2">
          <div className="font-medium">Automatische Sicherung</div>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={cfg.enabled} onChange={(e) => setCfg({ ...cfg, enabled: e.target.checked })} />
            Aktiv {state?.autoDisabledByEnv && <span className="text-amber-700">(per Umgebungsvariable BACKUP_AUTO=off abgeschaltet)</span>}
          </label>
          <div className="flex flex-wrap gap-3 items-center">
            <label>Intervall (Minuten)
              <input type="number" min="5" max="10080" className="border rounded px-2 py-1 ml-2 w-24"
                value={cfg.intervalMinutes} onChange={(e) => setCfg({ ...cfg, intervalMinutes: e.target.value })} />
            </label>
            <label>Aufbewahren (Anzahl)
              <input type="number" min="1" max="30" className="border rounded px-2 py-1 ml-2 w-20"
                value={cfg.keep} onChange={(e) => setCfg({ ...cfg, keep: e.target.value })} />
            </label>
          </div>
          <div className="text-gray-600">
            Nächste automatische Sicherung: {state?.nextRunAt ? fmtDate(state.nextRunAt) : "–"}
            {state?.lastRun && (
              <> · Letzte: {fmtDate(state.lastRun.at)} {state.lastRun.ok ? "✓" : <span className="text-red-700">✗ {state.lastRun.error}</span>}</>
            )}
          </div>
        </section>

        {/* Extern */}
        <section className="grid gap-2">
          <div className="font-medium">Externe Sicherung (SFTP/SSH, Schlüssel-Login)</div>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={cfg.external.enabled} onChange={(e) => setExt("enabled", e.target.checked)} />
            Nach jeder Sicherung zusätzlich extern ablegen
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label>Host<input className="border rounded px-2 py-1 w-full" value={cfg.external.host} onChange={(e) => setExt("host", e.target.value)} placeholder="nas.example.at" /></label>
            <label>Port<input type="number" className="border rounded px-2 py-1 w-full" value={cfg.external.port} onChange={(e) => setExt("port", e.target.value)} /></label>
            <label>Benutzer<input className="border rounded px-2 py-1 w-full" value={cfg.external.user} onChange={(e) => setExt("user", e.target.value)} /></label>
            <label>Anzahl extern behalten<input type="number" min="1" max="100" className="border rounded px-2 py-1 w-full" value={cfg.external.keepRemote} onChange={(e) => setExt("keepRemote", e.target.value)} /></label>
            <label className="col-span-2">Private Schlüsseldatei (Pfad auf dem StabServer)
              <input className="border rounded px-2 py-1 w-full" value={cfg.external.keyFile} onChange={(e) => setExt("keyFile", e.target.value)} placeholder="/home/bfkdo/.ssh/esas_backup" /></label>
            <label className="col-span-2">Zielverzeichnis auf dem externen System
              <input className="border rounded px-2 py-1 w-full" value={cfg.external.remoteDir} onChange={(e) => setExt("remoteDir", e.target.value)} placeholder="/srv/backup/esas" /></label>
          </div>
          <div className="text-gray-600">
            {state?.lastExternal
              ? <>Letzter Upload: {fmtDate(state.lastExternal.at)} {state.lastExternal.ok ? "✓" : <span className="text-red-700">✗ {state.lastExternal.error}</span>}</>
              : "Noch kein externer Upload seit dem Serverstart."}
          </div>
        </section>

        <div className="flex flex-wrap gap-2">
          <button type="button" className="border rounded px-3 py-1" disabled={disabled}
            onClick={() => act(async () => { const r = await call("PUT", "/config", cfg); setCfg(r.config); return r; }, "Einstellungen gespeichert.")}>
            Einstellungen speichern
          </button>
          <button type="button" className="border rounded px-3 py-1" disabled={disabled}
            onClick={() => act(() => call("POST", "/external/test", { external: cfg.external }), "Verbindung zum externen System erfolgreich.")}>
            Verbindung testen
          </button>
          <button type="button" className="border rounded px-3 py-1" disabled={disabled}
            onClick={() => act(() => call("POST", "/run"), (r) => `Sicherung erstellt: ${r.result?.name}${r.result?.external ? (r.result.external.ok ? " (extern ✓)" : ` (extern ✗ ${r.result.external.error})`) : ""}`)}>
            Jetzt sichern
          </button>
        </div>

        {/* Liste */}
        <section className="grid gap-2">
          <div className="font-medium">Vorhandene Sicherungen</div>
          {!state?.backups?.length && <div className="text-gray-600">Noch keine Sicherung vorhanden.</div>}
          {state?.backups?.map((b) => (
            <div key={b.name} className="flex flex-wrap items-center gap-2 border rounded px-2 py-1">
              <div className="grow">
                <div>{fmtDate(b.createdAt)} · {KIND[b.kind] || b.kind} · {fmtSize(b.size)}</div>
                <div className="text-xs text-gray-500">{b.name}</div>
              </div>
              <a className="border rounded px-2 py-1" href={`${API}/download/${encodeURIComponent(b.name)}`}>Download</a>
              {cfg.external.enabled && (
                <button type="button" className="border rounded px-2 py-1" disabled={disabled}
                  onClick={() => act(() => call("POST", "/external/send", { name: b.name }), "Extern abgelegt.")}>Extern senden</button>
              )}
              <button type="button" className="border rounded px-2 py-1 text-red-700" disabled={disabled}
                onClick={() => {
                  if (!window.confirm(
                    `Rücksicherung aus ${fmtDate(b.createdAt)} durchführen?\n\n` +
                    "Alle in der Sicherung enthaltenen Dateien (Protokoll, Einsatzboard, Aufgaben, Rollen, Konfiguration, Uploads) werden auf diesen Stand zurückgesetzt.\n" +
                    "Dateien, die in der Sicherung nicht vorhanden sind (z. B. später hochgeladene Anhänge), bleiben unverändert erhalten.\n" +
                    "Vorher wird automatisch eine Sicherung des aktuellen Stands angelegt (Typ „vor Rücksicherung“).\n\n" +
                    "Während der Rücksicherung (wenige Sekunden) werden Speichervorgänge abgewiesen. Eine laufende Simulation/den Chatbot-Worker vorher anhalten.\n\n" +
                    "Fortfahren?")) return;
                  act(() => call("POST", "/restore", { name: b.name, confirm: true }),
                    (r) => `Rücksicherung abgeschlossen (${r.restored} Dateien). Stand davor: ${r.safetyBackup}. Bitte Seiten neu laden.`);
                }}>Wiederherstellen</button>
            </div>
          ))}
        </section>
      </div>
    </details>
  );
}
