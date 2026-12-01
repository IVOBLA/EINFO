-- 10_build_hydro_catchments.sql
-- Baut aus einfo.hydro_*_raw die Tabellen + Funktionen für Einzugsgebiete.
--
-- Aufruf:
--   psql -h 127.0.0.1 -U einfo -d einfo_osm -f 10_build_hydro_catchments.sql
-- Optional, wenn das Richtungsattribut fehlt, die Linien aber in Fließrichtung
-- digitalisiert sind (vorher mit 11_check_hydro.sql + Stichprobe prüfen!):
--   psql ... -v assume_digitized=1 -f 10_build_hydro_catchments.sql
--
-- Die Tabellen liegen im Schema einfo, hängen aber NICHT von planet_osm_* ab
-- -> ein OSM-Neuimport (03 --reimport, 06) lässt sie unverändert.
\set ON_ERROR_STOP on
\if :{?assume_digitized}
\else
  \set assume_digitized 0
\endif

CREATE EXTENSION IF NOT EXISTS postgis;

-- ============================================================
-- 0) ANPASSUNGSSTELLE: Mapping Rohspalten -> normierte Namen
--    Spaltennamen mit  \d einfo.hydro_basins_raw  /  \d einfo.hydro_flowlines_raw
--    prüfen und NUR HIER anpassen (ogr2ogr schreibt Spaltennamen klein).
-- ============================================================
-- DROP statt OR REPLACE: neue Spalten liegen vor geom, das kann OR REPLACE nicht
DROP VIEW IF EXISTS einfo.v_hydro_basins_src;
CREATE VIEW einfo.v_hydro_basins_src AS
SELECT COALESCE(NULLIF(hydroid::text, ''), 'generated_basin_' || ogc_fid::text) AS basin_id,
       NULLIF(btrim(geographicalname::text), '')         AS basin_name,  -- z. B. "Tiebel - vom Tiffner Bach bis zur Mündung ..."
       NULLIF(btrim(basinord_hydroord_order::text), '')  AS hzb_code,    -- HZB-Code (Gewässerordnung)
       geom
FROM einfo.hydro_basins_raw;

DROP VIEW IF EXISTS einfo.v_hydro_flowlines_src;
CREATE VIEW einfo.v_hydro_flowlines_src AS
SELECT COALESCE(NULLIF(hydroid::text, ''), 'generated_fl_' || ogc_fid::text) AS flowline_id,
       lower(COALESCE(flowdirection::text, ''))  AS flowdirection,
       NULLIF(startnode_href::text, '')          AS start_node,
       NULLIF(endnode_href::text, '')            AS end_node,
       lower(COALESCE(innetwork::text, ''))      AS in_network,
       NULLIF(btrim(geographicalname::text), '') AS water_name,          -- z. B. "Tiebel"
       geom
FROM einfo.hydro_flowlines_raw;

-- ============================================================
-- 1) Teileinzugsgebiete
-- ============================================================
DROP TABLE IF EXISTS einfo.hydro_basins CASCADE;
CREATE TABLE einfo.hydro_basins (
  basin_id          text PRIMARY KEY,
  geom              geometry(MultiPolygon, 4326) NOT NULL,
  area_km2          double precision NOT NULL,
  basin_name        text,   -- amtliche Bezeichnung des Teilgebiets (INSPIRE geographicalName)
  water_name        text,   -- zugeordnetes Gewässer (siehe Abschnitt 2b)
  water_name_source text,   -- 'basin' = aus basin_name, 'flowline' = längste benannte Gewässerlinie
  hzb_code          text,
  hzb_root          text,     -- 1. Teil des HZB-Codes = Gewässersystem (z. B. 2374222 = Ossiacher See/Tiebel)
  hzb_pos           int[],    -- Positionen je Ebene (ungerade = Hauptlauf-Abschnitt, gerade = Zubringer)
  hzb_level         int,      -- letzte Ebene mit Position <> 0 (0 = ganzes System)
  hzb_main          boolean,  -- true = Abschnitt des Hauptlaufs, false = Zubringer (siehe 2c)
  water_key         text      -- eindeutiges Gewässer: Name|System|Präfix (trennt gleichnamige Bäche)
);

