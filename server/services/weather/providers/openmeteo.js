import { regionalFetchSignal } from "../../../utils/regionalRefreshCancellation.mjs";
/**
 * Wetter-Anbieter „openmeteo“ (Open-Meteo.com, weltweit, ohne Schlüssel; kommerziell mit apiKey):
 * Rasterwerte für gemessen*, Nowcast und Prognose. Keine Warnungen, keine Messstationen.
 *   * „gemessen“ = Modellwerte der vergangenen Stunden (KEINE Messung) – wird in Status/KI so bezeichnet.
 *
 * Einstellungen: openmeteo.* in Config-Modul weather (baseUrl, apiKey, models, maxPointsPerRequest, timeoutMs).
 * Abfrage: {baseUrl}?latitude=a,b,…&longitude=c,d,…&hourly=…|minutely_15=…&wind_speed_unit=ms&timezone=GMT
 * Antwort je Punkt: { hourly|minutely_15: { time: ["2026-12-02T13:00", …], <variable>: [ … ] } }.
 * Einheiten: Niederschlag mm, Temperatur °C, Wind/Böen m/s, Schneefall cm (-> Wasserwert mm = cm × 10/7).
 *
 * Hinweis Nutzungsbedingungen: kostenlos nur für nicht-kommerzielle Nutzung, Kontingent zählt je Punkt.
 */
export const id = "openmeteo";

const SNOW_CM_TO_MM = 10 / 7;

/** Variablen je Datensatz und die daraus gebildeten Kennwerte (Rollen wie in weatherGrid.js). */
const VARS = {
  measured: { block: "hourly", vars: ["precipitation", "temperature_2m", "wind_speed_10m", "wind_direction_10m"] },
  nowcast: { block: "minutely_15", vars: ["precipitation", "wind_gusts_10m"] },
  forecast: { block: "hourly", vars: ["precipitation", "snowfall", "temperature_2m", "wind_gusts_10m", "cape"] },
};
/** Kennwert -> Name in der Zeitreihe (die Auswertung in weatherGrid.js liest über diese Zuordnung). */
const PARAMS = {
  measured: { precip: "precip", temp: "temp", windU: "windU", windV: "windV" },
  nowcast: { precip: "precip", gust: "gust", precipType: "" },
  forecast: { precip: "precip", snow: "snow", temp: "temp", gust: "gust", snowLimit: "", cape: "cape" },
};

export function buildUrl(om, key, ds, chunk, now = new Date()) {
  const u = new URL(om.baseUrl);
  u.searchParams.set("latitude", chunk.map((p) => p.lat.toFixed(4)).join(","));
  u.searchParams.set("longitude", chunk.map((p) => p.lon.toFixed(4)).join(","));
  const { block, vars } = VARS[key];
  u.searchParams.set(block, vars.join(","));
  u.searchParams.set("wind_speed_unit", "ms");
  u.searchParams.set("timezone", "GMT");
  if (key === "measured") {
    u.searchParams.set("past_hours", String(Math.ceil(ds.hours || 24) + 1));
    u.searchParams.set("forecast_hours", "1");
  } else if (key === "nowcast") {
    u.searchParams.set("forecast_minutely_15", "16");
    u.searchParams.set("past_minutely_15", "1");
  } else {
    u.searchParams.set("forecast_hours", String(Math.ceil(ds.hours || 48) + 2));
  }
  if (om.models) u.searchParams.set("models", om.models);
  if (om.apiKey) u.searchParams.set("apikey", om.apiKey);
  return u.toString();
}

const num = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
const iso = (t) => (/[zZ]|[+-]\d\d:?\d\d$/.test(t) ? new Date(t) : new Date(`${t}Z`)).toISOString();

