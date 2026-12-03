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
  availability = { at: 0, ok: false, names: false };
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

let availability = { at: 0, ok: false, names: false };
export async function hydroAvailable() {
  if (Date.now() - availability.at < 60000) return availability.ok;
  const p = await getPool();
  // names: Gewässer-Zuordnung vorhanden (Import ab dieser Version). Ältere Importe laufen ohne Namen weiter.
  const r = await p.query(`
    SELECT to_regclass('einfo.hydro_basins') IS NOT NULL AS ok,
           EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'einfo' AND table_name = 'hydro_basins'
                      AND column_name = 'water_key')
           AND to_regclass('einfo.hydro_waters') IS NOT NULL AS names`);
  availability = { at: Date.now(), ok: !!r.rows[0]?.ok, names: !!r.rows[0]?.names };
  return availability.ok;
}

/** true, wenn die Teilgebiete Gewässernamen haben (nach hydroAvailable() gültig). */
export function hydroHasNames() {
  return availability.ok && availability.names;
}

function nameCols(alias = "") {
  const a = alias ? `${alias}.` : "";
  return hydroHasNames()
    ? `${a}water_name, ${a}basin_name, ${a}water_key`
    : "NULL::text AS water_name, NULL::text AS basin_name, NULL::text AS water_key";
}

