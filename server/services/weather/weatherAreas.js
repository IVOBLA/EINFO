/**
 * Räumliche Zuordnung für das Wetter (PostGIS, optional):
 *  - Gemeindegrenzen im Bereich (einfo.municipalities, aus dem OSM-Import)
 *  - Rasterpunkte je Gewässer-Einzugsgebiet (einfo.hydro_*, aus dem INSPIRE-Import)
 * Fehlen die Tabellen oder ist PostGIS nicht erreichbar, liefern die Funktionen
 * leere Ergebnisse – Warnungen und Raster funktionieren dann trotzdem.
 * Gemeinsamer, rollengetrennter Geo-Pool.
 */
import { geoPool } from "../../db/runtime.mjs";

export function initWeatherAreas() {}

/**
 * Vergleichsschlüssel für Gemeindenamen. Die Gemeindeliste (OSM) und die Warnantwort von GeoSphere schreiben Namen
 * unterschiedlich: „Sankt Urban“ ↔ „St. Urban“, „St.Veit“, Bindestriche, mehrfache Leerzeichen.
 */
export function gemeindeNameKey(name) {
  return String(name ?? "")
    .toLowerCase()
    .normalize("NFC")
    .replace(/\bsankt\b/g, "st")
    .replace(/\bst(?:\.\s*|\s+)/g, "st ")
    .replace(/[.\-–/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** true, wenn einer der Namen in der Gemeindeauswahl steht (leere Auswahl = alle). */
export function matchesGemeindenFilter(filter, ...names) {
  if (!Array.isArray(filter) || !filter.length) return true;
  const keys = new Set(filter.map(gemeindeNameKey));
  return names.some((n) => n && keys.has(gemeindeNameKey(n)));
}

/**
 * Raster auf die gewählten Gemeinden zuschneiden: behalten werden Zellen, deren Fläche die Gemeinden (erweitert um
 * marginKm) berührt. Ohne PostGIS/Gemeindetabelle bleibt das volle Rechteck (null).
 * Rückgabe: Indizes der behaltenen Rasterpunkte oder null.
 */
export async function gridIndicesInMunicipalities(grid, names, marginKm = 0, { pool = geoPool } = {}) {
  try {
    const p = pool;
    if (!names?.length || !grid?.points?.length || !(await tableExists(p, "einfo.municipalities"))) return null;
    const r = await p.query(
      `WITH sel AS (
         SELECT ST_Union(geom) AS g FROM einfo.municipalities WHERE lower(name) = ANY($2::text[])),
       cell AS (
         SELECT x.i, ST_MakeEnvelope(x.lon - $3, x.lat - $4, x.lon + $3, x.lat + $4, 4326) AS g
           FROM json_to_recordset($1::json) AS x(i int, lon float8, lat float8))
       SELECT cell.i FROM cell, sel
        WHERE sel.g IS NOT NULL AND ST_DWithin(cell.g::geography, sel.g::geography, $5)
        ORDER BY cell.i`,
      [JSON.stringify(grid.points.map((x, i) => ({ i, lon: x.lon, lat: x.lat }))),
        names.map((n) => String(n).toLowerCase()), grid.dLon / 2, grid.dLat / 2, Math.max(0, Number(marginKm) || 0) * 1000]
    );
    return r.rows.map((x) => Number(x.i));
  } catch (err) {
    console.warn("[weather] Raster nicht auf Gemeinden zuschneidbar:", err.message);
    return null;
  }
}


async function tableExists(p, name) {
  const r = await p.query("SELECT to_regclass($1) IS NOT NULL AS ok", [name]);
  return r.rows[0]?.ok === true;
}

/** Gemeinden im Bereich: [{ name, lat, lon, geometry }] (leer, wenn nicht verfügbar). */
export async function municipalitiesInBbox(bbox) {
  try {
    const p = geoPool;
    if (!(await tableExists(p, "einfo.municipalities"))) return [];
    const [w, s, e, n] = bbox;
    // Nur Gemeinden, deren Fläche überwiegend im Bereich liegt (Randgemeinden der Nachbarbezirke weg)
    const r = await p.query(
      `WITH env AS (SELECT ST_MakeEnvelope($1,$2,$3,$4,4326) AS g)
       SELECT m.name,
              ST_Y(ST_PointOnSurface(m.geom)) AS lat, ST_X(ST_PointOnSurface(m.geom)) AS lon,
              ST_AsGeoJSON(ST_SimplifyPreserveTopology(m.geom, 0.0005), 5)::json AS geometry
         FROM einfo.municipalities m, env
        WHERE m.geom && env.g
          AND ST_Area(ST_Intersection(m.geom, env.g)) >= 0.5 * ST_Area(m.geom)
        ORDER BY m.name`,
      [w, s, e, n]
    );
    return r.rows.map((x) => ({ name: x.name, lat: Number(x.lat), lon: Number(x.lon), geometry: x.geometry }));
  } catch (err) {
    console.warn("[weather] Gemeindegrenzen nicht verfügbar:", err.message);
    return [];
  }
}

/** Wetter-Admin: alle Gemeindenamen (für die Gebietsauswahl). null = PostGIS/Tabelle nicht verfügbar. */
export async function listMunicipalityNames() {
  try {
    const p = geoPool;
    if (!(await tableExists(p, "einfo.municipalities"))) return null;
    const r = await p.query("SELECT DISTINCT name FROM einfo.municipalities WHERE name IS NOT NULL ORDER BY name");
    return r.rows.map((x) => x.name);
  } catch (err) {
    console.warn("[weather] Gemeindeliste nicht verfügbar:", err.message);
    return null;
  }
}

/**
 * Wetter-Admin: Umgebendes Rechteck der gewählten Gemeinden, erweitert um marginKm.
 * Rückgabe: { bbox: [W,S,O,N], found: [Name] } oder null (PostGIS nicht verfügbar).
 */
export async function municipalitiesExtent(names, marginKm = 0) {
  const p = geoPool;
  if (!(await tableExists(p, "einfo.municipalities"))) return null;
  const r = await p.query(
    `SELECT ST_XMin(e) AS w, ST_YMin(e) AS s, ST_XMax(e) AS e, ST_YMax(e) AS n, found
       FROM (SELECT ST_Extent(geom) AS e, array_agg(DISTINCT name ORDER BY name) AS found
               FROM einfo.municipalities WHERE lower(name) = ANY($1::text[])) x`,
    [names.map((n) => String(n).toLowerCase())]
  );
  const row = r.rows[0];
  if (!row || row.w === null) return { bbox: null, found: [] };
  const midLat = (Number(row.s) + Number(row.n)) / 2;
  const dLat = marginKm / 111.32;
  const dLon = marginKm / (111.32 * Math.cos((midLat * Math.PI) / 180));
  const r4 = (x) => Math.round(x * 1e4) / 1e4;
  return {
    bbox: [r4(Number(row.w) - dLon), r4(Number(row.s) - dLat), r4(Number(row.e) + dLon), r4(Number(row.n) + dLat)],
    found: row.found || [],
  };
}

/**
 * Rasterpunkte je Gewässer-Einzugsgebiet (Einzugsgebiet an der Mündung, HZB-Gewässerordnung).
 * Rückgabe: [{ key, name, areaKm2, indices: [Rasterpunkt-Index] }]
 */
export async function waterMemberships(points, bbox, wcfg) {
  try {
    const p = geoPool;
    if (!(await tableExists(p, "einfo.hydro_waters"))) return [];
    const [w, s, e, n] = bbox;
    const r = await p.query(
      `WITH pt AS (
         SELECT x.i, ST_SetSRID(ST_MakePoint(x.lon, x.lat), 4326) AS g
           FROM json_to_recordset($1::json) AS x(i int, lon float8, lat float8)),
       pb AS (
         SELECT pt.i, b.basin_id FROM pt JOIN einfo.hydro_basins b ON ST_Intersects(b.geom, pt.g)),
       wa AS (
         SELECT water_key, water_name, outlet_basin_id, catchment_area_km2
           FROM einfo.hydro_waters
          WHERE water_name IS NOT NULL
            AND catchment_area_km2 BETWEEN $2 AND $3
            AND bbox && ST_MakeEnvelope($4,$5,$6,$7,4326)
          ORDER BY catchment_area_km2 DESC
          LIMIT $8),
       up AS (
         SELECT wa.water_key, u.upstream_basin_id
           FROM wa CROSS JOIN LATERAL einfo.hydro_upstream_ids(wa.outlet_basin_id) u)
       SELECT wa.water_key, wa.water_name, wa.catchment_area_km2, array_agg(DISTINCT pb.i) AS idx
         FROM wa JOIN up USING (water_key) JOIN pb ON pb.basin_id = up.upstream_basin_id
        GROUP BY wa.water_key, wa.water_name, wa.catchment_area_km2
        ORDER BY wa.catchment_area_km2 DESC`,
      [JSON.stringify(points.map((x, i) => ({ i, lon: x.lon, lat: x.lat }))),
        wcfg.minCatchmentKm2, wcfg.maxCatchmentKm2, w, s, e, n, wcfg.maxWaters]
    );
    return r.rows.map((x) => ({
      key: x.water_key,
      name: x.water_name,
      areaKm2: Number(Number(x.catchment_area_km2).toFixed(1)),
      indices: (x.idx || []).map(Number).sort((a, b) => a - b),
    }));
  } catch (err) {
    console.warn("[weather] Einzugsgebiete nicht verfügbar:", err.message);
    return [];
  }
}

