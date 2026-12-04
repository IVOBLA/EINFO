-- Extensions only in the geographic database, even without an OSM import.
CREATE EXTENSION postgis;
CREATE EXTENSION hstore;
CREATE SCHEMA einfo;
CREATE SCHEMA einfo_local;
CREATE TABLE einfo_local.web_places (
  id bigserial PRIMARY KEY,
  name text,
  category_norm text NOT NULL DEFAULT 'web:address',
  street text NOT NULL,
  housenumber text, postcode text, city text, address_full text, municipality text,
  lat double precision NOT NULL CHECK(lat BETWEEN -90 AND 90),
  lon double precision NOT NULL CHECK(lon BETWEEN -180 AND 180),
  geom public.geometry(Point,4326) NOT NULL,
  geocoder text, source_url text, source_title text, confirmed_by text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX web_places_uniq ON einfo_local.web_places
  (lower(street),lower(coalesce(housenumber,'')),coalesce(postcode,''),lower(coalesce(name,'')));
CREATE INDEX web_places_geom_gix ON einfo_local.web_places USING gist(geom);
