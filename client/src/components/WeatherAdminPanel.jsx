// client/src/components/WeatherAdminPanel.jsx
// Adminpanel (Karte & Geodaten): Gebiet für das Wetter (GeoSphere Austria) festlegen.
//   - über Gemeinden (PostGIS einfo.municipalities): Raster nur über den Gemeinden + Rand, Warnungen nur für diese Gemeinden
//   - oder als Rechteck [West, Süd, Ost, Nord] (ohne PostGIS möglich)
// Gespeichert in Config-Datenbank (Modul weather) (Abschnitt "area"); der Wetterdienst lädt danach sofort neu.
import React, { useEffect, useMemo, useState } from "react";
import { AdminSection, useAdminSave } from "./admin/AdminSave.jsx";

const API = "/api/weather/admin/area";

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

// Anzahl Rasterpunkte wie im Server (weatherGrid.makeGrid) – nur zur Vorschau
function gridCount(bbox, km) {
  const [w, s, e, n] = (bbox || []).map(Number);
  const k = Number(km);
  if (![w, s, e, n, k].every(Number.isFinite) || !(w < e && s < n) || k <= 0) return null;
  const dLat = k / 111.32;
  const dLon = k / (111.32 * Math.cos((((s + n) / 2) * Math.PI) / 180));
  const rows = Math.max(0, Math.ceil((n - s - dLat / 2) / dLat));
  const cols = Math.max(0, Math.ceil((e - w - dLon / 2) / dLon));
  return rows * cols;
}

const draftFrom = (a) => ({
  mode: a.mode,
  name: a.name,
  gemeinden: a.gemeindenFilter || [],
  marginKm: a.marginKm,
  bbox: (a.bbox || []).map(String),
  gridSpacingKm: a.gridSpacingKm,
});

const BBOX_LABELS = ["West (Länge)", "Süd (Breite)", "Ost (Länge)", "Nord (Breite)"];

