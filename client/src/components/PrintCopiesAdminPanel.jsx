// client/src/components/PrintCopiesAdminPanel.jsx
// Adminpanel: Druckanzahl beim Protokolldruck der Meldestelle (Mehrkopien-Druck).
//   - automatisch: je Empfänger ein Blatt + 1 Archivkopie (bisheriges Verhalten)
//   - fix: immer genau N Blätter (Empfängerblätter, ggf. leere Exemplare, Archivkopie zuletzt)
import React, { useEffect, useState } from "react";
import { AdminSection, useAdminSave } from "./admin/AdminSave.jsx";

const API = "/api/admin/print-copies";

async function call(method, body) {
  const r = await fetch(API, {
    method,
    credentials: "include",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data?.ok === false) throw new Error(data?.error || r.statusText || "Fehler");
  return data;
}

export default function PrintCopiesAdminPanel({ locked = false }) {
  const [cfg, setCfg] = useState(null);
  const [limits, setLimits] = useState({ min: 1, max: 20 });
  const [version, setVersion] = useState(0);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const apply = (d) => {
    setCfg(d.config);
    if (d.limits) setLimits(d.limits);
    setVersion((v) => v + 1);
  };
  useEffect(() => { call("GET").then(apply).catch((e) => setErr(e.message)); }, []);

  useAdminSave("printcopies", {
    label: "Druckanzahl", value: cfg ?? undefined, setValue: setCfg, baseKey: `v${version}`, enabled: !!cfg,
    save: async () => {
      setErr(""); setMsg("");
      apply(await call("PUT", cfg));
      setMsg("Gespeichert – gilt ab dem nächsten Druck.");
    },
  });

  return (
    <AdminSection helpId="printcopies" title="Druckanzahl (Protokolldruck Meldestelle)" description="Legt fest, wie viele Druckexemplare beim Protokolldruck der Meldestelle je Vorgang vorgesehen sind.">
      {!cfg ? (
        <div className="text-sm text-gray-500">{err || "Lade …"}</div>
      ) : (
        <div className="grid gap-3 text-sm">
          <label className="flex items-start gap-2">
            <input data-help="printcopies.auto" type="radio" name="printcopies-mode" className="mt-1" checked={cfg.mode === "auto"} disabled={locked}
              onChange={() => setCfg((c) => ({ ...c, mode: "auto" }))} />
            <span>
              <span className="font-medium">Automatisch ermitteln</span>
              <span className="block text-xs text-gray-500">Je Empfänger („ergeht an“ und sonstiger Empfänger) ein Blatt + 1 Archivkopie.</span>
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input data-help="printcopies.fixed" type="radio" name="printcopies-mode" className="mt-1" checked={cfg.mode === "fixed"} disabled={locked}
              onChange={() => setCfg((c) => ({ ...c, mode: "fixed" }))} />
            <span>
              <span className="font-medium">Fix definiert</span>
              <span className="block text-xs text-gray-500">
                Immer genau diese Anzahl Blätter, Aufbau wie bisher: Empfängerblätter, bei Bedarf leere Exemplare, die Archivkopie zuletzt.
                Bei mehr Empfängern als Exemplaren entfallen die überzähligen Empfängerblätter (alle Empfänger stehen weiterhin auf jedem Blatt).
              </span>
            </span>
          </label>
          <label className="flex items-center gap-2 pl-6">
            Anzahl Exemplare
            <input data-help="printcopies.count" type="number" className="w-20 rounded border px-2 py-1" min={limits.min} max={limits.max}
              value={cfg.fixedCopies} disabled={locked || cfg.mode !== "fixed"}
              onChange={(e) => setCfg((c) => ({ ...c, fixedCopies: e.target.value === "" ? "" : Number(e.target.value) }))} />
            <span className="text-xs text-gray-500">({limits.min}–{limits.max})</span>
          </label>
          <div className="text-xs text-gray-500">Gilt für den Mehrkopien-Druck der Meldestelle (auch erneutes Drucken). Der Auto-Druck (Protokollübersicht) und der Einzeldruck (1 Kopie) anderer Rollen bleiben unverändert.</div>
          {msg && <div className="text-emerald-700">{msg}</div>}
          {err && <div className="text-red-700">{err}</div>}
        </div>
      )}
    </AdminSection>
  );
}
