/**
 * Räumliche Zuordnung für das Wetter (PostGIS, optional):
 *  - Gemeindegrenzen im Bereich (einfo.municipalities, aus dem OSM-Import)
 *  - Rasterpunkte je Gewässer-Einzugsgebiet (einfo.hydro_*, aus dem INSPIRE-Import)
 * Fehlen die Tabellen oder ist PostGIS nicht erreichbar, liefern die Funktionen
 * leere Ergebnisse – Warnungen und Raster funktionieren dann trotzdem.
 * Eigene, kleine Verbindung (gleiche Zugangsdaten wie server/data/conf/postgis.json).
 */
import pg from "pg";
import { initConfigStore, loadConfig } from "../postgisConfigStore.js";

const { Pool } = pg;
let pool = null;
let poolKey = "";

export function initWeatherAreas(dataDir) {
  if (dataDir) initConfigStore(dataDir);
}

async function getPool() {
  const cfg = await loadConfig();
  if (!cfg.database) throw new Error("PostGIS nicht konfiguriert");
  const key = JSON.stringify([cfg.host, cfg.port, cfg.database, cfg.user, cfg.password, cfg.sslMode]);
  if (pool && key === poolKey) return pool;
  if (pool) pool.end().catch(() => {});
  const ssl = cfg.sslMode === "require" ? { rejectUnauthorized: false }
    : cfg.sslMode === "verify-full" ? { rejectUnauthorized: true } : undefined;
  pool = new Pool({
    host: cfg.host || "127.0.0.1",
    port: Number(cfg.port) || 5432,
    database: cfg.database,
    user: cfg.user || undefined,
    password: cfg.password || undefined,
    ssl,
    max: 1,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
    statement_timeout: 120000, // einmalige Zuordnung vieler Einzugsgebiete
  });
  pool.on("error", () => {});
  poolKey = key;
  return pool;
}

async function tableExists(p, name) {
  const r = await p.query("SELECT to_regclass($1) IS NOT NULL AS ok", [name]);
  return r.rows[0]?.ok === true;
}

/** Gemeinden im Bereich: [{ name, lat, lon, geometry }] (leer, wenn nicht verfügbar). */
export async function municipalitiesInBbox(bbox) {
  try {
    const p = await getPool();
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

/**
 * Rasterpunkte je Gewässer-Einzugsgebiet (Einzugsgebiet an der Mündung, HZB-Gewässerordnung).
 * Rückgabe: [{ key, name, areaKm2, indices: [Rasterpunkt-Index] }]
 */
export async function waterMemberships(points, bbox, wcfg) {
  try {
    const p = await getPool();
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

export async function closeWeatherAreas() {
  if (pool) { const p = pool; pool = null; poolKey = ""; await p.end().catch(() => {}); }
}
