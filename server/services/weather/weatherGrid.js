/**
 * Rasterpunkte und Auswertung der Zeitreihen (reine Funktionen, ohne Netz/DB → testbar).
 *
 * Kennwerte je Rasterpunkt (Einheiten: mm, °C, km/h, m):
 *   gemessen (INCA):   precip1h, precip24h (= letzte `hours` Stunden), temp, wind
 *   Nowcast:           precip3h, gust3h, precipType
 *   Prognose (Modell): precip48h (= nächste `hours` Stunden), snow48h, gust48h, tempMin48h, tempMax48h, snowLimitMin48h, capeMax48h
 */

const KM_PER_DEG_LAT = 111.32;

/** Regelmäßiges Raster über bbox [W,S,E,N], Abstand in km (Mittelpunkte der Zellen). */
export function makeGrid(bbox, spacingKm) {
  const [w, s, e, n] = bbox;
  const midLat = (s + n) / 2;
  const dLat = spacingKm / KM_PER_DEG_LAT;
  const dLon = spacingKm / (KM_PER_DEG_LAT * Math.cos((midLat * Math.PI) / 180));
  const points = [];
  let id = 0;
  for (let lat = s + dLat / 2; lat < n; lat += dLat) {
    for (let lon = w + dLon / 2; lon < e; lon += dLon) {
      points.push({ id: id++, lat: round(lat, 5), lon: round(lon, 5) });
    }
  }
  return { points, dLat: round(dLat, 6), dLon: round(dLon, 6), spacingKm };
}

/** Raster auf die Punkte mit den angegebenen Indizes verkleinern (IDs neu durchnummeriert). */
export function subsetGrid(grid, indices) {
  if (!Array.isArray(indices)) return grid;
  const points = indices.filter((i) => grid.points[i]).map((i, id) => ({ ...grid.points[i], id }));
  return { ...grid, points };
}

/** true, wenn beide Raster dieselben Punkte in derselben Reihenfolge haben (Werte sind je Index abgelegt). */
export function sameGridPoints(a, b) {
  const pa = a?.points, pb = b?.points;
  if (!Array.isArray(pa) || !Array.isArray(pb) || pa.length !== pb.length) return false;
  return pa.every((p, i) => p.lat === pb[i].lat && p.lon === pb[i].lon);
}

export function round(v, d = 1) {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  const f = 10 ** d;
  return Math.round(v * f) / f;
}

function sum(arr) {
  let s = 0, n = 0;
  for (const v of arr) if (v !== null && Number.isFinite(v)) { s += v; n++; }
  return n ? s : null;
}
function max(arr) {
  let m = null;
  for (const v of arr) if (v !== null && Number.isFinite(v) && (m === null || v > m)) m = v;
  return m;
}
function min(arr) {
  let m = null;
  for (const v of arr) if (v !== null && Number.isFinite(v) && (m === null || v < m)) m = v;
  return m;
}
function last(arr) {
  for (let i = arr.length - 1; i >= 0; i--) if (arr[i] !== null && Number.isFinite(arr[i])) return arr[i];
  return null;
}
const pick = (series, name) => (name && Array.isArray(series?.[name]) ? series[name] : []);
const kmh = (ms) => (ms === null ? null : ms * 3.6);

/** Indizes der Zeitschritte in [from, to) (ISO/Date). */
export function stepsBetween(timestamps, from, to) {
  const a = from ? new Date(from).getTime() : -Infinity;
  const b = to ? new Date(to).getTime() : Infinity;
  const idx = [];
  timestamps.forEach((t, i) => {
    const x = new Date(t).getTime();
    if (x >= a && x < b) idx.push(i);
  });
  return idx;
}
const sel = (arr, idx) => idx.map((i) => (i < arr.length ? arr[i] : null));

/** Gemessene Werte (INCA) je Punkt. */
export function evalMeasured(ts, ds) {
  const p = ds.params;
  return ts.series.map((s) => {
    if (!s) return null;
    const rr = pick(s, p.precip);
    const u = pick(s, p.windU), v = pick(s, p.windV);
    const uu = last(u), vv = last(v);
    return {
      precip1h: round(last(rr)),
      precip24h: round(sum(rr)),
      temp: round(last(pick(s, p.temp))),
      wind: uu !== null && vv !== null ? round(kmh(Math.hypot(uu, vv)), 0) : null,
    };
  });
}

/** Nowcast je Punkt (alle gelieferten Schritte ab jetzt). */
export function evalNowcast(ts, ds, now = new Date()) {
  const p = ds.params;
  const idx = stepsBetween(ts.timestamps, now, null);
  return ts.series.map((s) => {
    if (!s) return null;
    const pt = sel(pick(s, p.precipType), idx);
    return {
      precip3h: round(sum(sel(pick(s, p.precip), idx))),
      gust3h: round(kmh(max(sel(pick(s, p.gust), idx))), 0),
      precipType: max(pt),
    };
  });
}

/** Modellprognose je Punkt für die nächsten ds.hours Stunden. */
export function evalForecast(ts, ds, now = new Date()) {
  const p = ds.params;
  const to = new Date(new Date(now).getTime() + (ds.hours || 48) * 3600e3);
  const idx = stepsBetween(ts.timestamps, now, to);
  return ts.series.map((s) => {
    if (!s) return null;
    return {
      precip48h: round(sum(sel(pick(s, p.precip), idx))),
      snow48h: round(sum(sel(pick(s, p.snow), idx))),
      gust48h: round(kmh(max(sel(pick(s, p.gust), idx))), 0),
      tempMin48h: round(min(sel(pick(s, p.temp), idx))),
      tempMax48h: round(max(sel(pick(s, p.temp), idx))),
      snowLimitMin48h: round(min(sel(pick(s, p.snowLimit), idx)), 0),
      capeMax48h: round(max(sel(pick(s, p.cape), idx)), 0),
    };
  });
}

