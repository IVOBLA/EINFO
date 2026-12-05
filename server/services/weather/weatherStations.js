import { regionalFetchSignal } from "../../utils/regionalRefreshCancellation.mjs";
/**
 * Wetter – Messstationen (TAWES, GeoSphere Austria): aktuelle 10-Minuten-Werte der Stationen im Gebiet.
 * Alle Adressen, Datensätze und Parameternamen aus der Konfiguration (stations.* in Config-Modul weather).
 *
 *  - Stationsliste:  {datasets.baseUrl}/station/{mode}/{resource}/metadata  -> stations[] (id, name, lat, lon, altitude, is_active)
 *  - aktuell:        {datasets.baseUrl}/station/{mode}/{resource}?parameters=…&station_ids=…&output_format=geojson
 *  - Verlauf:        {datasets.baseUrl}/station/{historyMode}/{resource}?parameters=<precip>&station_ids=…&start=&end=
 *                    -> Niederschlag letzte 1 h / letzte historyHours h (Summe der 10-Minuten-Werte)
 * Antwort: timestamps[], features[].properties.{station, parameters.<NAME>.data[]} (letzter Wert ≠ null zählt).
 */

const MS_TO_KMH = 3.6;

function stationUrl(cfg, mode) {
  const s = cfg.stations;
  return `${cfg.datasets.baseUrl}/station/${mode}/${s.resource}`;
}

async function getJson(url, cfg) {
  let res;
  try {
    res = await fetch(url, {
      headers: { "User-Agent": cfg.http.userAgent || "ESAS", Accept: "application/json" },
      signal: regionalFetchSignal(cfg.stations.timeoutMs || cfg.http.timeoutMs),
    });
  } catch (err) {
    const why = err?.name === "TimeoutError" ? "Zeitüberschreitung" : (err?.cause?.code || err?.message || String(err));
    throw new Error(`nicht erreichbar (${why})`);
  }
  if (!res.ok) {
    let detail = "";
    try { detail = (await res.text()).slice(0, 200); } catch { /* egal */ }
    throw new Error(`HTTP ${res.status}${detail ? `: ${detail}` : ""}`);
  }
  return res.json();
}

/** Aktive Stationen im Rechteck (oder die konfigurierten IDs): [{ id, name, lat, lon, altitude }] */
export async function stationsInArea(cfg, bbox) {
  const meta = await getJson(stationUrl(cfg, cfg.stations.mode) + "/metadata", cfg);
  const list = Array.isArray(meta?.stations) ? meta.stations : [];
  const ids = cfg.stations.stationIds.map(String);
  const [w, s, e, n] = bbox;
  const names = new Set();
  if (Array.isArray(meta?.parameters)) for (const p of meta.parameters) if (p?.name) names.add(String(p.name));
  const missing = Object.values(cfg.stations.params).filter((p) => p && names.size && !names.has(p));
  if (missing.length) throw new Error(`Parameter ${missing.join(", ")} gibt es im Datensatz ${cfg.stations.resource} nicht (Config-Modul weather prüfen)`);
  return list
    .filter((st) => st && st.is_active !== false)
    .filter((st) => (ids.length ? ids.includes(String(st.id))
      : Number(st.lon) >= w && Number(st.lon) <= e && Number(st.lat) >= s && Number(st.lat) <= n))
    .map((st) => ({ id: String(st.id), name: String(st.name || st.id), lat: Number(st.lat), lon: Number(st.lon), altitude: st.altitude ?? null }))
    .sort((a, b) => a.name.localeCompare(b.name, "de"));
}

const num = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
const r1 = (v) => (v === null ? null : Math.round(v * 10) / 10);

/** Letzter Wert ≠ null je Parameter: { NAME: { value, time } } */
export function lastValues(feature, timestamps) {
  const out = {};
  const params = feature?.properties?.parameters || {};
  for (const [name, p] of Object.entries(params)) {
    const data = Array.isArray(p?.data) ? p.data : [];
    for (let i = data.length - 1; i >= 0; i--) {
      const v = num(data[i]);
      if (v !== null) { out[name] = { value: v, time: timestamps?.[i] || null }; break; }
    }
  }
  return out;
}

