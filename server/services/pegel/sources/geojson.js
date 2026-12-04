/**
 * Pegel-Quelle „geojson“: beliebiges GeoJSON (FeatureCollection) oder JSON-Liste mit Stationen.
 * Alle Feldnamen sind Pfade in den Properties und werden in der Konfiguration zugeordnet – damit lassen
 * sich die OGD-Dienste der Länder ohne Programmänderung anbinden (Standard: Land Kärnten,
 * info.ktn.gv.at/asp/hydro/daten/json/).
 *
 * Konfiguration (sources.<name>):
 *   type: "geojson", url, sourceCrs ("auto" | "EPSG:4326" | "EPSG:31258" …)
 *   kind: "Fluss" | "See"               – Art der Messstelle (Text für Karte/KI)
 *   filter: { "typ": "Abflussstation" }  – nur Features mit diesen Werten (optional)
 *   fields: { id, name, water, basin, time, level, flow, flowTime, temp, class, note, lon, lat }
 *           lon/lat nur bei JSON-Listen ohne Geometrie
 *   levelFactor: Faktor auf Wasserstand -> cm (Quelle in m: 100)
 *   thresholds: { basis: "flow" | "level", prefix: "HQ" | "HW", values: { "1": "kennwerte.hq1", … } }
 *   mean: { path: "kennwerte.mq", label: "MQ" }   – Mittelwert zum Vergleich (optional)
 *   series: { level: "werte.wasserstand", flow: "werte.abfluss", time: "date", value: "value" }
 *           – mitgelieferter Verlauf (für Trend sofort nach dem Start)
 */
import { httpText, getPath, toLonLat, toIso, toNumber, classify, classifyByThresholds } from "../pegelClient.js";

const str = (v) => (v === null || v === undefined ? null : String(v).trim() || null);

/** Antwort -> Liste von { properties, coords } (GeoJSON oder JSON-Liste/-Objekt). */
export function featuresOf(data, fields = {}) {
  let list;
  if (Array.isArray(data?.features)) list = data.features.map((f) => ({ properties: f?.properties || {}, coords: f?.geometry?.coordinates, id: f?.id }));
  else {
    const arr = Array.isArray(data) ? data : Array.isArray(data?.stations) ? data.stations : Array.isArray(data?.data) ? data.data : data && typeof data === "object" ? [data] : [];
    list = arr.map((p) => ({ properties: p || {}, coords: null }));
  }
  for (const f of list) {
    if (!Array.isArray(f.coords) || f.coords.length < 2) {
      const lon = toNumber(getPath(f.properties, fields.lon || "lon"));
      const lat = toNumber(getPath(f.properties, fields.lat || "lat"));
      f.coords = lon !== null && lat !== null ? [lon, lat] : null;
    }
  }
  return list;
}

/** Verlauf aus der Quelle: [[iso, levelCm, flow]] nach Zeit sortiert. */
export function seriesOf(props, series, levelFactor = 1) {
  if (!series) return null;
  const map = new Map();
  const add = (path, idx, factor) => {
    const list = path ? getPath(props, path) : null;
    if (!Array.isArray(list)) return;
    for (const x of list) {
      const t = toIso(getPath(x, series.time || "date"));
      const v = toNumber(getPath(x, series.value || "value"));
      if (!t || v === null) continue;
      const row = map.get(t) || [t, null, null];
      row[idx] = Math.round(v * factor * 100) / 100;
      map.set(t, row);
    }
  };
  add(series.level, 1, levelFactor);
  add(series.flow, 2, 1);
  return map.size ? [...map.values()].sort((a, b) => a[0].localeCompare(b[0])) : null;
}

function matchesFilter(props, filter) {
  if (!filter) return true;
  return Object.entries(filter).every(([k, want]) => {
    const v = getPath(props, k);
    return Array.isArray(want) ? want.map(String).includes(String(v)) : String(v) === String(want);
  });
}

