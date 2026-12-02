// client/src/components/IncidentWeather.jsx
// Wetter an der Einsatzstelle (GeoSphere Austria) im Einsatz-Dialog.
// Holt /api/weather/at?lat=&lon= (Rasterwerte am nächsten Punkt + Warnungen der Gemeinde).
// Eigenständige Komponente; ohne Koordinaten oder ohne Wetterdienst wird nichts bzw. ein kurzer Hinweis angezeigt.
import React, { useEffect, useState } from "react";

// Anzeige-Reihenfolge; Bezeichnungen/Einheiten kommen vom Server (meta = VALUE_META)
const GROUPS = [
  ["Aktuell", ["temp", "wind", "precip1h", "precip24h"]],
  ["Nächste 3 h", ["precip3h", "gust3h"]],
  ["Nächste 48 h", ["precip48h", "snow48h", "gust48h", "tempMin48h", "tempMax48h", "snowLimitMin48h"]],
];
const LEVEL_CLS = {
  1: "bg-yellow-100 text-yellow-900 border-yellow-300",
  2: "bg-orange-100 text-orange-900 border-orange-300",
  3: "bg-red-100 text-red-900 border-red-300",
};
const fmt = (iso) => {
  if (!iso) return "–";
  try { return new Date(iso).toLocaleString("de-AT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); }
  catch { return iso; }
};
// Kurzbezeichnung: Zusatz in Klammern (Quelle) weglassen, steht in der Gruppe
const short = (label = "") => label.replace(/\s*\(.*?\)\s*/g, " ").replace(/\s+(letzte|nächste)\s+\d+\s*h/i, "").trim();

export default function IncidentWeather({ lat, lng }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState(false);
  const hasCoords = Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) && lat !== null && lng !== null && lat !== "" && lng !== "";

  useEffect(() => {
    if (!hasCoords) return undefined;
    let cancelled = false;
    setErr("");
    setData(null); // neuer Ort: alte Werte/Warnungen nicht weiter anzeigen
    fetch(`/api/weather/at?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}`, { credentials: "include", cache: "no-store" })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (r.status === 503) throw new Error("Wetterdaten noch nicht geladen");
        if (!r.ok || j.ok === false) throw new Error(j.error || `Fehler ${r.status}`);
        return j;
      })
      .then((j) => { if (!cancelled) setData(j); })
      .catch((e) => { if (!cancelled) setErr(e.message); });
    return () => { cancelled = true; };
  }, [lat, lng, hasCoords]);

  if (!hasCoords) return null;

  const warnings = (data?.gemeinde?.warnings || []).filter((w) => !w.end || new Date(w.end) >= new Date());
  const v = data?.values || {};
  const meta = data?.meta || {};
  const has = (k) => v[k] !== null && v[k] !== undefined;

  return (
    <div className="py-2">
      <button type="button" className="flex w-full items-center justify-between text-left text-gray-600" onClick={() => setOpen((o) => !o)}>
        <span>Wetter an der Einsatzstelle{data?.gemeinde?.name ? ` · ${data.gemeinde.name}` : ""}</span>
        <span className="flex items-center gap-2">
          {warnings.length > 0 && (
            <span className={`rounded border px-1.5 py-0.5 text-xs font-medium ${LEVEL_CLS[Math.max(...warnings.map((w) => w.level || 1))] || LEVEL_CLS[1]}`}>
              {warnings.length} Warnung{warnings.length > 1 ? "en" : ""}
            </span>
          )}
          {!open && has("temp") && <span className="text-xs text-gray-500">{v.temp} °C</span>}
          <span className="text-xs text-gray-400">{open ? "▲" : "▼"}</span>
        </span>
      </button>

      {open && (
        <div className="mt-2 grid gap-2 text-sm">
          {err && <div className="text-xs text-gray-500">{err}</div>}
          {data && data.inside === false && <div className="text-xs text-gray-500">Einsatzstelle liegt außerhalb des Wetter-Gebiets (Admin-Panel → Wetter-Gebiet).</div>}
          {warnings.map((w, i) => (
            <div key={i} className={`rounded border px-2 py-1 text-xs ${LEVEL_CLS[w.level] || LEVEL_CLS[1]}`}>
              <strong>{w.typeName} – Stufe {w.levelName}</strong> · {fmt(w.start)}–{fmt(w.end)}
              {w.text && <div className="mt-0.5">{w.text}</div>}
            </div>
          ))}
          {data?.inside && (
            <div className="grid gap-1 sm:grid-cols-3">
              {GROUPS.map(([title, keys]) => (
                <div key={title} className="rounded border px-2 py-1">
                  <div className="text-xs font-semibold text-gray-600">{title}</div>
                  {keys.filter(has).map((k) => (
                    <div key={k} className="flex justify-between gap-2 text-xs">
                      <span className="text-gray-600">{short(meta[k]?.label) || k}</span>
                      <span className="font-medium tabular-nums">{v[k]} {meta[k]?.unit || ""}</span>
                    </div>
                  ))}
                  {!keys.some(has) && <div className="text-xs text-gray-400">keine Daten</div>}
                </div>
              ))}
            </div>
          )}
          {data && (
            <div className="text-[11px] text-gray-400">
              Stand: gemessen {fmt(data.sources?.measured?.until || data.sources?.measured?.updatedAt)}, Nowcast {fmt(data.sources?.nowcast?.referenceTime)},
              Prognose {fmt(data.sources?.forecast?.referenceTime)} · {data.attribution || "Datenquelle: GeoSphere Austria (CC BY 4.0)"}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