/** Summe der Werte ab einem Zeitpunkt (null, wenn kein einziger Wert vorhanden ist). */
export function sumSince(feature, timestamps, name, sinceMs) {
  const data = feature?.properties?.parameters?.[name]?.data || [];
  let sum = 0, any = false;
  data.forEach((v, i) => {
    const t = Date.parse(timestamps?.[i] || "");
    const x = num(v);
    if (x === null || !(t > sinceMs)) return;
    sum += x; any = true;
  });
  return any ? r1(sum) : null;
}

const byStation = (fc) => new Map((fc?.features || []).map((f) => [String(f?.properties?.station ?? ""), f]));

/**
 * Aktuelle Werte (und, wenn konfiguriert, Niederschlagssummen) für die Stationen.
 * Rückgabe: [{ id, name, lat, lon, altitude, time, values: { temp, precip10m, wind, gust, windDir, humidity, snowDepth, pressure }, precip1h, precipHistory }]
 */
export async function stationValues(cfg, stations, now = new Date()) {
  if (!stations.length) return [];
  const p = cfg.stations.params;
  const names = [...new Set(Object.values(p).filter(Boolean))];
  const ids = stations.map((s) => s.id);
  const u = new URL(stationUrl(cfg, cfg.stations.mode));
  u.searchParams.set("parameters", names.join(","));
  u.searchParams.set("station_ids", ids.join(","));
  u.searchParams.set("output_format", "geojson");
  const cur = await getJson(u.toString(), cfg);
  const curBy = byStation(cur);

  // Verlauf nur für den Niederschlag (kleine Anfrage); Fehler hier sind nicht fatal
  let hist = null, histError = null;
  if (cfg.stations.historyHours > 0 && p.precip10m) {
    try {
      const h = new URL(stationUrl(cfg, cfg.stations.historyMode));
      const end = new Date(now);
      const start = new Date(end.getTime() - cfg.stations.historyHours * 3600e3);
      h.searchParams.set("parameters", p.precip10m);
      h.searchParams.set("station_ids", ids.join(","));
      h.searchParams.set("start", start.toISOString().slice(0, 16));
      h.searchParams.set("end", end.toISOString().slice(0, 16));
      h.searchParams.set("output_format", "geojson");
      hist = await getJson(h.toString(), cfg);
    } catch (err) { histError = `Verlauf: ${err.message}`; }
  }
  const histBy = byStation(hist);

  const conv = { wind: MS_TO_KMH, gust: MS_TO_KMH };
  const list = stations.map((st) => {
    const lv = lastValues(curBy.get(st.id), cur?.timestamps);
    const values = {};
    let time = null;
    for (const [role, name] of Object.entries(p)) {
      const x = name ? lv[name] : null;
      values[role] = x ? r1(x.value * (conv[role] || 1)) : null;
      if (x?.time && (!time || x.time > time)) time = x.time;
    }
    const hf = histBy.get(st.id);
    return {
      ...st, time, values,
      precip1h: hf ? sumSince(hf, hist.timestamps, p.precip10m, now.getTime() - 3600e3) : null,
      precipHistory: hf ? sumSince(hf, hist.timestamps, p.precip10m, now.getTime() - cfg.stations.historyHours * 3600e3) : null,
    };
  });
  return Object.assign(list, { historyError: histError });
}

export const STATION_LABELS = {
  temp: ["Temperatur", "°C"], precip10m: ["Niederschlag 10 min", "mm"], wind: ["Wind", "km/h"], gust: ["Windspitze", "km/h"],
  windDir: ["Windrichtung", "°"], humidity: ["rel. Feuchte", "%"], snowDepth: ["Schneehöhe", "cm"], pressure: ["Luftdruck", "hPa"],
};
