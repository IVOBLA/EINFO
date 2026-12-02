/**
 * Wetter an den Einsatzstellen.
 * Liest die aktiven Einsätze aus board.json (Spalten laut incidents.columns, nur mit Koordinaten)
 * und ordnet ihnen die Rasterwerte (nächster Rasterpunkt) und die Warnungen der nächstgelegenen
 * Gemeinde zu. Ergebnis geht in die Zusammenfassung (weather_ai.json) – damit hat die KI das Wetter
 * je Einsatzstelle – und ist über /api/weather/at für den Einsatz-Dialog abrufbar.
 */
import fs from "node:fs/promises";
import { nearestIndex } from "./weatherGrid.js";

/** Werte, die je Einsatzstelle ausgegeben werden (Schlüssel aus VALUE_META). */
export const INCIDENT_KEYS = ["temp", "wind", "precip1h", "precip24h", "precip3h", "gust3h", "precip48h", "snow48h", "gust48h", "tempMin48h"];

const num = (v) => (v === null || v === undefined || v === "" ? NaN : Number(v));

function inRing(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Liegt der Punkt in der Gemeindefläche (GeoJSON Polygon/MultiPolygon, Löcher berücksichtigt)? */
export function pointInGeometry(geom, lon, lat) {
  if (!geom) return false;
  const polys = geom.type === "Polygon" ? [geom.coordinates] : geom.type === "MultiPolygon" ? geom.coordinates : [];
  return polys.some((rings) => Array.isArray(rings) && rings.length && inRing(rings[0], lon, lat)
    && !rings.slice(1).some((hole) => inRing(hole, lon, lat)));
}

/** Aktive Einsätze mit Koordinaten: [{ id, humanId, title, ort, lat, lon, column }] (sortiert, begrenzt). */
export async function readActiveIncidents(boardFile, { columns = ["neu", "in-bearbeitung"], max = 30 } = {}) {
  let board;
  try { board = JSON.parse(await fs.readFile(boardFile, "utf8")); }
  catch { return []; } // Board fehlt/gerade in Arbeit: ohne Einsatzstellen weiter
  const out = [];
  for (const col of columns) {
    for (const c of board?.columns?.[col]?.items || []) {
      const lat = num(c?.latitude ?? c?.lat);
      const lon = num(c?.longitude ?? c?.lng ?? c?.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
      out.push({
        id: String(c.id ?? ""),
        humanId: c.humanId ? String(c.humanId) : "",
        title: String(c.content || c.typ || "").trim().slice(0, 80),
        ort: String(c.ort || c.location || "").trim().slice(0, 80),
        lat: Math.round(lat * 1e5) / 1e5,
        lon: Math.round(lon * 1e5) / 1e5,
        column: col,
      });
    }
  }
  out.sort((a, b) => a.humanId.localeCompare(b.humanId, "de", { numeric: true }) || a.id.localeCompare(b.id));
  return out.slice(0, max);
}

/**
 * Wetter je Einsatzstelle.
 * @param grid       Raster ({ points, dLat, dLon })
 * @param values     Werte je Rasterpunkt (mergedValues)
 * @param places     Gemeinden mit Warnungen: [{ name, lat, lon, warnings: [normalisierte Warnung] }]
 */
export function incidentWeather(incidents, { grid, values, places = [], now = new Date() } = {}) {
  return incidents.map((inc) => {
    const i = grid ? nearestIndex(grid, inc.lat, inc.lon) : -1;
    const v = i >= 0 ? values?.[i] || {} : {};
    const vals = {};
    for (const k of INCIDENT_KEYS) vals[k] = v[k] ?? null;
    // Gemeinde: zuerst über die Fläche (falls Grenzen bekannt), sonst nächster Abfragepunkt.
    // Außerhalb des Rasters keine Zuordnung – sonst bekäme die Einsatzstelle Warnungen einer fernen Gemeinde.
    const candidates = i >= 0 ? places : [];
    let gem = candidates.find((p) => pointInGeometry(p?.geometry, inc.lon, inc.lat)) || null;
    let best = gem ? -1 : Infinity;
    for (const p of gem ? [] : candidates) {
      if (!Number.isFinite(p?.lat) || !Number.isFinite(p?.lon)) continue;
      const d = (p.lat - inc.lat) ** 2 + (p.lon - inc.lon) ** 2;
      if (d < best) { best = d; gem = p; }
    }
    const warnings = (gem?.warnings || [])
      .filter((w) => !w.end || new Date(w.end) >= now)
      .map((w) => ({
        typeName: w.typeName, levelName: w.levelName, level: w.level,
        active: !w.start || new Date(w.start) <= now, start: w.start, end: w.end,
      }))
      .sort((a, b) => (b.level || 0) - (a.level || 0));
    return { ...inc, inside: i >= 0, gemeinde: gem?.name || null, warnings, values: vals };
  });
}
