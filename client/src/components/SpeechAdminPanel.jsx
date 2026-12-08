// client/src/components/SpeechAdminPanel.jsx
// Adminpanel: Spracheingabe – Whisper-Dienst (an/aus, Modell, Threads), Browser-Erkennung
// und Freigabe je Rolle.
import React, { useCallback, useEffect, useState } from "react";
import { AdminSection, useAdminSave } from "./admin/AdminSave.jsx";

const API = "/api/admin/speech";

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

const STATUS = {
  stopped: ["gestoppt", "text-gray-600"],
  starting: ["startet …", "text-amber-700"],
  running: ["läuft", "text-green-700"],
  error: ["Fehler", "text-red-700"],
};
// Kurzbeschreibung für die Auswahlliste (nur Anzeige; gewählt werden kann jedes installierte Modell)
const modelHint = (name) => {
  if (/\.en(-|$)/.test(name)) return "nur Englisch";
  const q = /-q[58]_[01]$/.test(name) ? ", quantisiert (schneller)" : "";
  if (name.startsWith("tiny")) return `sehr schnell, ungenau${q}`;
  if (name.startsWith("base")) return `schnell, einfach${q}`;
  if (name.startsWith("small")) return `ausgewogen – empfohlen${q}`;
  if (name.startsWith("medium")) return `genauer, ca. 2–3× langsamer${q}`;
  if (name.startsWith("large-v3-turbo")) return `sehr genau, langsam${q}`;
  if (name.startsWith("large")) return `am genauesten, sehr langsam${q}`;
  return "";
};

