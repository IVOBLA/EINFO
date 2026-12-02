/**
 * Pegel – räumliche Zuordnung (PostGIS, optional):
 *  - Teilgebiet am Pegel (einfo.hydro_basin_at) und Einzugsgebiet oberhalb (einfo.hydro_catchment_stats)
 *  - Rasterpunkte des Wetters im Einzugsgebiet oberhalb (für den Gebietsniederschlag je Pegel)
 * Fehlen die Hydro-Tabellen oder ist PostGIS nicht erreichbar, bleibt die Zuordnung leer –
 * Pegelstände funktionieren trotzdem.
 */
import pg from "pg";
import { initConfigStore, loadConfig } from "../postgisConfigStore.js";

const { Pool } = pg;
let pool = null;
let poolKey = "";

export function initPegelAreas(dataDir) { if (dataDir) initConfigStore(dataDir); }

async function getPool() {
  const cfg = await loadConfig();
  if (!cfg.database) throw new Error("PostGIS nicht konfiguriert");
  const key = JSON.stringify([cfg.host, cfg.port, cfg.database, cfg.user, cfg.password, cfg.sslMode]);
  if (pool && key === poolKey) return pool;
  if (pool) pool.end().catch(() => {});
  const ssl = cfg.sslMode === "require" ? { rejectUnauthorized: false }
    : cfg.sslMode === "verify-full" ? { rejectUnauthorized: true } : undefined;
  pool = new Pool({
    host: cfg.host || "127.0.0.1", port: Number(cfg.port) || 5432, database: cfg.database,
    user: cfg.user || undefined, password: cfg.password || undefined, ssl,
    max: 1, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000, statement_timeout: 120000,
  });
  pool.on("error", () => {});
  poolKey = key;
  return pool;
}

/**
 * Je Pegel: { basinId, catchmentKm2, basinWater, indices: [Rasterpunkt-Index im Einzugsgebiet oberhalb] }
 * @param gauges  [{ id, lon, lat }]
 * @param points  Rasterpunkte des Wetters [{ lat, lon }] (leer = keine Indizes)
 * Rückgabe: Map id -> Zuordnung (leer, wenn nicht verfügbar)
 */
export async function gaugeCatchments(gauges, points = []) {
  const out = new Map();
  if (!gauges.length) return out;
  try {
    const p = await getPool();
    const ok = await p.query("SELECT to_regprocedure('einfo.hydro_basin_at(double precision,double precision)') IS NOT NULL AS ok");
    if (!ok.rows[0]?.ok) return out;
    const r = await p.query(
      `WITH g AS (
         SELECT x.id, einfo.hydro_basin_at(x.lon, x.lat) AS basin_id
           FROM json_to_recordset($1::json) AS x(id text, lon float8, lat float8)),
       pt AS (
         SELECT x.i, ST_SetSRID(ST_MakePoint(x.lon, x.lat), 4326) AS geom
           FROM json_to_recordset($2::json) AS x(i int, lon float8, lat float8)),
       pb AS (
         SELECT pt.i, b.basin_id FROM pt JOIN einfo.hydro_basins b ON ST_Intersects(b.geom, pt.geom)),
       up AS (
         SELECT g.id, u.upstream_basin_id FROM g CROSS JOIN LATERAL einfo.hydro_upstream_ids(g.basin_id) u
          WHERE g.basin_id IS NOT NULL)
       SELECT g.id, g.basin_id, b.water_name,
              (SELECT s.area_km2 FROM einfo.hydro_catchment_stats(g.basin_id) s) AS catchment_km2,
              (SELECT array_agg(DISTINCT pb.i) FROM up JOIN pb ON pb.basin_id = up.upstream_basin_id WHERE up.id = g.id) AS idx
         FROM g LEFT JOIN einfo.hydro_basins b ON b.basin_id = g.basin_id`,
      [JSON.stringify(gauges.map((x) => ({ id: x.id, lon: x.lon, lat: x.lat }))),
        JSON.stringify(points.map((x, i) => ({ i, lon: x.lon, lat: x.lat })))]
    );
    for (const row of r.rows) {
      if (!row.basin_id) continue;
      out.set(String(row.id), {
        basinId: row.basin_id,
        basinWater: row.water_name || null,
        catchmentKm2: row.catchment_km2 !== null ? Math.round(Number(row.catchment_km2) * 10) / 10 : null,
        indices: (row.idx || []).map(Number).sort((a, b) => a - b),
      });
    }
  } catch (err) {
    console.warn("[pegel] Einzugsgebiete nicht verfügbar:", err.message);
  }
  return out;
}

export async function closePegelAreas() {
  if (pool) { const p = pool; pool = null; poolKey = ""; await p.end().catch(() => {}); }
}