/** Antwort eines Punkts in Kennwert-Reihen umsetzen (Einheiten wie GeoSphere: m/s, mm). */
export function toSeries(key, loc) {
  const blk = loc?.[VARS[key].block] || {};
  const arr = (n) => (Array.isArray(blk[n]) ? blk[n].map(num) : []);
  if (key === "measured") {
    const ws = arr("wind_speed_10m"), wd = arr("wind_direction_10m");
    const u = ws.map((s, i) => (s === null || wd[i] === null ? null : -s * Math.sin((wd[i] * Math.PI) / 180)));
    const v = ws.map((s, i) => (s === null || wd[i] === null ? null : -s * Math.cos((wd[i] * Math.PI) / 180)));
    return { precip: arr("precipitation"), temp: arr("temperature_2m"), windU: u, windV: v };
  }
  if (key === "nowcast") return { precip: arr("precipitation"), gust: arr("wind_gusts_10m") };
  return {
    precip: arr("precipitation"),
    snow: arr("snowfall").map((x) => (x === null ? null : x * SNOW_CM_TO_MM)),
    temp: arr("temperature_2m"), gust: arr("wind_gusts_10m"), cape: arr("cape"),
  };
}

async function getJson(url, om, http) {
  let res;
  try {
    res = await fetch(url, {
      headers: { "User-Agent": http.userAgent || "ESAS", Accept: "application/json" },
      signal: regionalFetchSignal(om.timeoutMs || http.timeoutMs),
    });
  } catch (err) {
    const why = err?.name === "TimeoutError" ? "Zeitüberschreitung" : (err?.cause?.code || (om.apiKey ? "Netzwerkfehler" : err?.message || String(err)));
    throw new Error(`Open-Meteo nicht erreichbar (${why})`);
  }
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* unten */ }
  if (!res.ok || data?.error) throw new Error(`Open-Meteo: ${om.apiKey ? `HTTP ${res.status}` : (data?.reason || `HTTP ${res.status}`)}`);
  if (!data) throw new Error("Open-Meteo: ungültige Antwort");
  return data;
}

/**
 * Zeitreihen eines Datensatzes für die Rasterpunkte (Schnittstelle wie geosphere.fetchDataset).
 * gemessen: nur Schritte bis jetzt, höchstens ds.hours Stunden.
 */
export async function fetchDataset(cfg, key, ds, points, { now = new Date() } = {}) {
  if (!VARS[key]) throw new Error(`Open-Meteo kann „${key}“ nicht liefern`);
  const om = cfg.openmeteo;
  const size = om.maxPointsPerRequest || 50;
  const series = new Array(points.length).fill(null);
  let timestamps = null;
  for (let i = 0; i < points.length; i += size) {
    const chunk = points.slice(i, i + size);
    const data = await getJson(buildUrl(om, key, ds, chunk, now), om, cfg.http);
    const locs = Array.isArray(data) ? data : [data];
    if (locs.length !== chunk.length) throw new Error(`Open-Meteo: ${locs.length} statt ${chunk.length} Punkte geliefert`);
    locs.forEach((loc, k) => {
      const t = (loc?.[VARS[key].block]?.time || []).map(iso);
      if (!timestamps) timestamps = t;
      const s = toSeries(key, loc);
      // gleiche Zeitschritte für alle Punkte (eine Abfrage) – sonst nach Zeit einordnen
      if (t.length !== timestamps.length || t.some((x, j) => x !== timestamps[j])) {
        const pos = new Map(t.map((x, j) => [x, j]));
        for (const n of Object.keys(s)) s[n] = timestamps.map((x) => (pos.has(x) ? s[n][pos.get(x)] : null));
      }
      series[i + k] = s;
    });
  }
  let ts = { timestamps: timestamps || [], referenceTime: new Date(now).toISOString(), series, splits: 0 };
  let until = null;
  if (key === "measured") {
    // Stundensumme gilt für die Stunde VOR dem Zeitstempel -> nur abgeschlossene Stunden bis jetzt
    const t0 = new Date(now).getTime();
    const keep = ts.timestamps.map((t, j) => [Date.parse(t), j]).filter(([t]) => t <= t0).slice(-(ds.hours || 24)).map(([, j]) => j);
    ts = { ...ts, timestamps: keep.map((j) => ts.timestamps[j]), series: ts.series.map((s) => (s ? Object.fromEntries(Object.entries(s).map(([n, a]) => [n, keep.map((j) => a[j] ?? null)])) : null)) };
    until = ts.timestamps.at(-1) || null;
  }
  return { ts, params: PARAMS[key], until, note: null, label: `Open-Meteo ${key === "measured" ? "Modell (vergangene Stunden)" : key === "nowcast" ? "15 min" : "Prognose"}`, modelOnly: key === "measured" };
}

export const datasetLabel = (_cfg, key) => `Open-Meteo ${key}`;
