/**
 * Hydro-Einzugsgebiete: Datenzugriff (PostGIS, Tabellen einfo.hydro_*).
 * Eigenständig – Daten stammen direkt aus dem INSPIRE-Download (Pipeline 09–11).
 * Nutzt dieselbe Verbindung wie Kontakte/PostGIS (server/data/conf/postgis.json).
 * Gehört NICHT zur KI: die Lagekarte nutzt diese API auch bei EINFO_AI_ENABLED=0.
 */
import pg from "pg";
import { initConfigStore, loadConfig } from "./postgisConfigStore.js";

const { Pool } = pg;
let pool = null;
let poolKey = "";

export function initHydro(dataDir) {
  if (dataDir) initConfigStore(dataDir);
}

async function getPool() {
  const cfg = await loadConfig();
  const key = JSON.stringify([cfg.host, cfg.port, cfg.database, cfg.user, cfg.password, cfg.sslMode]);
  if (pool && key === poolKey) return pool;
  if (pool) pool.end().catch(() => {});
  const ssl = cfg.sslMode === "require" ? { rejectUnauthorized: false }
    : cfg.sslMode === "verify-full" ? { rejectUnauthorized: true } : undefined;
  pool = new Pool({
    host: cfg.host || "127.0.0.1",
    port: Number(cfg.port) || 5432,
    database: cfg.database || undefined,
    user: cfg.user || undefined,
    password: cfg.password || undefined,
    ssl,
    max: 2,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
    statement_timeout: 20000, // ST_Union großer Gebiete (Drau) darf länger dauern
  });
  pool.on("error", () => {});
  poolKey = key;
  return pool;
}

// Einfacher LRU-Cache: Einzugsgebiete ändern sich nur beim Neuimport
const cache = new Map();
const CACHE_MAX = 200;
function cacheGet(k) {
  if (!cache.has(k)) return undefined;
  const v = cache.get(k);
  cache.delete(k);
  cache.set(k, v);
  return v;
}
function cacheSet(k, v) {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(k, v);
}
export function clearHydroCache() {
  cache.clear();
  availability = { at: 0, ok: false };
}

export function parseBbox(s) {
  const a = String(s || "").split(",").map(Number);
  if (a.length !== 4 || a.some((n) => !Number.isFinite(n))) return null;
  const [w, so, e, n] = a;
  if (w >= e || so >= n) return null;
  if (w < -180 || e > 180 || so < -90 || n > 90) return null;
  return [w, so, e, n];
}

export function parseLonLat(lon, lat) {
  if (lon === undefined || lat === undefined || lon === "" || lat === "") return null;
  const x = Number(lon);
  const y = Number(lat);
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 180 || Math.abs(y) > 90) return null;
  return { lon: x, lat: y };
}

let availability = { at: 0, ok: false };
export async function hydroAvailable() {
  if (Date.now() - availability.at < 60000) return availability.ok;
  const p = await getPool();
  const r = await p.query("SELECT to_regclass('einfo.hydro_basins') IS NOT NULL AS ok");
  availability = { at: Date.now(), ok: !!r.rows[0]?.ok };
  return availability.ok;
}

/** Teileinzugsgebiete im Ausschnitt (vereinfachte Geometrie, begrenzte Anzahl). */
export async function basinsInBbox(bbox, { limit = 500, tolerance = 0.0005 } = {}) {
  const lim = Math.min(Math.max(Number(limit) || 500, 1), 2000);
  const key = `bb:${bbox.map((n) => n.toFixed(3)).join(",")}:${lim}:${tolerance}`;
  const hit = cacheGet(key);
  if (hit) return hit;

  const p = await getPool();
  const r = await p.query(
    `SELECT basin_id, area_km2,
            ST_AsGeoJSON(ST_SimplifyPreserveTopology(geom, $5), 5)::json AS geometry
       FROM einfo.hydro_basins
      WHERE geom && ST_MakeEnvelope($1,$2,$3,$4,4326)
      ORDER BY area_km2 DESC
      LIMIT $6`,
    [...bbox, tolerance, lim]
  );
  const out = {
    type: "FeatureCollection",
    features: r.rows.map((x) => ({
      type: "Feature",
      geometry: x.geometry,
      properties: { basin_id: x.basin_id, area_km2: Number(Number(x.area_km2).toFixed(3)), kind: "basin" },
    })),
  };
  cacheSet(key, out);
  return out;
}