-- Gewässer = Teil der Bezeichnung vor " - " ("Tiebel - vom Tiffner Bach ..." -> "Tiebel").
-- Bindestriche ohne Leerzeichen (z. B. "Groß-Bach") bleiben erhalten.
INSERT INTO einfo.hydro_basins (basin_id, geom, area_km2, basin_name, water_name, water_name_source, hzb_code)
SELECT DISTINCT ON (basin_id)
       basin_id, g, ST_Area(ST_Transform(g, 3416)) / 1e6,
       basin_name,
       NULLIF(btrim(split_part(basin_name, ' - ', 1)), ''),
       CASE WHEN NULLIF(btrim(split_part(basin_name, ' - ', 1)), '') IS NOT NULL THEN 'basin' END,
       hzb_code
FROM (
  SELECT basin_id, basin_name, hzb_code,
         ST_Multi(ST_CollectionExtract(ST_MakeValid(geom), 3)) AS g
  FROM einfo.v_hydro_basins_src
  WHERE geom IS NOT NULL
) s
WHERE g IS NOT NULL AND NOT ST_IsEmpty(g)
ORDER BY basin_id;

CREATE INDEX hydro_basins_geom_gix ON einfo.hydro_basins USING GIST (geom);

-- HZB-Code zerlegen: "2374222 12  1 0 0 0 0" -> root 2374222, pos {12,1,0,0,0,0}, level 2.
-- Gewässerordnung: je Ebene fortlaufend von der Quelle zur Mündung nummeriert; Abschnitte des
-- Hauptlaufs und einmündende Zubringer (mit Unterebenen) wechseln sich ab. Die Parität ist NICHT
-- verlässlich (Ossiacher See: See auf geraden, Zubringer auf ungeraden Positionen) -> 2c.
UPDATE einfo.hydro_basins
   SET hzb_root = (regexp_split_to_array(btrim(hzb_code), '\s+'))[1],
       hzb_pos  = ((regexp_split_to_array(btrim(hzb_code), '\s+'))[2:])::int[]
 WHERE hzb_code ~ '^\d+(\s+\d+)+$';
UPDATE einfo.hydro_basins b
   SET hzb_level = COALESCE((SELECT max(i) FROM generate_subscripts(b.hzb_pos, 1) i WHERE b.hzb_pos[i] <> 0), 0)
 WHERE hzb_pos IS NOT NULL;
CREATE INDEX hydro_basins_hzb_root_ix ON einfo.hydro_basins (hzb_root);

-- ============================================================
-- 2) Gewässerlinien mit Fließrichtung
--    INSPIRE LinkDirectionValue: inDirection | inOppositeDirection | bothDirections
--    (als Text oder als Codelist-URL). "inOppositeDirection" zuerst prüfen,
--    da es "direction" ebenfalls enthält.
-- ============================================================
DROP TABLE IF EXISTS einfo.hydro_flowlines CASCADE;
CREATE TABLE einfo.hydro_flowlines AS
SELECT flowline_id,
       CASE
         WHEN flowdirection ~ '(opposite|against|reverse|end_?to_?start|^-1$|^negative$)'           THEN 'reverse'
         WHEN flowdirection ~ '(both)'                                                              THEN 'unknown'
         WHEN flowdirection ~ '(indirection|in_direction|forward|start_?to_?end|^with|^1$|^true$|^positive$)' THEN 'forward'
         WHEN :assume_digitized = 1                                                                 THEN 'forward'
         ELSE 'unknown'
       END AS direction,
       start_node,
       end_node,
       in_network NOT IN ('0','false','f','no','n','nein') AS in_network_ok,
       water_name,
       ST_LineMerge(ST_Force2D(geom)) AS line
FROM einfo.v_hydro_flowlines_src
WHERE geom IS NOT NULL;

ALTER TABLE einfo.hydro_flowlines ADD COLUMN directed boolean
  GENERATED ALWAYS AS (direction <> 'unknown' AND in_network_ok) STORED;
CREATE INDEX hydro_flowlines_line_gix ON einfo.hydro_flowlines USING GIST (line);

