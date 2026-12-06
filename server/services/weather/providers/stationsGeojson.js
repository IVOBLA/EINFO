import { regionalFetchSignal } from "../../../utils/regionalRefreshCancellation.mjs";
/**
 * Wetter – Messstationen aus beliebigem GeoJSON/JSON (Quelle-Typ „geojson“), z. B. Niederschlagsstationen
 * des Hydrographischen Dienstes Kärnten (info.ktn.gv.at/asp/hydro/daten/json/hdkaernten_niederschlag.json).
 * Alle Feldnamen sind Pfade und werden in Config-Modul weather unter stationSources.<name> zugeordnet.
 *
 *   fields: { id, name, altitude, time, temp, precipStep, wind, gust, windDir, humidity, snowDepth, pressure, lon, lat }
 *   stepMinutes: Länge des Niederschlagsintervalls von precipStep (Kärnten 15)
 *   series: { precip: "werte.niederschlag", time: "date", value: "value", compressed: true }
 *           compressed = nur Änderungen gespeichert (Anfang/Ende gleichbleibender Strecken) -> als Treppe
 *           auf das Intervall stepMinutes aufgefüllt, bevor summiert wird
 *   extra: [{ label, path, unit }] – weitere Werte (z. B. Niederschlag 3 Tage)
 *
 * Ergebnis je Station wie TAWES: { id, name, lat, lon, altitude, time, values{…}, precip1h, precipHistory, extra[] }.
 */
import proj4 from "proj4";

proj4.defs("EPSG:31258", "+proj=tmerc +lat_0=0 +lon_0=13.3333333333333 +k=1 +x_0=450000 +y_0=-5000000 +ellps=bessel +towgs84=577.326,90.129,463.919,5.137,1.474,5.297,2.4232 +units=m +no_defs +type=crs");
proj4.defs("EPSG:31287", "+proj=lcc +lat_0=47.5 +lon_0=13.3333333333333 +lat_1=49 +lat_2=46 +x_0=400000 +y_0=400000 +ellps=bessel +towgs84=577.326,90.129,463.919,5.137,1.474,5.297,2.4232 +units=m +no_defs +type=crs");

/** Wert über Pfad lesen ("werte.niederschlag"; Groß/Klein egal, wenn kein exakter Treffer). */
export function getPath(obj, p) {
  if (!p) return undefined;
  let cur = obj;
  for (const part of String(p).split(".")) {
    if (cur === null || cur === undefined || typeof cur !== "object") return undefined;
    if (part in cur) { cur = cur[part]; continue; }
    const k = Object.keys(cur).find((x) => x.toLowerCase() === part.toLowerCase());
    cur = k === undefined ? undefined : cur[k];
  }
  return cur;
}
const toNumber = (v) => {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const m = String(v).replace(",", ".").match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
};
const toIso = (v) => { if (!v) return null; const d = new Date(String(v).trim()); return Number.isFinite(d.getTime()) ? d.toISOString() : null; };
/** Koordinaten nach WGS84; "auto": Gradwerte direkt, Meterwerte als EPSG:31287. */
function toLonLat(c, crs = "auto") {
  if (!Array.isArray(c) || c.length < 2) return null;
  let [x, y] = c.map(Number);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const k = crs === "auto" ? (Math.abs(x) > 180 || Math.abs(y) > 90 ? "EPSG:31287" : "EPSG:4326") : crs.toUpperCase();
  if (k !== "EPSG:4326") { try { [x, y] = proj4(k, "EPSG:4326", [x, y]); } catch { return null; } }
  else if (x > 40 && y < 20) [x, y] = [y, x];
  return Number.isFinite(x) && Number.isFinite(y) ? [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5] : null;
}

const ROLES = ["temp", "precipStep", "wind", "gust", "windDir", "humidity", "snowDepth", "pressure"];
const r1 = (v) => (v === null || v === undefined ? null : Math.round(v * 10) / 10);

function featuresOf(data, fields = {}) {
  const list = Array.isArray(data?.features)
    ? data.features.map((f) => ({ p: f?.properties || {}, c: f?.geometry?.coordinates }))
    : (Array.isArray(data) ? data : []).map((p) => ({ p: p || {}, c: null }));
  for (const f of list) {
    if (!Array.isArray(f.c) || f.c.length < 2) {
      const lon = toNumber(getPath(f.p, fields.lon || "lon")), lat = toNumber(getPath(f.p, fields.lat || "lat"));
      f.c = lon !== null && lat !== null ? [lon, lat] : null;
    }
  }
  return list;
}

