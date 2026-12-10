-- The chatbot may add confirmed local addresses; the imported references
-- remain immutable. Coordinates and geometry are kept consistent here.
CREATE FUNCTION einfo_local.confirm_web_place(
  p_name text,p_street text,p_housenumber text,p_postcode text,p_city text,
  p_address_full text,p_municipality text,p_lat double precision,p_lon double precision,
  p_geocoder text,p_source_url text,p_source_title text,p_confirmed_by text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  municipality_name text := p_municipality;
BEGIN
  IF p_street IS NULL OR length(btrim(p_street)) NOT BETWEEN 1 AND 300
    OR p_confirmed_by IS NULL OR length(btrim(p_confirmed_by)) NOT BETWEEN 1 AND 200
    OR p_lat IS NULL OR p_lon IS NULL OR NOT (p_lat BETWEEN -90 AND 90 AND p_lon BETWEEN -180 AND 180)
    OR length(coalesce(p_name,''))>300 OR length(coalesce(p_housenumber,''))>100
    OR length(coalesce(p_postcode,''))>30 OR length(coalesce(p_city,''))>300
    OR length(coalesce(p_address_full,''))>1000 OR length(coalesce(p_municipality,''))>300
    OR length(coalesce(p_geocoder,''))>100 OR length(coalesce(p_source_url,''))>4000
    OR length(coalesce(p_source_title,''))>1000 THEN
    RAISE EXCEPTION 'Ungültige bestätigte lokale Adresse' USING ERRCODE='22023';
  END IF;
  IF municipality_name IS NULL AND to_regclass('einfo.municipalities') IS NOT NULL THEN
    BEGIN
      SELECT m.name INTO municipality_name FROM einfo.municipalities m
        WHERE public.ST_Contains(m.geom,public.ST_SetSRID(public.ST_MakePoint(p_lon,p_lat),4326)) LIMIT 1;
    EXCEPTION WHEN undefined_column OR undefined_table THEN
      municipality_name := NULL;
    END;
  END IF;
  INSERT INTO einfo_local.web_places
    (name,street,housenumber,postcode,city,address_full,municipality,lat,lon,geom,geocoder,source_url,source_title,confirmed_by)
  VALUES (p_name,p_street,p_housenumber,p_postcode,p_city,p_address_full,coalesce(municipality_name,p_city),
    p_lat,p_lon,public.ST_SetSRID(public.ST_MakePoint(p_lon,p_lat),4326),p_geocoder,p_source_url,p_source_title,p_confirmed_by)
  ON CONFLICT (lower(street),lower(coalesce(housenumber,'')),coalesce(postcode,''),lower(coalesce(name,'')))
  DO UPDATE SET source_url=EXCLUDED.source_url,source_title=EXCLUDED.source_title,updated_at=now();
END;
$$;
REVOKE ALL ON FUNCTION einfo_local.confirm_web_place(text,text,text,text,text,text,text,double precision,double precision,text,text,text,text) FROM PUBLIC;
