import { regionalFetchSignal } from "../../utils/regionalRefreshCancellation.mjs";
/**
 * Zugriff auf die offenen Schnittstellen von GeoSphere Austria.
 * Alle URLs, Pfade, Datensätze und Parameternamen kommen aus der Konfiguration
 * (weatherConfig.js) – hier stehen keine festen Adressen.
 *
 *  - Warn-API:    {warnings.baseUrl}{coordsPath}?lat=&lon=&lang=
 *  - Dataset-API: {datasets.baseUrl}/{type}/{mode}/{resource}?parameters=…&lat_lon=lat,lon&…&output_format=geojson
 */

export const WARN_TYPES = {
  1: "Sturm", 2: "Regen", 3: "Schnee", 4: "Glatteis", 5: "Gewitter", 6: "Hitze", 7: "Kälte",
};
export const WARN_LEVELS = { 1: "gelb", 2: "orange", 3: "rot" };

async function request(url, cfg, { method = "GET", timeoutMs } = {}) {
  const res = await fetch(url, {
    method,
    headers: { "User-Agent": cfg.http.userAgent || "ESAS", Accept: "application/json" },
    signal: regionalFetchSignal(timeoutMs || cfg.http.timeoutMs),
  });
  return res;
}

async function getJson(url, cfg, { timeoutMs } = {}) {
  let res;
  try { res = await request(url, cfg, { timeoutMs }); }
  catch (err) {
    const isTimeout = err?.name === "TimeoutError";
    const why = isTimeout ? "Zeitüberschreitung" : (err?.cause?.code || err?.message || String(err));
    const e = new Error(`nicht erreichbar (${why})`);
    e.timeout = isTimeout; // Wetter: timeseries() teilt das Paket dann und versucht es erneut
    throw e;
  }
  if (!res.ok) {
    let detail = "";
    try { detail = (await res.text()).slice(0, 200); } catch { /* egal */ }
    throw new Error(`HTTP ${res.status}${detail ? `: ${detail}` : ""}`);
  }
  const data = await res.json();
  if (data && data.type === "error") throw new Error(`API-Fehler: ${data.msg || "unbekannt"}`);
  return data;
}

// ---------------------------------------------------------------------------
// Warnungen
// ---------------------------------------------------------------------------

/** Zeitpunkt der letzten Änderung aller Warnungen (günstige HEAD-Abfrage). */
export async function warnLastModified(cfg) {
  const res = await request(cfg.warnings.baseUrl + cfg.warnings.statusPath, cfg, { method: "HEAD" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.headers.get("last-modified") || null;
}

function parseLocalTime(s) {
  // "27.03.2023 08:00" (Ortszeit Wien) -> ISO; Zeitzone über Intl ermitteln
  const m = String(s || "").match(/^(\d{2})\.(\d{2})\.(\d{4}) (\d{2}):(\d{2})$/);
  if (!m) return null;
  const asUtc = Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]);
  const probe = new Date(asUtc);
  const vienna = new Date(probe.toLocaleString("en-US", { timeZone: "Europe/Vienna" }));
  const utc = new Date(probe.toLocaleString("en-US", { timeZone: "UTC" }));
  return new Date(asUtc - (vienna - utc)).toISOString();
}

function epochOrLocal(epoch, local) {
  const n = Number(epoch);
  if (Number.isFinite(n) && n > 0) return new Date(n * 1000).toISOString();
  return parseLocalTime(local);
}

/** Eine Warnung aus der API in ein einfaches, stabiles Format bringen. */
export function normalizeWarning(p = {}) {
  const raw = p.rawinfo || {};
  const type = Number(p.warntypid);
  const level = Number(p.warnstufeid);
  return {
    id: p.warnid != null ? String(p.warnid) : null,
    changeId: p.chgid != null ? String(p.chgid) : null,
    type,
    typeName: WARN_TYPES[type] || `Typ ${type}`,
    level,
    levelName: WARN_LEVELS[level] || `Stufe ${level}`,
    start: epochOrLocal(raw.start, p.begin),
    end: epochOrLocal(raw.end, p.end),
    issued: p.create || null,
    text: String(p.text || "").trim(),
    impacts: String(p.auswirkungen || "").trim(),
    recommendations: String(p.empfehlungen || "").trim(),
    meteoText: String(p.meteotext || "").trim(),
  };
}

/** Warnungen für die Gemeinde an einem Punkt. */
export async function warningsForCoords(cfg, lat, lon) {
  const u = new URL(cfg.warnings.baseUrl + cfg.warnings.coordsPath);
  u.searchParams.set("lat", String(lat));
  u.searchParams.set("lon", String(lon));
  u.searchParams.set("lang", cfg.warnings.language || "de");
  const data = await getJson(u.toString(), cfg);
  const props = data?.properties;
  if (!props || !Array.isArray(props.warnings)) throw Error("Ungültige Warnantwort");
  const loc = props.location?.properties;
  if (loc?.gemeindenr == null) throw Error("Gemeinde der Warnantwort fehlt");
  return {
    gemeindeId: loc.gemeindenr != null ? String(loc.gemeindenr) : null,
    gemeinde: loc.name || null,
    warnings: (props.warnings || []).map((w) => normalizeWarning(w?.properties || {})),
  };
}