/** Features in einheitliche Pegel umwandeln (ohne Quellen-Präfix; das setzt sources/index.js). */
export function normalizeGeojson(src, list, classes) {
  const f = src.fields || {};
  const factor = Number(src.levelFactor) || 1;
  const out = [];
  for (const it of list) {
    const p = it.properties;
    if (!matchesFilter(p, src.filter)) continue;
    const ll = toLonLat(it.coords, src.sourceCrs || "auto");
    if (!ll) continue;
    const id = str(getPath(p, f.id || "id") ?? it.id);
    if (!id) continue;
    const levelRaw = f.level ? toNumber(getPath(p, f.level)) : null;
    const level = levelRaw === null ? null : Math.round(levelRaw * factor * 100) / 100;
    const flow = f.flow ? toNumber(getPath(p, f.flow)) : null;
    const time = toIso(getPath(p, f.time)) || (f.flowTime ? toIso(getPath(p, f.flowTime)) : null);

    // Kennwerte der Station (Jährlichkeit -> Grenzwert), Einheit wie Bezugswert (Abfluss bzw. Wasserstand)
    const th = src.thresholds;
    const basisLevel = th?.basis === "level";
    const thresholds = {};
    for (const [n, path] of Object.entries(th?.values || {})) {
      const v = toNumber(getPath(p, path));
      if (v !== null) thresholds[n] = basisLevel ? Math.round(v * factor * 100) / 100 : v;
    }
    const hasTh = Object.keys(thresholds).length > 0;
    const byTh = hasTh ? classifyByThresholds(classes, basisLevel ? level : flow, thresholds, th.prefix || (basisLevel ? "HW" : "HQ")) : null;
    const clsRaw = f.class ? getPath(p, f.class) : null;
    const cls = byTh
      ? { raw: null, basis: basisLevel ? "level" : "flow", ...byTh }
      : { raw: clsRaw ?? null, basis: "text", ...classify(classes, clsRaw) };
    const meanV = src.mean?.path ? toNumber(getPath(p, src.mean.path)) : null;

    out.push({
      stationId: id,
      name: str(getPath(p, f.name || "name")) || id,
      water: f.water ? str(getPath(p, f.water)) : null,
      basin: f.basin ? str(getPath(p, f.basin)) : null,
      kind: src.kind || null,
      lon: ll[0], lat: ll[1],
      time, level, flow,
      temp: f.temp ? toNumber(getPath(p, f.temp)) : null,
      cls,
      thresholds: hasTh ? { prefix: th.prefix || (basisLevel ? "HW" : "HQ"), basis: basisLevel ? "level" : "flow", values: thresholds } : null,
      mean: meanV === null ? null : { label: src.mean.label || (basisLevel ? "MW" : "MQ"), value: basisLevel ? Math.round(meanV * factor * 100) / 100 : meanV },
      note: f.note ? str(getPath(p, f.note)) : null,
      series: seriesOf(p, src.series, factor),
    });
  }
  return out;
}

async function fetchJson(src, http) {
  const { status, ok, text } = await httpText(src.url, http);
  if (!ok) throw new Error(`HTTP ${status}: ${text.slice(0, 160).replace(/\s+/g, " ")}`);
  try { return JSON.parse(text); } catch { throw new Error(`ungültiges JSON (HTTP ${status}): ${text.slice(0, 120).replace(/\s+/g, " ")}`); }
}

/** Quelle laden: { gauges, total, fields } */
export async function load(src, { http, classes, name }) {
  const data = await fetchJson(src, http);
  const list = featuresOf(data, src.fields);
  const gauges = normalizeGeojson(src, list, classes);
  // Fehler nur, wenn Stationen den Filter passieren, aber keine lesbar ist; schließt der Filter alles aus,
  // ist das ein gültiges leeres Ergebnis (sonst blieben alte Pegel stehen)
  const passing = list.filter((it) => matchesFilter(it.properties, src.filter)).length;
  if (passing && !gauges.length) {
    const sample = Object.keys(list[0].properties || {}).slice(0, 20).join(", ");
    throw new Error(`keine Station lesbar – Feldzuordnung in Config-Modul pegel unter sources.${name}.fields prüfen (vorhanden: ${sample || "keine"})`);
  }
  return { gauges, total: list.length, fields: src.fields, variant: null };
}

/** Rohdaten zur Kontrolle (Admin): erste Station gekürzt (Verläufe nur mit 2 Werten). */
export async function raw(src, { http }) {
  const data = await fetchJson(src, http);
  const list = featuresOf(data, src.fields);
  const shorten = (o) => JSON.parse(JSON.stringify(o, (_k, v) => (Array.isArray(v) && v.length > 2 && typeof v[0] === "object" ? [...v.slice(0, 2), `… (${v.length} Werte)`] : v)));
  return { url: src.url, fields: src.fields, count: list.length, sample: list.slice(0, 2).map((x) => shorten({ coords: x.coords, properties: x.properties })) };
}
