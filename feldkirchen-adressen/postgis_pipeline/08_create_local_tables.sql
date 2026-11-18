-- 08_create_local_tables.sql
-- Eigene (lokale) Tabellen, die von einem OSM-Neuimport NICHT berührt werden.
--
-- Warum eigenes Schema?
--   03_import_osm2pgsql.sh --reimport löscht planet_osm_* mit CASCADE
--   -> dabei fallen alle Views in Schema "einfo" weg und werden in 06 neu erstellt.
--   Tabellen in "einfo_local" hängen nicht von planet_osm_* ab und bleiben erhalten.
--
-- Idempotent: kann beliebig oft ausgeführt werden.
-- Der Chatbot legt die Tabelle zusätzlich selbst an (geo/local_places.js), falls dieser
-- Schritt nicht gelaufen ist.

CREATE SCHEMA IF NOT EXISTS einfo_local;

-- Orte/Adressen aus der Websuche, vom Benutzer als hilfreich bestätigt
CREATE TABLE IF NOT EXISTS einfo_local.web_places (
  id            BIGSERIAL PRIMARY KEY,
  name          TEXT,
  category_norm TEXT NOT NULL DEFAULT 'web:address',
  street        TEXT NOT NULL,
  housenumber   TEXT,
  postcode      TEXT,
  city          TEXT,
  address_full  TEXT,
  municipality  TEXT,
  lat           DOUBLE PRECISION NOT NULL,
  lon           DOUBLE PRECISION NOT NULL,
  geom          geometry(Point, 4326) NOT NULL,
  geocoder      TEXT,              -- 'osm' (Abgleich einfo.addr_src) | 'nominatim'
  source_url    TEXT,
  source_title  TEXT,
  confirmed_by  TEXT,              -- Rolle, die "Hilfreich" bestätigt hat
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS web_places_uniq
  ON einfo_local.web_places (lower(street), lower(coalesce(housenumber,'')), coalesce(postcode,''), lower(coalesce(name,'')));

CREATE INDEX IF NOT EXISTS web_places_geom_gix
  ON einfo_local.web_places USING GIST (geom);
