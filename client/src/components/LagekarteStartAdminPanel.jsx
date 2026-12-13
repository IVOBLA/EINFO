// client/src/components/LagekarteStartAdminPanel.jsx
// Adminpanel (Karte & Geodaten): Startansicht der Lagekarte – wohin die Lagekarte beim Öffnen springt
// (Wetter-Gebiet, aktive Einsatzstellen, eigenes Rechteck oder aus). Gespeichert in server/data/conf/lagekarte.json.
import React, { useEffect, useState } from "react";
import { AdminSection, useAdminSave } from "./admin/AdminSave.jsx";

const API = "/api/lagekarte/start/admin";
const MODE_LABEL = {
  area: "Wetter-Gebiet (Admin-Panel → Wetter-Gebiet)",
  incidents: "Aktive Einsatzstellen (ohne Einsätze: Wetter-Gebiet)",
  bbox: "Eigenes Rechteck",
  off: "Aus (Lagekarte wie bisher, ohne Konto am Bodensee)",
};

async function call(method = "GET", body) {
  const r = await fetch(API, {
    method, credentials: "include",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data?.ok === false) throw new Error(data?.error || r.statusText || "Fehler");
  return data;
}

const toDraft = (s) => ({ mode: s.mode, bbox: (s.bbox || ["", "", "", ""]).map((x) => String(x)), maxZoom: String(s.maxZoom), linkMetadata: s.linkMetadata !== false });

export default function LagekarteStartAdminPanel({ locked = false }) {
  const [info, setInfo] = useState(null);
  const [draft, setDraft] = useState(null);
  const [version, setVersion] = useState(0);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const apply = (d) => { setInfo(d); setDraft(toDraft(d.start)); setVersion((v) => v + 1); };
  useEffect(() => { call().then(apply).catch((e) => setErr(e.message)); }, []);

  useAdminSave("lagekartestart", {
    label: "Lagekarte-Startansicht", value: draft ?? undefined, setValue: setDraft, baseKey: `v${version}`,
    enabled: !!draft,
    save: async () => {
      setErr(""); setMsg("");
      // leere Felder sind ungültig (Number("") wäre 0 und ergäbe still ein falsches Rechteck bzw. Zoom 5)
      const toNum = (x) => { const t = String(x ?? "").trim().replace(",", "."); return t === "" ? NaN : Number(t); };
      const start = { mode: draft.mode, maxZoom: toNum(draft.maxZoom), linkMetadata: draft.linkMetadata !== false };
      if (draft.mode !== "off" && !Number.isFinite(start.maxZoom)) { const e = new Error("Zoomstufe angeben (5–19)"); setErr(e.message); throw e; }
      if (draft.mode === "bbox") {
        start.bbox = draft.bbox.map(toNum);
        if (!start.bbox.every(Number.isFinite)) { const e = new Error("Rechteck: alle vier Werte (West, Süd, Ost, Nord) angeben"); setErr(e.message); throw e; }
      }
      if (draft.mode === "off") delete start.maxZoom;
      try { apply(await call("PUT", { start })); setMsg("Gespeichert – gilt beim nächsten Öffnen der Lagekarte."); }
      catch (e) { setErr(e.message); throw e; }
    },
  });

  if (!info || !draft) {
    return <AdminSection helpId="lagekartestart" title="Lagekarte – Startansicht" description="Legt Gebiet und Ansicht fest, die die Lagekarte beim Öffnen ohne bereits gewählte Kartenansicht zeigt."><div className="text-sm text-gray-500">{err || "Lade …"}</div></AdminSection>;
  }
  const set = (k, v) => setDraft((d) => ({ ...d, [k]: v }));
  const p = info.preview || {};

  return (
    <AdminSection helpId="lagekartestart"
      title="Lagekarte – Startansicht"
      description="Wohin die Lagekarte beim Öffnen springt. Hat jemand die Karte schon verschoben oder ein Projekt mit eigener Ansicht geladen, bleibt diese. Im ESAS-Bedienfeld der Lagekarte führt „Zum Einsatzgebiet“ jederzeit zurück."
    >
      <div className="grid gap-2 text-sm">
        {info.modes.map((m) => (
          <label key={m} className="flex items-center gap-2">
            <input data-help="lagekartestart.mode" type="radio" name="lk-start-mode" disabled={locked} checked={draft.mode === m} onChange={() => set("mode", m)} />
            {MODE_LABEL[m] || m}
          </label>
        ))}
        {draft.mode === "bbox" && (
          <div className="flex flex-wrap items-center gap-2 pl-6">
            {["West", "Süd", "Ost", "Nord"].map((l, i) => (
              <label key={l} className="flex items-center gap-1">
                {l}
                <input data-help="lagekartestart.bbox" className="w-24 rounded border px-2 py-0.5" value={draft.bbox[i]} disabled={locked}
                  onChange={(e) => set("bbox", draft.bbox.map((x, j) => (j === i ? e.target.value : x)))} />
              </label>
            ))}
            <span className="text-xs text-gray-500">Grad (WGS84), z. B. 13.8 / 46.6 / 14.3 / 46.92</span>
          </div>
        )}
        {draft.mode !== "off" && (
          <label className="flex items-center gap-2">
            <span className="w-64 text-gray-700">Höchstens heranzoomen bis Stufe</span>
            <input data-help="lagekartestart.maxZoom" type="number" min="5" max="19" className="w-20 rounded border px-2 py-0.5" value={draft.maxZoom} disabled={locked}
              onChange={(e) => set("maxZoom", e.target.value)} />
          </label>
        )}
        <label className="flex items-start gap-2 border-t pt-2">
          <input data-help="lagekartestart.linkMetadata" type="checkbox" disabled={locked} checked={draft.linkMetadata !== false}
            onChange={(e) => set("linkMetadata", e.target.checked)} />
          <span>
            Verknüpfung mit dem Einsatzboard in Lagekarte-Dateien mitspeichern
            <span className="block text-xs text-gray-500">Nur eine zufällige Kennung je verknüpfter Zeichnung, damit sie beim Wiedereinlesen erkannt wird. Die Darstellung in einer fremden Lagekarte hängt nie davon ab; die automatische Sicherung behält die Verknüpfung immer.</span>
          </span>
        </label>
        <div className="rounded border bg-gray-50 p-2 text-xs text-gray-700">
          Derzeit: {p.enabled ? `${p.name} [${(p.bbox || []).join(", ")}]` : "aus"}
        </div>
        <div className="text-xs text-gray-500">Gespeichert in {info.configFile}.</div>
        {info.configError && <div className="text-red-700">{info.configError}</div>}
        {msg && <div className="text-emerald-700">{msg}</div>}
        {err && <div className="text-red-700">{err}</div>}
      </div>
    </AdminSection>
  );
}