/** Teileinzugsgebiet + gesamtes oberliegendes Einzugsgebiet eines Punktes. */
export async function catchmentAtPoint({ lon, lat }, { withGeometry = true, tolerance = 0.0003 } = {}) {
  const key = `pt:${lon.toFixed(5)}:${lat.toFixed(5)}:${withGeometry}:${tolerance}`;
  const hit = cacheGet(key);
  if (hit) return hit;

  const p = await getPool();
  const b = await p.query("SELECT einfo.hydro_basin_at($1,$2) AS basin_id", [lon, lat]);
  const basinId = b.rows[0]?.basin_id || null;
  if (!basinId) {
    const miss = { found: false, reason: "kein_teileinzugsgebiet_am_punkt" };
    cacheSet(key, miss);
    return miss;
  }

  const [own, st, down, edgesTotal] = await Promise.all([
    p.query("SELECT area_km2 FROM einfo.hydro_basins WHERE basin_id = $1", [basinId]),
    p.query("SELECT basin_count, area_km2 FROM einfo.hydro_catchment_stats($1)", [basinId]),
    p.query("SELECT to_basin_id FROM einfo.hydro_basin_edges WHERE from_basin_id = $1 ORDER BY 1", [basinId]),
    p.query("SELECT EXISTS (SELECT 1 FROM einfo.hydro_basin_edges) AS any"),
  ]);

  const out = {
    found: true,
    basin_id: basinId,
    own_area_km2: Number(Number(own.rows[0].area_km2).toFixed(2)),
    upstream_basin_count: st.rows[0].basin_count, // inkl. des Teilgebiets selbst
    catchment_area_km2: Number(Number(st.rows[0].area_km2).toFixed(2)),
    downstream_basin_ids: down.rows.map((r) => r.to_basin_id),
    topology_available: edgesTotal.rows[0].any === true,
  };

  if (withGeometry) {
    const g = await p.query(
      `SELECT ST_AsGeoJSON(ST_SimplifyPreserveTopology(einfo.hydro_catchment_geom($1), $2), 5)::json AS geometry`,
      [basinId, tolerance]
    );
    out.geometry = g.rows[0]?.geometry || null;
  }
  cacheSet(key, out);
  return out;
}

/** Gesamtes oberliegendes Einzugsgebiet eines bekannten Teilgebiets. */
export async function upstreamOfBasin(basinId, { tolerance = 0.0003 } = {}) {
  const p = await getPool();
  const r = await p.query(
    `SELECT s.basin_count, s.area_km2,
            ST_AsGeoJSON(ST_SimplifyPreserveTopology(einfo.hydro_catchment_geom($1), $2), 5)::json AS geometry
       FROM einfo.hydro_catchment_stats($1) s`,
    [String(basinId), tolerance]
  );
  const row = r.rows[0];
  if (!row || !row.basin_count || !row.geometry) return null;
  return {
    basin_id: String(basinId),
    upstream_basin_count: row.basin_count,
    catchment_area_km2: Number(Number(row.area_km2).toFixed(2)),
    geometry: row.geometry,
  };
}

/** Kennzahlen zur Datenlage (Status / Admin). */
export async function hydroStatus() {
  const p = await getPool();
  const r = await p.query(`
    SELECT (SELECT count(*) FROM einfo.hydro_basins)::int                    AS basins,
           (SELECT count(*) FROM einfo.hydro_flowlines)::int                 AS flowlines,
           (SELECT count(*) FROM einfo.hydro_flowlines WHERE directed)::int  AS directed_flowlines,
           (SELECT count(*) FROM einfo.hydro_basin_edges)::int               AS edges`);
  return r.rows[0];
}