export default function WeatherAdminPanel({ locked = false }) {
  const [info, setInfo] = useState(null);
  const [draft, setDraft] = useState(null);
  const [version, setVersion] = useState(0);
  const [filter, setFilter] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = () => call("GET").then((d) => { setInfo(d); setDraft(draftFrom(d.area)); setVersion((v) => v + 1); });
  useEffect(() => { load().catch((e) => setErr(e.message)); }, []);

  const bodyOf = (d) => (d.mode === "gemeinden"
    ? { mode: "gemeinden", name: d.name, gemeinden: d.gemeinden, marginKm: Number(d.marginKm), gridSpacingKm: Number(d.gridSpacingKm) }
    : { mode: "bbox", name: d.name, bbox: d.bbox.map(Number), gridSpacingKm: Number(d.gridSpacingKm) });

  useAdminSave("weatherarea", {
    label: "Wetter-Gebiet", value: draft ?? undefined, setValue: setDraft, baseKey: `v${version}`, enabled: !!draft,
    save: async () => {
      setErr(""); setMsg("");
      await call("PUT", bodyOf(draft));
      await load();
      setMsg("Gespeichert – Wetterdaten werden für das neue Gebiet abgerufen (ca. 1–3 min).");
    },
  });

  const resetToDefault = async () => {
    setErr(""); setMsg("");
    try {
      await call("PUT", { reset: true });
      await load();
      setMsg("Auf Standard zurückgesetzt.");
    } catch (e) { setErr(e.message); }
  };

  const munis = info?.municipalities;
  const shown = useMemo(() => {
    if (!Array.isArray(munis)) return [];
    const f = filter.trim().toLowerCase();
    return f ? munis.filter((n) => n.toLowerCase().includes(f)) : munis;
  }, [munis, filter]);

  if (!draft) {
    return <AdminSection helpId="weatherarea" title="Wetter-Gebiet (GeoSphere Austria)" description="Legt das Gebiet und die Stationen für den Wetterabruf fest, damit EINFO die dazugehörigen regionalen Daten anzeigt."><div className="text-sm text-gray-500">{err || "Lade …"}</div></AdminSection>;
  }

  const set = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const selected = new Set(draft.gemeinden.map((n) => n.toLowerCase()));
  const toggle = (name) => set({
    gemeinden: selected.has(name.toLowerCase())
      ? draft.gemeinden.filter((n) => n.toLowerCase() !== name.toLowerCase())
      : [...draft.gemeinden, name],
  });
  const preview = draft.mode === "bbox" ? gridCount(draft.bbox, draft.gridSpacingKm) : null;
  const tooMany = preview !== null && preview > info.limits.maxGridPoints;
  const noPostgis = !Array.isArray(munis);

  return (
    <AdminSection helpId="weatherarea" title="Wetter-Gebiet (GeoSphere Austria)" description="Legt das Gebiet und die Stationen für den Wetterabruf fest, damit EINFO die dazugehörigen regionalen Daten anzeigt.">
      <div className="grid gap-3 text-sm">
        <div className="text-xs text-gray-500">
          Gebiet für Wetter-Raster, Wetterwarnungen und Gebietsniederschlag der Gewässer (Lagekarte und KI).
          Aktuell: <strong>{info.area.name}</strong> · {info.area.gridPoints} Rasterpunkte à {info.area.gridSpacingKm} km
          {info.area.gemeindenFilter.length ? ` · ${info.area.gemeindenFilter.length} Gemeinden` : " · alle Gemeinden im Rechteck"}
          {info.custom ? "" : " (Standard)"}
        </div>

        <label className="flex items-center gap-2">
          <span className="w-40">Bezeichnung</span>
          <input data-help="weatherarea.name" type="text" className="flex-1 max-w-md rounded border px-2 py-1" maxLength={80} value={draft.name} disabled={locked}
            onChange={(e) => set({ name: e.target.value })} placeholder="z. B. Bezirk Feldkirchen" />
        </label>

        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-2">
            <input data-help="weatherarea.modeGemeinden" type="radio" name="weather-area-mode" checked={draft.mode === "gemeinden"} disabled={locked || noPostgis}
              onChange={() => set({ mode: "gemeinden" })} />
            <span>Über Gemeinden{noPostgis && <span className="text-xs text-gray-500"> (Gemeindegrenzen aus PostGIS nicht verfügbar)</span>}</span>
          </label>
          <label className="flex items-center gap-2">
            <input data-help="weatherarea.modeBbox" type="radio" name="weather-area-mode" checked={draft.mode === "bbox"} disabled={locked}
              onChange={() => set({ mode: "bbox" })} />
            <span>Rechteck (Koordinaten)</span>
          </label>
        </div>

        {draft.mode === "gemeinden" && !noPostgis && (
          <div className="grid gap-2 pl-6">
            <div className="flex flex-wrap items-center gap-3">
              <input data-help="weatherarea.filter" type="search" className="rounded border px-2 py-1 w-64" placeholder="Gemeinde suchen …" value={filter}
                onChange={(e) => setFilter(e.target.value)} />
              <span className="text-xs text-gray-600">{draft.gemeinden.length} gewählt</span>
              {draft.gemeinden.length > 0 && (
                <button data-help="weatherarea.clear" type="button" className="text-xs underline text-gray-600" disabled={locked} onClick={() => set({ gemeinden: [] })}>Auswahl leeren</button>
              )}
            </div>
            {draft.gemeinden.length > 0 && (
              <div className="text-xs text-gray-700">{[...draft.gemeinden].sort((a, b) => a.localeCompare(b, "de")).join(", ")}</div>
            )}
            <div className="max-h-56 overflow-y-auto rounded border p-2 grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
              {shown.map((name) => (
                <label key={name} className="flex items-center gap-2">
                  <input data-help="weatherarea.gemeinde" type="checkbox" checked={selected.has(name.toLowerCase())} disabled={locked} onChange={() => toggle(name)} />
                  <span>{name}</span>
                </label>
              ))}
              {!shown.length && <span className="text-xs text-gray-500">Keine Gemeinde gefunden.</span>}
            </div>
            <label className="flex items-center gap-2">
              <span className="w-40">Rand um die Gemeinden</span>
              <input data-help="weatherarea.margin" type="number" className="w-20 rounded border px-2 py-1" min={info.limits.marginKm[0]} max={info.limits.marginKm[1]} step="0.5"
                value={draft.marginKm} disabled={locked} onChange={(e) => set({ marginKm: e.target.value })} />
              <span className="text-xs text-gray-500">km – Raster und Einzugsgebiete reichen so weit über die Gemeindegrenzen; Warnungen nur für die gewählten Gemeinden</span>
            </label>
          </div>
        )}

        {draft.mode === "bbox" && (
          <div className="grid gap-2 pl-6">
            <div className="flex flex-wrap gap-3">
              {BBOX_LABELS.map((label, i) => (
                <label key={label} className="flex flex-col text-xs text-gray-600">
                  {label}
                  <input data-help="weatherarea.bbox" type="number" step="0.01" className="w-28 rounded border px-2 py-1 text-sm text-gray-900" value={draft.bbox[i] ?? ""} disabled={locked}
                    onChange={(e) => set({ bbox: draft.bbox.map((v, j) => (j === i ? e.target.value : v)) })} />
                </label>
              ))}
            </div>
            <div className="text-xs text-gray-500">
              Grad (WGS84). Abgedeckt sind Länge {info.limits.coverage.west}–{info.limits.coverage.east}, Breite {info.limits.coverage.south}–{info.limits.coverage.north}.
              Warnungen gelten für alle Gemeinden, die überwiegend im Rechteck liegen.
            </div>
          </div>
        )}

        <label className="flex items-center gap-2">
          <span className="w-40">Rasterweite</span>
          <input data-help="weatherarea.grid" type="number" className="w-20 rounded border px-2 py-1" min={info.limits.gridSpacingKm[0]} max={info.limits.gridSpacingKm[1]} step="0.5"
            value={draft.gridSpacingKm} disabled={locked} onChange={(e) => set({ gridSpacingKm: e.target.value })} />
          <span className="text-xs text-gray-500">
            km{preview !== null && (draft.mode === "gemeinden"
              ? <> · höchstens {preview} Rasterpunkte (nur Zellen über den Gemeinden + Rand)</>
              : <> · ergibt {preview} Rasterpunkte</>)}
            {tooMany && <span className="text-red-700"> – zu viele (höchstens {info.limits.maxGridPoints})</span>}
            {" "}· feineres Raster = mehr Abrufe bei GeoSphere
          </span>
        </label>

        <div className="flex flex-wrap items-center gap-3">
          <button data-help="weatherarea.reset" type="button" className="rounded border px-3 py-1 text-xs" disabled={locked || !info.custom} onClick={resetToDefault}>
            Auf Standard zurücksetzen ({info.defaults.name})
          </button>
          <span className="text-xs text-gray-500">Gespeichert in {info.configFile}</span>
        </div>
        {info.configError && <div className="text-red-700">{info.configError}</div>}
        {msg && <div className="text-emerald-700">{msg}</div>}
        {err && <div className="text-red-700">{err}</div>}
      </div>
    </AdminSection>
  );
}