-- ============================================================
-- 2b) Gewässer-Zuordnung für Teilgebiete ohne eigene Bezeichnung:
--     das benannte Gewässer mit der größten Lauflänge im Teilgebiet.
-- ============================================================
UPDATE einfo.hydro_basins b
   SET water_name = w.water_name,
       water_name_source = 'flowline'
  FROM (
    SELECT DISTINCT ON (b2.basin_id) b2.basin_id, f.water_name
      FROM einfo.hydro_basins b2
      JOIN einfo.hydro_flowlines f
        ON f.water_name IS NOT NULL AND f.line && b2.geom AND ST_Intersects(f.line, b2.geom)
     WHERE b2.water_name IS NULL
     GROUP BY b2.basin_id, f.water_name
     ORDER BY b2.basin_id, sum(ST_Length(ST_Intersection(f.line, b2.geom)::geography)) DESC
  ) w
 WHERE b.basin_id = w.basin_id;

-- Gewässer eindeutig machen: gleiche Namen (z. B. "Mühlbach") in verschiedenen Systemen/Zubringern trennen
UPDATE einfo.hydro_basins
   SET water_key = water_name || '|' || COALESCE(hzb_root, '') || '|' ||
                   COALESCE(array_to_string(hzb_pos[1:GREATEST(COALESCE(hzb_level, 0) - 1, 0)], '.'), '')
 WHERE water_name IS NOT NULL;

CREATE INDEX hydro_basins_water_name_ix ON einfo.hydro_basins (lower(water_name));
CREATE INDEX hydro_basins_water_key_ix ON einfo.hydro_basins (water_key);

-- ============================================================
-- 2c) Hauptlauf oder Zubringer? (je Teilgebiet auf seiner eigenen Ebene)
--     Hauptlauf, wenn: erste oder letzte Position dieser Ebene, ODER dasselbe Gewässer
--     kommt auf dieser Ebene an mehreren Positionen vor (Tiebel 1,3,…,13; See 14,16,…).
--     Sonst Zubringer (Teuchenbach, Steindorfer Bach, …).
-- ============================================================
UPDATE einfo.hydro_basins b
   SET hzb_main = (
         b.hzb_pos[b.hzb_level] = 1
      OR b.hzb_pos[b.hzb_level] = (
           SELECT max(x.hzb_pos[b.hzb_level]) FROM einfo.hydro_basins x
            WHERE x.hzb_root = b.hzb_root AND x.hzb_level >= b.hzb_level
              AND x.hzb_pos[1:b.hzb_level - 1] = b.hzb_pos[1:b.hzb_level - 1])
      OR (SELECT count(DISTINCT x.hzb_pos[b.hzb_level]) FROM einfo.hydro_basins x
           WHERE x.hzb_root = b.hzb_root AND x.hzb_level = b.hzb_level
             AND x.hzb_pos[1:b.hzb_level - 1] = b.hzb_pos[1:b.hzb_level - 1]
             AND x.water_name = b.water_name) >= 2)
 WHERE b.hzb_level > 0;

-- Je gerichteter, zusammenhängender Linie: Ober- und Unterlauf-Punkt (2 % / 98 %)
-- und das (kleinste) Teileinzugsgebiet, in dem diese Punkte liegen.
DROP TABLE IF EXISTS einfo.hydro_flowline_ends;
CREATE TABLE einfo.hydro_flowline_ends AS
WITH pts AS (
  SELECT flowline_id, start_node, end_node, direction,
         ST_LineInterpolatePoint(line, CASE WHEN direction = 'reverse' THEN 0.98 ELSE 0.02 END) AS up_pt,
         ST_LineInterpolatePoint(line, CASE WHEN direction = 'reverse' THEN 0.02 ELSE 0.98 END) AS down_pt,
         CASE WHEN direction = 'reverse' THEN end_node   ELSE start_node END AS up_node,
         CASE WHEN direction = 'reverse' THEN start_node ELSE end_node   END AS down_node
  FROM einfo.hydro_flowlines
  WHERE directed AND GeometryType(line) = 'LINESTRING'   -- Multi-Linien bewusst ausgelassen
)
SELECT p.flowline_id, p.up_node, p.down_node,
       (SELECT b.basin_id FROM einfo.hydro_basins b WHERE ST_Covers(b.geom, p.up_pt)   ORDER BY b.area_km2 LIMIT 1) AS up_basin,
       (SELECT b.basin_id FROM einfo.hydro_basins b WHERE ST_Covers(b.geom, p.down_pt) ORDER BY b.area_km2 LIMIT 1) AS down_basin