/** Verlauf [[ms, Wert]] (sortiert); compressed -> Treppe im Raster stepMinutes bis `until`. */
export function stepSeries(list, { time = "date", value = "value", compressed = false, stepMinutes = 15, until = null } = {}) {
  const pts = (Array.isArray(list) ? list : [])
    .map((x) => [Date.parse(toIso(getPath(x, time)) || ""), toNumber(getPath(x, value))])
    .filter(([t, v]) => Number.isFinite(t) && v !== null)
    .sort((a, b) => a[0] - b[0]);
  if (!compressed || pts.length < 2) return pts;
  const step = stepMinutes * 60e3;
  const end = Math.max(pts.at(-1)[0], until ?? 0);
  const out = [];
  let k = 0;
  for (let t = pts[0][0]; t <= end; t += step) {
    while (k + 1 < pts.length && pts[k + 1][0] <= t) k++;
    out.push([t, pts[k][1]]);
  }
  return out;
}

/** Summe der Intervallwerte mit Ende in (since, until]; null ohne Werte. */
export function sumWindow(series, since, until = Infinity) {
  let s = 0, any = false;
  for (const [t, v] of series) if (t > since && t <= until) { s += v; any = true; }
  return any ? r1(s) : null;
}

export function normalizeStations(cfg, src, data, bbox, now = new Date()) {
  const f = src.fields || {};
  const [w, s, e, n] = bbox || [-180, -90, 180, 90];
  const t0 = new Date(now).getTime();
  const out = [];
  for (const it of featuresOf(data, f)) {
    const ll = toLonLat(it.c, src.sourceCrs || "auto");
    if (!ll || ll[0] < w || ll[0] > e || ll[1] < s || ll[1] > n) continue;
    const rawId = getPath(it.p, f.id || "id");
    if (rawId === null || rawId === undefined || rawId === "") continue;
    const values = {};
    for (const r of ROLES) values[r === "precipStep" ? "precip10m" : r] = f[r] ? r1(toNumber(getPath(it.p, f[r]))) : null;
    const ser = src.series?.precip ? stepSeries(getPath(it.p, src.series.precip), { ...src.series, stepMinutes: src.stepMinutes, until: t0 }) : [];
    const last = ser.length ? ser.at(-1)[0] : t0;
    out.push({
      id: `${src.name}:${rawId}`, source: src.name,
      name: String(getPath(it.p, f.name || "name") ?? rawId).trim(),
      lat: ll[1], lon: ll[0],
      altitude: f.altitude ? toNumber(getPath(it.p, f.altitude)) : null,
      time: toIso(getPath(it.p, f.time)) || null,
      values,
      stepMinutes: src.stepMinutes || null,
      precip1h: ser.length ? sumWindow(ser, last - 3600e3, last) : null,
      precipHistory: ser.length ? sumWindow(ser, last - cfg.stations.historyHours * 3600e3, last) : null,
      extra: (src.extra || []).map((x) => ({ label: x.label, unit: x.unit || "", value: r1(toNumber(getPath(it.p, x.path))) })).filter((x) => x.value !== null),
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, "de"));
}

async function fetchData(cfg, src) {
  let res;
  try {
    res = await fetch(src.url, {
      headers: { "User-Agent": cfg.http.userAgent || "ESAS", Accept: "application/json, application/geo+json" },
      signal: regionalFetchSignal(src.timeoutMs || cfg.http.timeoutMs),
    });
  } catch (err) {
    const why = err?.name === "TimeoutError" ? "Zeitüberschreitung" : (err?.cause?.code || err?.message || String(err));
    throw new Error(`nicht erreichbar (${why})`);
  }
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 160).replace(/\s+/g, " ")}`);
  try { return JSON.parse(text); } catch { throw new Error("ungültiges JSON"); }
}

export async function loadStations(cfg, src, bbox) {
  return normalizeStations(cfg, src, await fetchData(cfg, src), bbox);
}

/** Rohdaten zur Kontrolle der Feldzuordnung (Admin): erste Stationen, Verläufe gekürzt. */
export async function rawStations(cfg, src) {
  const data = await fetchData(cfg, src);
  const list = featuresOf(data, src.fields);
  const shorten = (o) => JSON.parse(JSON.stringify(o, (_k, v) => (Array.isArray(v) && v.length > 2 && typeof v[0] === "object" ? [...v.slice(0, 2), `… (${v.length} Werte)`] : v)));
  return { url: src.url, fields: src.fields, series: src.series, count: list.length, sample: list.slice(0, 2).map((x) => shorten({ coords: x.c, properties: x.p })) };
}
