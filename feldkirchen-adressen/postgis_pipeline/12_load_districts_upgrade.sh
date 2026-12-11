#!/usr/bin/env bash
# Populate only district boundaries on an existing Geo installation.
set -euo pipefail
umask 077
source "$(dirname "${BASH_SOURCE[0]}")/geo_target.sh"
geo_target
cd "$(dirname "${BASH_SOURCE[0]}")"
work="$(mktemp -d)"
raw="district_upgrade_$(date +%s)_$$"
export PGPASSWORD="$EINFO_DB_PASS"
PSQL=(psql -X -q -v ON_ERROR_STOP=1 -h "$EINFO_DB_HOST" -p "$EINFO_DB_PORT" -U "$EINFO_DB_USER" -d "$EINFO_DB_NAME")
cleanup() {
  "${PSQL[@]}" -c "DROP TABLE IF EXISTS einfo.$raw" >/dev/null 2>&1 || true
  rm -rf -- "$work"
}
trap cleanup EXIT
pbf="${1:-}"
geojson="$work/districts.geojson"
has_districts() {
  jq -e 'any(.features[]; (.properties.admin_level|tostring) == "6" and (.geometry.type == "Polygon" or .geometry.type == "MultiPolygon"))' "$1" >/dev/null
}
if [[ -z "$pbf" && -s tmp/municipalities_admin8.geojson ]] && has_districts tmp/municipalities_admin8.geojson; then
  geojson=tmp/municipalities_admin8.geojson
else
  if [[ -z "$pbf" ]]; then
    shopt -s nullglob
    candidates=(tmp/AT-*-latest.osm.pbf)
    if [[ ${#candidates[@]} == 1 ]]; then pbf="${candidates[0]}"; fi
  fi
  if [[ -z "$pbf" ]]; then
    pbf="$work/austria-latest.osm.pbf"
    curl -fL --retry 3 --connect-timeout 20 -o "$pbf" https://download.geofabrik.de/europe/austria-latest.osm.pbf
  fi
  [[ -s "$pbf" ]] || { echo "Bezirksimport: PBF fehlt." >&2; exit 1; }
  osmium tags-filter "$pbf" r/admin_level=6 -o "$work/districts.osm.pbf" --overwrite
  osmium export "$work/districts.osm.pbf" --geometry-types=polygon -f geojson -o "$geojson" --overwrite
fi
ogr2ogr -f PostgreSQL "PG:dbname=$EINFO_DB_NAME user=$EINFO_DB_USER host=$EINFO_DB_HOST port=$EINFO_DB_PORT" "$geojson" \
  -nln "einfo.$raw" -nlt PROMOTE_TO_MULTI -lco GEOMETRY_NAME=geom -lco SCHEMA=einfo -t_srs EPSG:4326
"${PSQL[@]}" --single-transaction <<SQL
CREATE TABLE IF NOT EXISTS einfo.districts (
  name text NOT NULL,
  geom geometry(MultiPolygon,4326) NOT NULL
);
INSERT INTO einfo.districts(name,geom)
SELECT trim(name), ST_Multi(ST_CollectionExtract(ST_MakeValid(geom),3))
FROM einfo.$raw
WHERE admin_level::text='6' AND nullif(trim(name),'') IS NOT NULL
  AND NOT ST_IsEmpty(ST_CollectionExtract(ST_MakeValid(geom),3))
  AND NOT EXISTS (SELECT 1 FROM einfo.districts);
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM einfo.districts) THEN
    RAISE EXCEPTION 'Keine gültigen Bezirksgrenzen in der Importquelle';
  END IF;
END \$\$;
CREATE INDEX IF NOT EXISTS idx_districts_geom ON einfo.districts USING GIST(geom);
SQL
echo "Bezirksgrenzen ergänzt; übrige Geo-Daten bleiben unverändert."