FROM pts p;

CREATE INDEX hydro_flowline_ends_up_node_ix ON einfo.hydro_flowline_ends (up_node);

-- ============================================================
-- 3) Kanten Oberlieger -> Unterlieger
--    (A) Eine Linie quert eine Gebietsgrenze: Gebiet am Oberlauf -> Gebiet am Unterlauf
--    (B) Linien enden genau an der Grenze: Unterlauf-Knoten von L1 = Oberlauf-Knoten von L2
--        -> Gebiet am Unterlauf von L1 -> Gebiet am Oberlauf von L2
--    (B) ist nötig, weil Gewässerlinien oft an Gebietsgrenzen geteilt sind und
--    dann keine einzelne Linie zwei Gebiete schneidet.
-- ============================================================
DROP TABLE IF EXISTS einfo.hydro_basin_edges;
CREATE TABLE einfo.hydro_basin_edges AS
SELECT DISTINCT from_basin_id, to_basin_id
FROM (
  SELECT up_basin AS from_basin_id, down_basin AS to_basin_id
  FROM einfo.hydro_flowline_ends
  WHERE up_basin IS NOT NULL AND down_basin IS NOT NULL AND up_basin <> down_basin
  UNION ALL
  SELECT a.down_basin, b.up_basin
  FROM einfo.hydro_flowline_ends a
  JOIN einfo.hydro_flowline_ends b ON b.up_node = a.down_node AND b.flowline_id <> a.flowline_id
  WHERE a.down_node IS NOT NULL
    AND a.down_basin IS NOT NULL AND b.up_basin IS NOT NULL
    AND a.down_basin <> b.up_basin
) e;

CREATE INDEX hydro_basin_edges_to_ix   ON einfo.hydro_basin_edges (to_basin_id);
CREATE INDEX hydro_basin_edges_from_ix ON einfo.hydro_basin_edges (from_basin_id);

-- ============================================================
-- 4) Funktionen
-- ============================================================
-- Teileinzugsgebiet eines Punktes (bei Überlappung das kleinste). Kein Nächster-Nachbar-Ersatz.
CREATE OR REPLACE FUNCTION einfo.hydro_basin_at(p_lon double precision, p_lat double precision)
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT basin_id FROM einfo.hydro_basins
  WHERE ST_Covers(geom, ST_SetSRID(ST_MakePoint(p_lon, p_lat), 4326))
  ORDER BY area_km2 ASC
  LIMIT 1;
$$;

-- Start-Gebiet + alle oberliegenden Gebiete.
-- Vorrang: HZB-Gewässerordnung (amtlich, zyklenfrei). Gebiet X liegt oberhalb von S, wenn
--   gleiches System, gleiche Positionen auf den Ebenen vor S.level und
--   - S ist Hauptlauf-Abschnitt (hzb_main): X.pos[level] zwischen 1 und S.pos[level]
--     (alle Abschnitte flussauf + alle dort einmündenden Zubringer samt Unterebenen)
--   - S ist Zubringer: X.pos[level] = S.pos[level] (nur dieser Zubringer)
-- Ohne HZB-Code: Rückfall auf die Kanten (UNION -> terminiert auch bei Zyklen).
-- Hinweis: Zufluss aus ANDEREN Systemen (z. B. Ossiacher See -> Drau) ist nicht enthalten.
DROP FUNCTION IF EXISTS einfo.hydro_upstream_ids(text) CASCADE;
CREATE FUNCTION einfo.hydro_upstream_ids(p_start text)
RETURNS TABLE (upstream_basin_id text) LANGUAGE plpgsql STABLE AS $$
DECLARE
  v_root text; v_pos int[]; v_lvl int; v_main boolean;
