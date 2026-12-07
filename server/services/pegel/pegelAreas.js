/**
 * Pegel – räumliche Zuordnung (PostGIS, optional):
 *  - Teilgebiet am Pegel (einfo.hydro_basin_at) und Einzugsgebiet oberhalb (einfo.hydro_catchment_stats)
 *  - Rasterpunkte des Wetters im Einzugsgebiet oberhalb (für den Gebietsniederschlag je Pegel)
 * Fehlen die Hydro-Tabellen oder ist PostGIS nicht erreichbar, bleibt die Zuordnung leer –
 * Pegelstände funktionieren trotzdem.
 */
import { geoPool } from "../../db/runtime.mjs";

export function initPegelAreas() {}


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
    const p = geoPool;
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


// Batch the directed network lookup. Only distinct confirmed oberliegende
// Teileinzugsgebiete qualify; outside stations in the same target basin cannot
// be proven upstream at this dataset's resolution and are left out.
let scopeCache=null;
export async function readUpstreamPegelKeys(bbox,stations,{pool=geoPool,now=Date.now()}={}){
  const candidates=stations.map(s=>({id:String(s.key),lon:s.point[0],lat:s.point[1]}))
    .sort((a,b)=>a.id.localeCompare(b.id));
  const key=JSON.stringify([bbox,candidates]);
  if(pool===geoPool&&scopeCache?.key===key&&now-scopeCache.at<5*60_000)return scopeCache.value;
  try{
    const {rows}=await pool.query(`WITH area AS (
        SELECT ST_MakeEnvelope($1,$2,$3,$4,4326) AS geom
      ), targets AS MATERIALIZED (
        SELECT b.basin_id FROM einfo.hydro_basins b CROSS JOIN area a
          WHERE b.geom && a.geom AND ST_Relate(b.geom,a.geom,'T********')
      ), upstream AS MATERIALIZED (
        SELECT DISTINCT u.upstream_basin_id AS basin_id FROM targets t
          CROSS JOIN LATERAL einfo.hydro_upstream_ids(t.basin_id) u
      ), gauge AS (
        SELECT x.id,einfo.hydro_basin_at(x.lon,x.lat) AS basin_id
          FROM json_to_recordset($5::json) x(id text,lon float8,lat float8)
      )
      SELECT EXISTS(SELECT 1 FROM targets) AS available,
        COALESCE((SELECT array_agg(g.id ORDER BY g.id) FROM gauge g
          JOIN upstream u USING(basin_id) WHERE NOT EXISTS
            (SELECT 1 FROM targets t WHERE t.basin_id=g.basin_id)),ARRAY[]::text[]) AS keys`,
      [...bbox,JSON.stringify(candidates)]);
    const value={available:rows[0]?.available===true,keys:rows[0]?.keys??[]};
    if(pool===geoPool)scopeCache={key,at:now,value};
    return value;
  }catch{
    return {available:false,keys:[]};
  }
}