/** Automatische Gewitterwarnung: { gemeindeId: Intensität } (optional). */
export async function thunderstorms(cfg) {
  if (!cfg.warnings.thunderstormPath) return {};
  const data = await getJson(cfg.warnings.baseUrl + cfg.warnings.thunderstormPath, cfg);
  const out = {};
  for (const f of data?.features || []) {
    const p = f?.properties;
    if (p && p.gemeindenr != null && Number.isFinite(Number(p.intensitaet))) out[String(p.gemeindenr)] = Number(p.intensitaet);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Datensätze (Zeitreihen an Punkten)
// ---------------------------------------------------------------------------

export function datasetUrl(cfg, ds) {
  return `${cfg.datasets.baseUrl}/${ds.type}/${ds.mode}/${ds.resource}`;
}

/** Metadaten eines Datensatzes (zur Prüfung von Parametern und Verfügbarkeit). */
export async function datasetMetadata(cfg, ds) {
  // Wetter: gleiches Zeitlimit wie die Daten des Datensatzes (Nowcast antwortet langsam)
  return getJson(datasetUrl(cfg, ds) + "/metadata", cfg, { timeoutMs: ds.timeoutMs || cfg.http.timeoutMs });
}

function isoMinute(d) { return new Date(d).toISOString().slice(0, 16); }

/** Wetter: Pakete werden bei Zeitüberschreitung höchstens bis auf diese Punktzahl geteilt. */
export const MIN_SPLIT_POINTS = 5;

/**
 * Zeitreihen für viele Punkte, in Paketen zu maxPointsPerRequest.
 * Paketgröße und Zeitlimit gelten je Datensatz (ds.maxPointsPerRequest / ds.timeoutMs),
 * sonst die allgemeinen Werte (datasets.maxPointsPerRequest / http.timeoutMs).
 * Bei Zeitüberschreitung wird das Paket halbiert und erneut abgefragt (bis MIN_SPLIT_POINTS).
 * Rückgabe: { timestamps: [ISO], referenceTime, series: [ { name: Float[] } je Punkt ], splits }
 */
export async function timeseries(cfg, ds, points, { start, end } = {}) {
  const names = [...new Set(Object.values(ds.params || {}).filter(Boolean).map(String))];
  if (!names.length) throw new Error("keine Parameter konfiguriert");
  const size = ds.maxPointsPerRequest || cfg.datasets.maxPointsPerRequest;
  const timeoutMs = ds.timeoutMs || cfg.http.timeoutMs;
  const series = new Array(points.length).fill(null);
  let timestamps = null;
  let referenceTime = null;
  let splits = 0;

  const fetchChunk = async (offset, chunk) => {
    const u = new URL(datasetUrl(cfg, ds));
    for (const n of names) u.searchParams.append("parameters", n);
    for (const p of chunk) u.searchParams.append("lat_lon", `${p.lat.toFixed(4)},${p.lon.toFixed(4)}`);
    if (start) u.searchParams.set("start", isoMinute(start));
    if (end) u.searchParams.set("end", isoMinute(end));
    u.searchParams.set("output_format", "geojson");
    let data;
    try {
      data = await getJson(u.toString(), cfg, { timeoutMs });
    } catch (err) {
      if (err.timeout && chunk.length > MIN_SPLIT_POINTS) {
        // Wetter: Server zu langsam für so viele Punkte -> halbieren und nacheinander abfragen
        splits++;
        const half = Math.ceil(chunk.length / 2);
        await fetchChunk(offset, chunk.slice(0, half));
        await fetchChunk(offset + half, chunk.slice(half));
        return;
      }
      if (err.timeout) err.message = `nicht erreichbar (Zeitüberschreitung nach ${Math.round(timeoutMs / 1000)} s bei ${chunk.length} Punkten je Anfrage)`;
      throw err;
    }
    if (!Array.isArray(data?.timestamps) || !Array.isArray(data?.features)) throw new Error("unerwartete Antwort (timestamps/features fehlen)");
    if (!timestamps) {
      timestamps = data.timestamps;
      referenceTime = data.reference_time || null;
    }
    // Wetter: Läuft der Abruf über einen Modelllauf hinweg (Nowcast alle 15 min), können sich die
    // Zeitschritte zwischen den Paketen verschieben -> Werte nach Zeitstempel einordnen, nicht nach Index.
    const same = data.timestamps.length === timestamps.length && data.timestamps.every((t, j) => t === timestamps[j]);
    const pos = same ? null : new Map(data.timestamps.map((t, j) => [t, j]));
    matchFeatures(chunk, data.features).forEach((f, k) => {
      const out = {};
      const params = f?.properties?.parameters || {};
      for (const n of names) {
        const arr = Array.isArray(params[n]?.data) ? params[n].data.map(toNum) : [];
        out[n] = same || !arr.length ? arr : timestamps.map((t) => (pos.has(t) ? arr[pos.get(t)] ?? null : null));
      }
      series[offset + k] = out;
    });
  };

  for (let i = 0; i < points.length; i += size) {
    await fetchChunk(i, points.slice(i, i + size));
  }
  return { timestamps: timestamps || [], referenceTime, series, splits };
}

function toNum(v) { const n = Number(v); return v === null || v === undefined || !Number.isFinite(n) ? null : n; }

/**
 * Antwort-Features den angefragten Punkten zuordnen: zuerst nach Reihenfolge,
 * bei abweichender Anzahl nach nächstgelegenem Gitterpunkt.
 */
export function matchFeatures(points, features) {
  if (features.length === points.length) return features;
  return points.map((p) => {
    let best = null, bestD = Infinity;
    for (const f of features) {
      const c = f?.geometry?.coordinates;
      if (!Array.isArray(c)) continue;
      const d = (c[0] - p.lon) ** 2 + (c[1] - p.lat) ** 2;
      if (d < bestD) { bestD = d; best = f; }
    }
    return bestD < 0.03 ** 2 ? best : null;
  });
}
