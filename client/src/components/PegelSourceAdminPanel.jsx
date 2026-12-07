// client/src/components/PegelSourceAdminPanel.jsx
// Adminpanel (Karte & Geodaten): Pegel – aktive Datenquelle(n) wählen (Land Kärnten Flüsse/Seen,
// eHYD-WFS oder eigene Quellen aus Config-Modul pegel). Umschalten wirkt sofort ohne Neustart.
import React, { useEffect, useState } from "react";
import { AdminSection, useAdminSave } from "./admin/AdminSave.jsx";

const API = "/api/pegel/admin/source";

async function call(url, method = "GET", body) {
  const r = await fetch(url, {
    method, credentials: "include",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data?.ok === false) throw new Error(data?.error || r.statusText || "Fehler");
  return data;
}

const fmt = (iso) => {
  if (!iso) return "–";
  try { return new Date(iso).toLocaleString("de-AT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); }
  catch { return iso; }
};

export default function PegelSourceAdminPanel({ locked = false }) {
  const [info, setInfo] = useState(null);
  const [draft, setDraft] = useState(null);
  const [version, setVersion] = useState(0);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const apply = (d) => { setInfo(d); setDraft([...(d.source || [])].sort()); setVersion((v) => v + 1); };
  const load = () => call(API).then(apply).catch((e) => setErr(e.message));
  useEffect(() => { load(); window.addEventListener("einfo-pegel-settings-changed",load); return ()=>window.removeEventListener("einfo-pegel-settings-changed",load); }, []);

  useAdminSave("pegelsource", {
    label: "Pegel-Quelle", value: draft ?? undefined, setValue: setDraft, baseKey: `v${version}`,
    enabled: !!draft,
    save: async () => {
      setErr(""); setMsg("");
      if (!draft.length) { const e = new Error("Mindestens eine Quelle wählen"); setErr(e.message); throw e; }
      try { apply(await call(API, "PUT", { source: draft })); setMsg("Gespeichert – Pegel wurden neu geladen."); }
      catch (e) { setErr(e.message); throw e; }
    },
  });

  const reset = async () => {
    setErr(""); setMsg("");
    try { apply(await call(API, "PUT", { reset: true })); setMsg("Standardquelle wiederhergestellt."); }
    catch (e) { setErr(e.message); }
  };

  if (!info || !draft) {
    return <AdminSection helpId="pegelsource" title="Pegel – Datenquelle" description="Wählt die Quellen, aus denen EINFO die angezeigten Fluss- und Seepegel abruft."><div className="text-sm text-gray-500">{err || "Lade …"}</div></AdminSection>;
  }
  const toggle = (name, on) => setDraft((d) => (on ? [...new Set([...d, name])] : d.filter((x) => x !== name)).sort());

  return (
    <AdminSection helpId="pegelsource"
      title="Pegel – Datenquelle"
      description="Woher die Pegelstände kommen. Mehrere Quellen können gleichzeitig aktiv sein (z. B. Flüsse und Seen). Weitere Quellen lassen sich im Abschnitt „Pegel – Einstellungen“ ergänzen und erscheinen dann hier."
    >
      <div className="grid gap-2 text-sm">
        {info.available.map((s) => {
          const st = info.status?.[s.name];
          return (
            <label key={s.name} className="flex items-start gap-2">
              <input data-help="pegelsource.toggle" type="checkbox" className="mt-1" disabled={locked || !!s.error}
                checked={draft.includes(s.name)} onChange={(e) => toggle(s.name, e.target.checked)} />
              <span>
                <span className="font-medium">{s.label}</span>
                <span className="ml-2 text-xs text-gray-500">({s.name}, {s.type})</span>
                <div className="text-xs text-gray-500 break-all">{s.url}</div>
                {s.error && <div className="text-xs text-red-700">Konfigurationsfehler: {s.error}</div>}
                {st && (
                  <div className={`text-xs ${st.error ? "text-red-700" : "text-gray-600"}`}>
                    {st.updatedAt ? `Stand ${fmt(st.updatedAt)} · ${st.count ?? 0} Pegel im Gebiet` : "noch kein Stand"}
                    {st.error ? ` · Fehler: ${st.error}` : ""}
                  </div>
                )}
              </span>
            </label>
          );
        })}
        <div className="flex items-center gap-3 text-xs text-gray-500">
          <span>Gespeichert in {info.configFile}.</span>
          <button data-help="pegelsource.reset" type="button" className="underline" disabled={locked} onClick={reset}>auf Standard zurücksetzen</button>
        </div>
        {info.configError && <div className="text-red-700">{info.configError}</div>}
        {msg && <div className="text-emerald-700">{msg}</div>}
        {err && <div className="text-red-700">{err}</div>}
      </div>
    </AdminSection>
  );
}