/** Teileinzugsgebiete im Ausschnitt (vereinfachte Geometrie, begrenzte Anzahl). */
export async function basinsInBbox(bbox, { limit = 500, tolerance = 0.0005 } = {}) {
  const lim = Math.min(Math.max(Number(limit) || 500, 1), 2000);
  const key = `bb:${bbox.map((n) => n.toFixed(3)).join(",")}:${lim}:${tolerance}`;
  const hit = cacheGet(key);
  if (hit) return hit;

  const p = await getPool();
  const r = await p.query(
    `SELECT basin_id, area_km2, ${nameCols()},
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
      properties: {
        basin_id: x.basin_id,
        area_km2: Number(Number(x.area_km2).toFixed(3)),
        water_name: x.water_name || null,
        basin_name: x.basin_name || null,
        water_key: x.water_key || null,
        kind: "basin",
      },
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
    p.query(`SELECT area_km2, ${nameCols()} FROM einfo.hydro_basins WHERE basin_id = $1`, [basinId]),
    p.query("SELECT basin_count, area_km2 FROM einfo.hydro_catchment_stats($1)", [basinId]),
    p.query("SELECT to_basin_id FROM einfo.hydro_basin_edges WHERE from_basin_id = $1 ORDER BY 1", [basinId]),
    p.query("SELECT EXISTS (SELECT 1 FROM einfo.hydro_basin_edges) AS any"),
  ]);

  const out = {
    found: true,
    basin_id: basinId,
    water_name: own.rows[0].water_name || null,
    basin_name: own.rows[0].basin_name || null,
    water_key: own.rows[0].water_key || null,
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
    `SELECT s.basin_count, s.area_km2, n.water_name, n.basin_name, n.water_key,
            ST_AsGeoJSON(ST_SimplifyPreserveTopology(einfo.hydro_catchment_geom($1), $2), 5)::json AS geometry
       FROM einfo.hydro_catchment_stats($1) s
       LEFT JOIN (SELECT ${nameCols()} FROM einfo.hydro_basins WHERE basin_id = $1) n ON true`,
    [String(basinId), tolerance]
  );
  const row = r.rows[0];
  if (!row || !row.basin_count || !row.geometry) return null;
  return {
    basin_id: String(basinId),
    water_name: row.water_name || null,
    basin_name: row.basin_name || null,
    water_key: row.water_key || null,
    upstream_basin_count: row.basin_count,
    catchment_area_km2: Number(Number(row.area_km2).toFixed(2)),
    geometry: row.geometry,
  };
}

/**
 * Gewässer nach Namen suchen (Präfix, Groß-/Kleinschreibung egal).
 * Gleichnamige Gewässer (z. B. mehrere "Mühlbach") kommen getrennt (water_key);
 * outlet_name hilft bei der Unterscheidung. Fläche = Einzugsgebiet an der Mündung (HZB).
 */
export async function searchWaters(q, { limit = 20 } = {}) {
  const term = String(q || "").trim();
  if (term.length < 2 || !hydroHasNames()) return [];
  const lim = Math.min(Math.max(Number(limit) || 20, 1), 50);
  const p = await getPool();
  const like = term.replace(/[\\%_]/g, (c) => "\\" + c) + "%";
  const r = await p.query(
    `SELECT w.water_key, w.water_name, w.own_basin_count, w.own_area_km2,
            w.catchment_basin_count, w.catchment_area_km2,
            o.basin_name AS outlet_name,
            ST_AsGeoJSON(w.bbox, 5)::json AS bbox
       FROM einfo.hydro_waters w
       LEFT JOIN einfo.hydro_basins o ON o.basin_id = w.outlet_basin_id
      WHERE w.water_name ILIKE $1
      ORDER BY (lower(w.water_name) = lower($2)) DESC, w.catchment_area_km2 DESC
      LIMIT $3`,
    [like, term, lim]
  );
  return r.rows.map((x) => ({
    water_key: x.water_key,
    water_name: x.water_name,
    outlet_name: x.outlet_name || null,
    own_basin_count: x.own_basin_count,
    own_area_km2: Number(Number(x.own_area_km2).toFixed(2)),
    catchment_basin_count: x.catchment_basin_count,
    catchment_area_km2: Number(Number(x.catchment_area_km2).toFixed(2)),
    bbox: x.bbox,
  }));
}

/**
 * Gewässer auflösen: exakter water_key, sonst exakter Name (bei mehreren gleichnamigen
 * das größte Einzugsgebiet, optional bevorzugt innerhalb bbox [w,s,e,n]).
 */
export async function resolveWater({ key, name, bbox } = {}) {
  if (!hydroHasNames()) return null;
  const p = await getPool();
  if (key) {
    const r = await p.query("SELECT * FROM einfo.hydro_waters WHERE water_key = $1", [String(key)]);
    return r.rows[0] || null;
  }
  const n = String(name || "").trim();
  if (!n) return null;
  const b = Array.isArray(bbox) && bbox.length === 4 ? bbox : null;
  const r = await p.query(
    `SELECT * FROM einfo.hydro_waters
      WHERE lower(water_name) = lower($1)
      ORDER BY ${b ? "(bbox && ST_MakeEnvelope($2,$3,$4,$5,4326)) DESC," : ""} catchment_area_km2 DESC
      LIMIT 1`,
    b ? [n, ...b] : [n]
  );
  return r.rows[0] || null;
}

/** Teilgebiete, die einem Gewässer selbst zugeordnet sind (ohne Zubringer). */
export async function basinsOfWater({ key, name } = {}, { tolerance = 0.0005 } = {}) {
  const w = await resolveWater({ key, name });
  if (!w) return null;
  const ck = `w:${w.water_key}:${tolerance}`;
  const hit = cacheGet(ck);
  if (hit) return hit;
  const p = await getPool();
  const r = await p.query(
    `SELECT basin_id, area_km2, water_name, basin_name,
            ST_AsGeoJSON(ST_SimplifyPreserveTopology(geom, $2), 5)::json AS geometry
       FROM einfo.hydro_basins
      WHERE water_key = $1
      ORDER BY area_km2 DESC
      LIMIT 500`,
    [w.water_key, tolerance]
  );
  const out = {
    type: "FeatureCollection",
    properties: {
      water_key: w.water_key,
      water_name: w.water_name,
      basin_count: r.rows.length,
      area_km2: Number(r.rows.reduce((a, x) => a + Number(x.area_km2), 0).toFixed(2)),
    },
    features: r.rows.map((x) => ({
      type: "Feature",
      geometry: x.geometry,
      properties: {
        basin_id: x.basin_id,
        area_km2: Number(Number(x.area_km2).toFixed(3)),
        water_name: x.water_name,
        basin_name: x.basin_name || null,
        kind: "water_basin",
      },
    })),
  };
  cacheSet(ck, out);
  return out;
}

/** Gesamtes Einzugsgebiet eines Gewässers an seiner Mündung (inkl. aller Zubringer). */
export async function catchmentOfWater({ key, name, bbox } = {}) {
  const w = await resolveWater({ key, name, bbox });
  if (!w) return null;
  const ck = `wc:${w.water_key}`;
  const hit = cacheGet(ck);
  if (hit) return hit;
  const up = await upstreamOfBasin(w.outlet_basin_id);
  if (!up) return null;
  const out = {
    ...up,
    water_key: w.water_key,
    water_name: w.water_name,
    outlet_basin_id: w.outlet_basin_id,
  };
  cacheSet(ck, out);
  return out;
}

/** Kennzahlen zur Datenlage (Status / Admin). */
export async function hydroStatus() {
  const p = await getPool();
  const r = await p.query(`
    SELECT (SELECT count(*) FROM einfo.hydro_basins)::int                    AS basins,
           (SELECT count(*) FROM einfo.hydro_flowlines)::int                 AS flowlines,
           (SELECT count(*) FROM einfo.hydro_flowlines WHERE directed)::int  AS directed_flowlines,
           (SELECT count(*) FROM einfo.hydro_basin_edges)::int               AS edges
           ${hydroHasNames() ? ", (SELECT count(*) FROM einfo.hydro_basins WHERE water_name IS NOT NULL)::int AS named_basins" : ""}`);
  return { ...r.rows[0], water_names: hydroHasNames() };
}

/** Diagnose ohne 503-Filter: Verbindung, Schema, Tabelle, Anzahl (ohne Passwort). */
export async function hydroDiagnose() {
  const cfg = await loadConfig();
  const out = {
    host: cfg.host || "127.0.0.1",
    database: cfg.database || "(leer)",
    user: cfg.user || "(leer)",
    connected: false, schema: false, table: false, basins: null, water_names: false, error: null,
  };
  try {
    const p = await getPool();
    const r = await p.query(`SELECT to_regnamespace('einfo') IS NOT NULL AS schema,
                                    to_regclass('einfo.hydro_basins') IS NOT NULL AS tbl`);
    out.connected = true;
    out.schema = r.rows[0].schema;
    out.table = r.rows[0].tbl;
    if (out.table) {
      out.basins = (await p.query("SELECT count(*)::int AS n FROM einfo.hydro_basins")).rows[0].n;
      await hydroAvailable();
      out.water_names = hydroHasNames();
    }
  } catch (e) {
    out.error = e?.code ? `${e.code}: ${e.message}` : String(e?.message || e);
  }
  return out;
}

export async function closeHydroDb() {
  const old = pool;
  pool = null; poolKey = "";
  clearHydroCache();
  availability = { at: 0, ok: false, names: false };
  if (old) await old.end();
}
