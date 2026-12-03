\ir geo_target.sql
-- 11_check_hydro.sql
-- Prüfungen nach jedem Hydro-Import (09 + 10).
-- psql -h 127.0.0.1 -U einfo_geo_importer -d einfo_geo -f 11_check_hydro.sql

-- 1) Daten vorhanden  (Erwartung: alle > 0; edges = 0 -> Fließrichtung/Spaltenmapping prüfen)
SELECT 'basins' AS tabelle, count(*) FROM einfo.hydro_basins
UNION ALL SELECT 'flowlines',          count(*) FROM einfo.hydro_flowlines
UNION ALL SELECT 'directed_flowlines', count(*) FROM einfo.hydro_flowlines WHERE directed
UNION ALL SELECT 'edges',              count(*) FROM einfo.hydro_basin_edges;

-- 1b) Verteilung der Fließrichtung (viele 'unknown' -> Mapping in 10_ prüfen)
SELECT direction, in_network_ok, count(*) FROM einfo.hydro_flowlines GROUP BY 1, 2 ORDER BY 1, 2;

-- 2) Feldkirchen (14.0958, 46.7237) liegt in einem Teileinzugsgebiet  (Erwartung: nicht NULL)
SELECT einfo.hydro_basin_at(14.0958, 46.7237) AS basin_id;

-- 3) Oberliegendes Gebiet für dieses Teilgebiet  (Erwartung: basin_count >= 1, area_km2 > 0)
SELECT * FROM einfo.hydro_catchment_stats(einfo.hydro_basin_at(14.0958, 46.7237));

-- 4) Überlappen sich Teileinzugsgebiete? (Voraussetzung für die Flächensumme)
--    Erwartung: 0 oder sehr klein. Viele Treffer -> Flächensumme unzulässig.
SELECT count(*) AS ueberlappende_paare
FROM einfo.hydro_basins a JOIN einfo.hydro_basins b
  ON a.basin_id < b.basin_id AND a.geom && b.geom
 AND ST_Area(ST_Intersection(a.geom, b.geom)::geography) > 1000;

-- 5) Flächen-Plausibilität: Summe der Teilflächen = Fläche der Vereinigung (Stichprobe)
WITH s AS (SELECT einfo.hydro_basin_at(14.0958, 46.7237) AS b)
SELECT (SELECT area_km2 FROM einfo.hydro_catchment_stats((SELECT b FROM s))) AS summe_km2,
       ST_Area(ST_Transform(einfo.hydro_catchment_geom((SELECT b FROM s)), 3416)) / 1e6 AS union_km2;

-- 6) Zyklen im Graphen (Erwartung: 0). Gebiete, die oberhalb von sich selbst liegen:
SELECT count(*) AS gebiete_in_zyklen
FROM einfo.hydro_basins b
WHERE EXISTS (
  SELECT 1 FROM einfo.hydro_basin_edges e
  WHERE e.to_basin_id = b.basin_id
    AND b.basin_id IN (SELECT upstream_basin_id FROM einfo.hydro_upstream_ids(e.from_basin_id))
);

-- 6b) Gewässer-Zuordnung (Erwartung: ohne_gewaesser klein; Feldkirchen -> Tiebel)
SELECT COALESCE(water_name_source, 'ohne_gewaesser') AS quelle, count(*) FROM einfo.hydro_basins GROUP BY 1 ORDER BY 1;
SELECT basin_id, water_name, basin_name FROM einfo.hydro_basins
 WHERE basin_id = einfo.hydro_basin_at(14.0958, 46.7237);

-- 6c) Einzugsgebiet nach HZB-Gewässerordnung (Erwartung Tiebel an der Mündung ≈ 86,5 km²)
SELECT water_name, hzb_root, own_basin_count, round(catchment_area_km2::numeric, 1) AS einzugsgebiet_km2
  FROM einfo.hydro_waters WHERE water_name IN ('Tiebel', 'Ossiacher See', 'Seebach') ORDER BY 1;
--     Hinweis: Abschnitt 6 (Zyklen) prüft nur die Kanten; diese dienen nur noch als
--     Rückfall für Teilgebiete ohne HZB-Code.

-- 7) Inhaltliche Plausibilität (manuell, einmalig):
--    Für 2-3 bekannte Pegel die ermittelte Einzugsgebietsfläche mit der amtlichen
--    Pegel-Einzugsgebietsgröße (eHYD / Hydrographisches Jahrbuch) vergleichen.
