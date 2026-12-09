// client/src/components/ScannerAdminPanel.jsx
// Adminpanel → Eingabe & Sprache → Meldezettel-Scan: Netzwerkscanner (eSCL/AirScan), Passmarken-Druck (optional),
// KI-Handschrifterkennung. Speichern über die Leiste des Bereichs.
import React, { useCallback, useEffect, useState } from "react";
import { AdminSection, useAdminSave } from "./admin/AdminSave.jsx";

async function call(method, path = "", body) {
  const res = await fetch(`/api/admin/scanner${path}`, {
    method, credentials: "include", cache: "no-store",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw new Error(data.error || `Fehler ${res.status}`);
  return data;
}

const TITLE = "Meldezettel-Scan";
const DESCRIPTION = "Liest ausgefüllte Meldezettel per Datei-Upload oder optionalem Netzwerkscanner ein: Leerformulare werden zu neuen Einträgen, gedruckte Meldungen zu Ergänzungen.";

export default function ScannerAdminPanel({ locked = false }) {
  const [cfg, setCfg] = useState(null);
  const [saved, setSaved] = useState(null);
  const [err, setErr] = useState("");
  const [test, setTest] = useState(null);

  const load = useCallback(async () => {
    try { const r = await call("GET"); setCfg(r.config); setSaved(r.config); setErr(""); }
    catch (e) { setErr(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  useAdminSave("scanner", {
    label: TITLE, value: cfg ?? undefined, setValue: setCfg, baseKey: saved ? JSON.stringify(saved) : "loading", enabled: !!cfg,
    save: async () => { const r = await call("PUT", "", cfg); setCfg(r.config); setSaved(r.config); setTest(null); },
  });

  if (!cfg) {
    return (
      <AdminSection helpId="scanner" title={TITLE} description={DESCRIPTION}>
        <div className="text-sm text-gray-500">{err || "Lade …"}</div>
      </AdminSection>
    );
  }

  const setE = (k, v) => setCfg((c) => ({ ...c, escl: { ...c.escl, [k]: v } }));
  const setP = (k, v) => setCfg((c) => ({ ...c, print: { ...c.print, [k]: v } }));
  const urlSaved = !!saved?.escl?.url && saved.escl.url === cfg.escl.url && saved.escl.insecureTls === cfg.escl.insecureTls;

  async function runTest() {
    setTest({ state: "testing" });
    try { setTest({ state: "ok", ...(await call("POST", "/test")) }); }
    catch (e) { setTest({ state: "error", error: e.message }); }
  }

  return (
    <AdminSection helpId="scanner" title={TITLE} description={DESCRIPTION}>
      <div className="mt-3 space-y-4 text-sm">
        <label className="flex items-center gap-2">
          <input data-help="scanner.enabled" type="checkbox" checked={cfg.enabled} disabled={locked}
            onChange={(e) => setCfg((c) => ({ ...c, enabled: e.target.checked }))} />
          Scan-Eingang für die Meldestelle aktivieren (auch ohne Netzwerkscanner)
        </label>

        <fieldset className="border rounded p-3 space-y-2">
          <legend className="px-1 font-medium">Druck mit Passmarken</legend>
          <div className="text-xs text-gray-600">
            Nur Blätter mit Passmarken (dicke schwarze Winkel auf den vier Ecken des Formularrahmens) können
            eingelesen werden; gedruckte Meldungen tragen zusätzlich einen QR-Code, das Leerformular nicht. Das Formular
            bleibt gleich groß. Ohne Häkchen bleibt der Ausdruck wie bisher.
          </div>
          <label className="flex items-center gap-2">
            <input data-help="scanner.printBlank" type="checkbox" checked={cfg.print.blank} disabled={locked}
              onChange={(e) => setP("blank", e.target.checked)} />
            Leerformular (wird beim Einlesen zu einem neuen Eintrag)
          </label>
          <label className="flex items-center gap-2">
            <input data-help="scanner.printEntries" type="checkbox" checked={cfg.print.entries} disabled={locked}
              onChange={(e) => setP("entries", e.target.checked)} />
            Gedruckte Meldungen (handschriftliche Ergänzungen werden der Meldung zugeordnet)
          </label>
        </fieldset>

        <fieldset className="border rounded p-3 space-y-2">
          <legend className="px-1 font-medium">Netzwerkscanner (eSCL / AirScan, optional)</legend>
          <div className="text-xs text-gray-600">Für den manuellen Upload von JPEG-, PNG- oder PDF-Dateien bleibt die Scanner-Adresse leer. Die Handschrifterkennung funktioniert für beide Eingangswege.</div>
          <label className="flex flex-col gap-1">
            Adresse des Scanners
            <input data-help="scanner.url" className="border rounded px-2 py-1 font-mono text-xs" value={cfg.escl.url} disabled={locked}
              maxLength={300} placeholder="http://192.168.x.x" onChange={(e) => setE("url", e.target.value)} />
          </label>
          <label className="flex items-center gap-2">
            <input data-help="scanner.insecureTls" type="checkbox" checked={cfg.escl.insecureTls} disabled={locked}
              onChange={(e) => setE("insecureTls", e.target.checked)} />
            Zertifikat nicht prüfen (nur im eigenen Netz, für Scanner mit selbst signiertem Zertifikat)
          </label>
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2">
              Quelle
              <select data-help="scanner.source" className="border rounded px-2 py-1" value={cfg.escl.source} disabled={locked}
                onChange={(e) => setE("source", e.target.value)}>
                <option value="Feeder">Einzug</option>
                <option value="Platen">Glas</option>
              </select>
            </label>
            <label className="flex items-center gap-2">
              Auflösung
              <select data-help="scanner.resolution" className="border rounded px-2 py-1" value={cfg.escl.resolution} disabled={locked}
                onChange={(e) => setE("resolution", Number(e.target.value))}>
                <option value={200}>200 dpi</option>
                <option value={300}>300 dpi</option>
              </select>
            </label>
            <label className="flex items-center gap-2">
              Farbe
              <select data-help="scanner.colorMode" className="border rounded px-2 py-1" value={cfg.escl.colorMode} disabled={locked}
                onChange={(e) => setE("colorMode", e.target.value)}>
                <option value="Grayscale8">Graustufen</option>
                <option value="RGB24">Farbe</option>
              </select>
            </label>
            <label className="flex items-center gap-2">
              Zeitlimit
              <input data-help="scanner.timeout" type="number" min={30} max={600} className="border rounded px-2 py-1 w-24"
                value={cfg.escl.timeoutSeconds} disabled={locked} onChange={(e) => setE("timeoutSeconds", Number(e.target.value))} /> s
            </label>
          </div>
          <div className="flex items-center gap-3">
            <button data-help="scanner.test" type="button" className="px-3 py-1 border rounded hover:bg-gray-50 disabled:opacity-50"
              onClick={runTest} disabled={!urlSaved || test?.state === "testing"} title={urlSaved ? undefined : "Zuerst speichern"}>
              Verbindung testen
            </button>
            {!urlSaved && cfg.escl.url && <span className="text-xs text-amber-700">Ungespeichert – unten „Speichern“, danach testen.</span>}
          </div>
          {test?.state === "testing" && <div className="text-xs text-gray-600">Prüfe Scanner…</div>}
          {test?.state === "error" && <div className="text-xs text-rose-700">Nicht erreichbar: {test.error}</div>}
          {test?.state === "ok" && (
            <div className="text-xs text-emerald-800 space-y-0.5">
              <div>Erreichbar ({test.durationMs} ms): {test.capabilities.model || "unbekanntes Modell"}</div>
              <div>Einzug: {test.capabilities.feeder ? `ja (${test.capabilities.feeder.resolutions.join("/")} dpi)` : "nein"} · Glas: {test.capabilities.platen ? `ja (${test.capabilities.platen.resolutions.join("/")} dpi)` : "nein"}</div>
              <div>Status: {test.status?.state || test.status?.error || "–"}{test.status?.adfState ? ` · Einzug: ${test.status.adfState}` : ""}</div>
            </div>
          )}
        </fieldset>

        <fieldset className="border rounded p-3 space-y-2">
          <legend className="px-1 font-medium">Handschrift mit KI</legend>
          <label className="flex items-center gap-2">
            <input data-help="scanner.aiEnabled" type="checkbox" checked={cfg.ai.enabled} disabled={locked}
              onChange={(e) => setCfg((c) => ({ ...c, ai: { ...c.ai, enabled: e.target.checked } }))} />
            Handschrift per KI lesen und als Vorschlag anzeigen
          </label>
          <div className="text-xs text-gray-600">
            Modell und Ollama-Server: KI-Modell-Verwaltung → Aufgabe „Scan“. Ohne KI werden die Handschrift-Ausschnitte nur
            zum Abtippen angezeigt.
          </div>
        </fieldset>
        {err && <div className="text-xs text-rose-700">{err}</div>}
      </div>
    </AdminSection>
  );
}