/**
 * Wetter: kurzer Prognoseverlauf (Niederschlag, Böen) je Punkt für die ersten `hours` Stunden ab `now`.
 * Dient als Ersatz für den Nowcast, wenn dieser ausfällt – „nächste 3 h“ wird dann zur Anzeigezeit daraus
 * berechnet (die Prognose selbst wird nur alle paar Stunden abgerufen).
 * Rückgabe: { timestamps: [ISO], precip: [[mm je Schritt] je Punkt], gust: [[km/h] je Punkt] }
 */
export function shortSeries(ts, ds, now = new Date(), hours = 12) {
  const p = ds.params;
  const from = new Date(new Date(now).getTime() - 3600e3); // eine Stunde Puffer zurück
  const idx = stepsBetween(ts.timestamps, from, new Date(new Date(now).getTime() + hours * 3600e3));
  return {
    timestamps: idx.map((i) => ts.timestamps[i]),
    precip: ts.series.map((s) => (s ? sel(pick(s, p.precip), idx).map((v) => round(v, 2)) : null)),
    gust: ts.series.map((s) => (s ? sel(pick(s, p.gust), idx).map((v) => round(kmh(v), 0)) : null)),
  };
}

/** Niederschlag und Böen der nächsten `hours` Stunden je Punkt aus shortSeries (Zeitschritte nach `now`). */
export function nextHoursFromShort(short, now = new Date(), hours = 3) {
  if (!short?.timestamps?.length) return null;
  const t0 = new Date(now).getTime();
  // Prognose-Zeitstempel = Ende des Stundenintervalls -> Schritte mit Ende in (now, now + hours]
  const idx = short.timestamps.map((t, i) => [Date.parse(t), i])
    .filter(([t]) => t > t0 && t <= t0 + hours * 3600e3).map(([, i]) => i);
  if (!idx.length) return null;
  return short.precip.map((row, k) => {
    if (!row) return null;
    return {
      precip3h: round(sum(idx.map((i) => row[i] ?? null))),
      gust3h: round(max(idx.map((i) => short.gust[k]?.[i] ?? null)), 0),
    };
  });
}

/**
 * Gebietsmittel/-maximum je Zeitblock (z. B. 6 h) – für die KI ("wann kommt der Regen?").
 * Rückgabe: [{ from, to, precipMean, precipMax, gustMax }]
 */
export function areaBlocks(ts, ds, { now = new Date(), hours = 48, blockHours = 6, precipKey = "precip", gustKey = "gust", precipIntervalEnd = false, includePoints = false } = {}) {
  const out = [];
  const pPrecip = ds.params[precipKey], pGust = ds.params[gustKey];
  const t0 = new Date(now).getTime();
  for (let h = 0; h < hours; h += blockHours) {
    const from = new Date(t0 + h * 3600e3), to = new Date(t0 + (h + blockHours) * 3600e3);
    const idx = stepsBetween(ts.timestamps, from, to);
    if (!idx.length) continue;
    const precipIdx = precipIntervalEnd ? ts.timestamps.flatMap((t,i)=>Date.parse(t)>+from&&Date.parse(t)<=+to?[i]:[]) : idx;
    const sums = [], gusts = [], points = [];
    for (const s of ts.series) {
      if (!s) { points.push(null); continue; }
      const v = sum(sel(pick(s, pPrecip), precipIdx));
      if (v !== null) sums.push(v);
      const g = max(sel(pick(s, pGust), idx));
      if (g !== null) gusts.push(g);
      points.push({precip: v, gust: kmh(g)});
    }
    out.push({
      from: from.toISOString(), to: to.toISOString(),
      precipMean: round(sums.length ? sums.reduce((a, b) => a + b, 0) / sums.length : null),
      precipMax: round(max(sums)),
      gustMax: round(kmh(max(gusts)), 0),
      ...(includePoints ? {points} : {}),
    });
  }
  return out;
}

/** Mittel/Maximum eines Kennwerts über eine Punktmenge (Indizes) – z. B. ein Einzugsgebiet. */
export function statsOver(values, key, indices) {
  const vals = [];
  let maxV = null, maxI = null;
  for (const i of indices) {
    const v = values[i]?.[key];
    if (v === null || v === undefined || !Number.isFinite(v)) continue;
    vals.push(v);
    if (maxV === null || v > maxV) { maxV = v; maxI = i; }
  }
  if (!vals.length) return null;
  return { mean: round(vals.reduce((a, b) => a + b, 0) / vals.length), max: round(maxV), maxIndex: maxI, n: vals.length };
}

/** Nächster Rasterpunkt zu lat/lon (Index) oder -1, wenn außerhalb (> 1,5 Rasterweiten). */
export function nearestIndex(grid, lat, lon) {
  let best = -1, bestD = Infinity;
  grid.points.forEach((p, i) => {
    const d = ((p.lat - lat) / grid.dLat) ** 2 + ((p.lon - lon) / grid.dLon) ** 2;
    if (d < bestD) { bestD = d; best = i; }
  });
  return bestD <= 1.5 ** 2 ? best : -1;
}