BEGIN
  SELECT hzb_root, hzb_pos, hzb_level, hzb_main INTO v_root, v_pos, v_lvl, v_main
    FROM einfo.hydro_basins WHERE basin_id = p_start;

  IF v_root IS NULL OR v_pos IS NULL THEN
    RETURN QUERY
      WITH RECURSIVE up(bid) AS (
        SELECT p_start
        UNION
        SELECT e.from_basin_id FROM einfo.hydro_basin_edges e JOIN up ON e.to_basin_id = up.bid
      )
      SELECT bid FROM up;
    RETURN;
  END IF;

  IF v_lvl = 0 THEN
    RETURN QUERY SELECT b.basin_id FROM einfo.hydro_basins b WHERE b.hzb_root = v_root;
    RETURN;
  END IF;

  RETURN QUERY
    SELECT b.basin_id
      FROM einfo.hydro_basins b
     WHERE b.hzb_root = v_root
       AND b.hzb_pos IS NOT NULL
       AND b.hzb_pos[1:v_lvl - 1] = v_pos[1:v_lvl - 1]
       AND CASE WHEN COALESCE(v_main, false)
                THEN b.hzb_pos[v_lvl] BETWEEN 1 AND v_pos[v_lvl]
                ELSE b.hzb_pos[v_lvl] = v_pos[v_lvl] END
    UNION
    SELECT p_start;
END;
$$;

-- Gesamtes oberliegendes Einzugsgebiet als eine Geometrie (für die Karte; teuer)
CREATE OR REPLACE FUNCTION einfo.hydro_catchment_geom(p_start text)
RETURNS geometry LANGUAGE sql STABLE AS $$
  SELECT ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_Union(b.geom)), 3))
  FROM einfo.hydro_basins b
  JOIN einfo.hydro_upstream_ids(p_start) u ON u.upstream_basin_id = b.basin_id;
$$;

-- Kennzahlen ohne Union (schnell, für die KI)
CREATE OR REPLACE FUNCTION einfo.hydro_catchment_stats(p_start text)
RETURNS TABLE (basin_count int, area_km2 double precision) LANGUAGE sql STABLE AS $$
  SELECT count(*)::int, COALESCE(sum(b.area_km2), 0)
  FROM einfo.hydro_basins b
  JOIN einfo.hydro_upstream_ids(p_start) u ON u.upstream_basin_id = b.basin_id;
$$;

-- ============================================================
-- 5) Gewässer-Übersicht: je Gewässer der Auslauf (Teilgebiet mit größtem Einzugsgebiet)
--    und das gesamte Einzugsgebiet an der Mündung. Für Suche, Karte und Chatbot.
-- ============================================================
DROP TABLE IF EXISTS einfo.hydro_waters;
CREATE TABLE einfo.hydro_waters AS
WITH c AS (
  SELECT b.water_key, b.basin_id, s.area_km2 AS catch_km2, s.basin_count AS catch_n
    FROM einfo.hydro_basins b
   CROSS JOIN LATERAL einfo.hydro_catchment_stats(b.basin_id) s
   WHERE b.water_key IS NOT NULL
), o AS (
  SELECT DISTINCT ON (water_key) water_key, basin_id AS outlet_basin_id, catch_km2, catch_n
    FROM c
   ORDER BY water_key, catch_km2 DESC, basin_id
)
SELECT o.water_key,
       max(b.water_name)        AS water_name,
       max(b.hzb_root)          AS hzb_root,
       o.outlet_basin_id,
       count(*)::int            AS own_basin_count,
       sum(b.area_km2)          AS own_area_km2,
       o.catch_n                AS catchment_basin_count,
       o.catch_km2              AS catchment_area_km2,
       ST_Envelope(ST_Collect(b.geom)) AS bbox
  FROM o JOIN einfo.hydro_basins b USING (water_key)
 GROUP BY o.water_key, o.outlet_basin_id, o.catch_km2, o.catch_n;

ALTER TABLE einfo.hydro_waters ADD PRIMARY KEY (water_key);
CREATE INDEX hydro_waters_name_ix ON einfo.hydro_waters (lower(water_name));

ANALYZE einfo.hydro_basins; ANALYZE einfo.hydro_flowlines; ANALYZE einfo.hydro_basin_edges; ANALYZE einfo.hydro_waters;