export default function SpeechAdminPanel({ locked = false }) {
  const [state, setState] = useState(null);
  const [cfg, setCfg] = useState(null);
  const [roles, setRoles] = useState([]);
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

  useEffect(() => {
    load();
    const t = setInterval(load, 10000);
    fetch("/api/user/roles", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : { roles: [] }))
      .then((d) => setRoles((d.roles || []).map((x) => ({ id: x.id, label: x.label || x.id }))))
      .catch(() => {});
    return () => clearInterval(t);
  }, [load]);

  // Speichern/Abbrechen über die Leiste des Admin-Bereichs (ein Knopf je Bereich)
  useAdminSave("speech", {
    label: "Spracheingabe", value: cfg ?? undefined, setValue: setCfg, baseKey: cfg ? "loaded" : "loading", enabled: !!cfg,
    save: async () => {
      setErr(""); setMsg("");
      const r = await call("PUT", "/config", cfg);
      if (r?.config) setCfg(r.config);
      setState(r);
    },
  });

  if (!cfg) {
    return (
      <AdminSection helpId="speech" title="Spracheingabe" description="Legt fest, ob unterstützte Eingabefelder Sprache per Browser oder Whisper in Text umwandeln.">
        <div className="text-sm text-gray-500">{err || "Lade …"}</div>
      </AdminSection>
    );
  }

  const st = state?.status;
  const [stLabel, stCls] = STATUS[st?.status] || STATUS.stopped;
  const setW = (k, v) => setCfg((c) => ({ ...c, whisper: { ...c.whisper, [k]: v } }));
  const setB = (k, v) => setCfg((c) => ({ ...c, browser: { ...c.browser, [k]: v } }));
  const setRole = (id, k, v) => setCfg((c) => {
    const cur = c.roles?.[id] || { browser: false, whisper: false, files: false };
    return { ...c, roles: { ...c.roles, [id]: { ...cur, [k]: v } } };
  });

  const act = async (fn, okMsg) => {
    setErr(""); setMsg(""); setBusy(true);
    try { const r = await fn(); if (r?.config) setCfg(r.config); if (r) setState(r); setMsg(typeof okMsg === "function" ? okMsg(r) : okMsg); }
    catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };

  const restart = () => act(() => call("POST", "/restart"), "Whisper-Dienst neu gestartet.");

  // Auswahl nur aus den am Server installierten Modellen (models/ggml-*.bin)
  const models = st?.installed?.models || [];
  const modelInstalled = models.some((m) => m.name === cfg.whisper.model);
  const missing = st && (!st.installed?.binary || !modelInstalled);
  const setF = (k, v) => setCfg((c) => ({ ...c, files: { ...c.files, [k]: v } }));

  return (
    <AdminSection helpId="speech" title="Spracheingabe (Browser lokal / Whisper)" description="Wählt die Erkennung für Diktate und Audiodateien in EINFO und legt Sprache, Whisper-Modell und Aufnahmelimits fest.">
      <div className="grid gap-4 text-sm">
        {/* Whisper-Dienst */}
        <section className="grid gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 font-medium">
              <input data-help="speech.whisperEnabled" type="checkbox" checked={!!cfg.whisper.enabled} disabled={locked || busy}
                onChange={(e) => setW("enabled", e.target.checked)} />
              Whisper-Dienst aktiv
            </label>
            <span>Status: <b className={stCls}>{stLabel}</b>
              {st?.pid ? <span className="text-gray-500"> (PID {st.pid})</span> : null}
              {st?.queue ? <span className="text-gray-500"> · Warteschlange {st.queue.running}/{st.queue.waiting}</span> : null}
            </span>
            <button data-help="speech.restart" className="border rounded px-2 py-0.5" onClick={restart} disabled={locked || busy || !cfg.whisper.enabled}>Neu starten</button>
          </div>
          {st?.lastError && st.status !== "running" && <div className="text-red-700">{st.lastError}</div>}
          {missing && (
            <div className="text-amber-800 bg-amber-50 border border-amber-300 rounded px-2 py-1">
              Whisper ist auf diesem Server nicht (vollständig) installiert
              ({!st.installed.binary ? "Programm fehlt" : "Modell „" + cfg.whisper.model + "“ fehlt"}).
              Installation: <code>sudo bash script/install_whisper.sh {st.installed?.binary ? `--nur-modell ${cfg.whisper.model}` : "--alle-modelle"}</code>
              {models.length > 0 && !modelInstalled && <> – oder oben ein installiertes Modell wählen.</>}
            </div>
          )}
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <label className="grid gap-1">Modell (installiert am Server)
              <select data-help="speech.model" className="border rounded px-2 py-1" value={cfg.whisper.model} disabled={locked || !models.length}
                onChange={(e) => setW("model", e.target.value)}>
                {!modelInstalled && <option value={cfg.whisper.model}>{cfg.whisper.model} – nicht installiert</option>}
                {models.map((m) => (
                  <option key={m.name} value={m.name}>
                    {m.name} ({m.mb >= 1024 ? `${(m.mb / 1024).toFixed(1)} GB` : `${m.mb} MB`}{modelHint(m.name) ? `, ${modelHint(m.name)}` : ""})
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1">Threads (CPU)
              <input data-help="speech.threads" type="number" min={1} max={32} className="border rounded px-2 py-1" value={cfg.whisper.threads} disabled={locked}
                onChange={(e) => setW("threads", Number(e.target.value))} />
            </label>
            <label className="grid gap-1">Sprache
              <input data-help="speech.language" className="border rounded px-2 py-1" value={cfg.whisper.language} disabled={locked}
                onChange={(e) => setW("language", e.target.value)} placeholder="de" />
            </label>
            <label className="grid gap-1">Max. Aufnahme (s)
              <input data-help="speech.maxSeconds" type="number" min={5} max={300} className="border rounded px-2 py-1" value={cfg.whisper.maxSeconds} disabled={locked}
                onChange={(e) => setW("maxSeconds", Number(e.target.value))} />
            </label>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex items-center gap-2">
              <input data-help="speech.live" type="checkbox" checked={cfg.whisper.live !== false} disabled={locked}
                onChange={(e) => setW("live", e.target.checked)} />
              Live-Diktat (Text erscheint satzweise schon beim Sprechen)
            </label>
            <label className="grid gap-1">Pause bis Block (ms)
              <input data-help="speech.liveSilenceMs" type="number" min={300} max={3000} step={100} className="border rounded px-2 py-1 w-28"
                value={cfg.whisper.liveSilenceMs ?? 700} disabled={locked || cfg.whisper.live === false}
                onChange={(e) => setW("liveSilenceMs", Number(e.target.value))} />
            </label>
            <label className="grid gap-1">Max. Blocklänge (s)
              <input data-help="speech.liveMaxSeconds" type="number" min={5} max={30} className="border rounded px-2 py-1 w-24"
                value={cfg.whisper.liveMaxSeconds ?? 15} disabled={locked || cfg.whisper.live === false}
                onChange={(e) => setW("liveMaxSeconds", Number(e.target.value))} />
            </label>
          </div>
          <label className="grid gap-1">Fachbegriffe (Anfangs-Prompt, optional – Ortsnamen, Fahrzeugkürzel)
            <textarea data-help="speech.prompt" rows={2} className="border rounded px-2 py-1" value={cfg.whisper.prompt} disabled={locked} maxLength={500}
              onChange={(e) => setW("prompt", e.target.value)}
              placeholder="z. B. Feldkirchen, Tiebel, Tiebelbrücke, TLF, KDOF, Einsatzabschnitt" />
          </label>
          <div className="text-xs text-gray-500">
            Der Dienst läuft mit niedriger Priorität auf dem Server und verarbeitet immer nur eine Aufnahme gleichzeitig;
            weitere warten (max. {cfg.whisper.maxQueue}). Audio wird nicht gespeichert.
            Änderungen an Modell, Threads oder Sprache starten den Dienst neu.
          </div>
        </section>

        {/* Audiodateien */}
        <section className="grid gap-2">
          <div className="font-medium">Audiodateien (Funk-Mitschnitte, Sprachmemos → Text zum Übernehmen)</div>
          {st && !st.ffmpeg && (
            <div className="text-amber-800 bg-amber-50 border border-amber-300 rounded px-2 py-1">
              ffmpeg fehlt auf dem Server – ohne ffmpeg sind Audiodateien nicht möglich. Installation: <code>sudo apt-get install -y ffmpeg</code>
            </div>
          )}
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2">Max. Dateigröße (MB)
              <input data-help="speech.filesMaxMB" type="number" min={1} max={200} className="border rounded px-2 py-1 w-24" value={cfg.files.maxMB} disabled={locked}
                onChange={(e) => setF("maxMB", Number(e.target.value))} />
            </label>
            <label className="flex items-center gap-2">Max. Dauer (Minuten)
              <input data-help="speech.filesMaxMinutes" type="number" min={1} max={120} className="border rounded px-2 py-1 w-24" value={cfg.files.maxMinutes} disabled={locked}
                onChange={(e) => setF("maxMinutes", Number(e.target.value))} />
            </label>
          </div>
          <div className="text-xs text-gray-500">
            Die Datei wird im Hintergrund in Abschnitten erkannt (Diktate haben Vorrang) und danach sofort gelöscht.
            Nur der Text wird angezeigt und kann ins Protokoll übernommen werden. Je Benutzer läuft eine Datei gleichzeitig.
            Das Limit für Uploads in nginx (<code>client_max_body_size</code>) muss mindestens so groß sein.
          </div>
        </section>

        {/* Browser */}
        <section className="grid gap-2">
          <div className="font-medium">Browser-Erkennung</div>
          <label className="flex items-center gap-2">
            <input data-help="speech.requireLocal" type="checkbox" checked={cfg.browser.requireLocal} disabled={locked}
              onChange={(e) => setB("requireLocal", e.target.checked)} />
            Nur lokale Erkennung im Browser erlauben (empfohlen – kein Audio an Dritte; Chrome/Edge ab 139)
          </label>
          <label className="flex items-center gap-2">Sprache
            <input data-help="speech.browserLang" className="border rounded px-2 py-1 w-28" value={cfg.browser.lang} disabled={locked}
              onChange={(e) => setB("lang", e.target.value)} placeholder="de-DE" />
          </label>
          <label className="flex items-center gap-2">Bevorzugter Weg (bei Rollen mit beiden)
            <select data-help="speech.preferred" className="border rounded px-2 py-1" value={cfg.preferred} disabled={locked}
              onChange={(e) => setCfg((c) => ({ ...c, preferred: e.target.value }))}>
              <option value="browser">Browser (lokal), sonst Whisper</option>
              <option value="whisper">Whisper, sonst Browser</option>
            </select>
          </label>
        </section>

        {/* Rollen */}
        <section className="grid gap-2">
          <div className="font-medium">Freigabe je Rolle</div>
          <table className="text-sm border-collapse w-full max-w-xl">
            <thead><tr className="text-left border-b"><th className="py-1 pr-3">Rolle</th><th className="pr-3">Browser (lokal)</th><th className="pr-3">Whisper</th><th>Audiodateien</th></tr></thead>
            <tbody>
              {roles.map((r) => (
                <tr key={r.id} className="border-b last:border-0">
                  <td className="py-1 pr-3">{r.label}{r.label !== r.id ? <span className="text-gray-500"> ({r.id})</span> : null}</td>
                  <td><input data-help="speech.roleBrowser" type="checkbox" disabled={locked} checked={!!cfg.roles?.[r.id]?.browser} onChange={(e) => setRole(r.id, "browser", e.target.checked)} /></td>
                  <td><input data-help="speech.roleWhisper" type="checkbox" disabled={locked} checked={!!cfg.roles?.[r.id]?.whisper} onChange={(e) => setRole(r.id, "whisper", e.target.checked)} /></td>
                  <td><input data-help="speech.roleFiles" type="checkbox" disabled={locked} checked={!!cfg.roles?.[r.id]?.files} onChange={(e) => setRole(r.id, "files", e.target.checked)} /></td>
                </tr>
              ))}
              {!roles.length && <tr><td colSpan={4} className="py-1 text-gray-500">Keine Rollen gefunden.</td></tr>}
            </tbody>
          </table>
          <div className="text-xs text-gray-500">
            Das Mikrofon erscheint im Protokoll-Feld „Information/Auftrag“ nur bei freigegebenen Rollen.
            Whisper wirkt erst, wenn der Dienst aktiv ist; die Aufnahme braucht HTTPS (oder localhost).
          </div>
        </section>

        <div className="flex items-center gap-3">
          {busy && <span className="text-gray-500">…</span>}
          {msg && <span className="text-green-700">{msg}</span>}
          {(err || state?.startError) && <span className="text-red-700">{err || state.startError}</span>}
        </div>
      </div>
    </AdminSection>
  );
}
