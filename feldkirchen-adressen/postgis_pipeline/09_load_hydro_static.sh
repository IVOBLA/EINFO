#!/usr/bin/env bash
# 09_load_hydro_static.sh
# Lädt INSPIRE-Hydro-Daten (Teileinzugsgebiete + Gewässerlinien) nach einfo.hydro_*_raw.
# Eigenständig: keine Abhängigkeit zu anderen Projekten, Quelle ist direkt der
# INSPIRE-Downloaddienst Wasser (inspire.lfrz.gv.at).
#
# Voraussetzung: 00-02 ausgeführt, gdal-bin (ogr2ogr/ogrinfo), curl, unzip, psql.
# Danach: psql -f 10_build_hydro_catchments.sql, Prüfung: psql -f 11_check_hydro.sql
set -euo pipefail

EINFO_DB_NAME="${EINFO_DB_NAME:-einfo_osm}"
EINFO_DB_USER="${EINFO_DB_USER:-einfo}"
EINFO_DB_HOST="${EINFO_DB_HOST:-127.0.0.1}"
EINFO_DB_PORT="${EINFO_DB_PORT:-5432}"
: "${EINFO_DB_PASS:?EINFO_DB_PASS muss gesetzt sein}"

BASINS_URL="${HYDRO_DRAINAGEBASIN_GDB_URL:-https://inspire.lfrz.gv.at/000801/ds/AT_DRAINAGEBASIN_GDB.zip}"
FLOW_URL="${HYDRO_FLOWLINES_GDB_URL:-https://inspire.lfrz.gv.at/000801/ds/AT_WATERCOURSELINK_GDB.zip}"
# Ausschnitt: west south east north (EPSG:4326) = Kärnten + Puffer
BBOX="${HYDRO_BBOX:-12.6 46.36 15.2 47.18}"
# Optional: Layer explizit vorgeben (sonst Autodetektion per ogrinfo)
BASINS_LAYER="${HYDRO_BASINS_LAYER:-}"
FLOW_LAYER="${HYDRO_FLOW_LAYER:-}"

WORK="${HYDRO_WORK_DIR:-$(cd "$(dirname "$0")" && pwd)/tmp/hydro}"
mkdir -p "$WORK"

for t in curl unzip ogrinfo ogr2ogr psql; do
  command -v "$t" >/dev/null 2>&1 || { echo "FEHLER: $t fehlt (apt-get install gdal-bin unzip curl postgresql-client)" >&2; exit 1; }
done

# Passwort nur über die Umgebung (nicht in der Kommandozeile -> nicht in 'ps' sichtbar)
export PGPASSWORD="$EINFO_DB_PASS"
PG_CONN="PG:dbname=${EINFO_DB_NAME} user=${EINFO_DB_USER} host=${EINFO_DB_HOST} port=${EINFO_DB_PORT}"
PSQL=(psql -h "$EINFO_DB_HOST" -p "$EINFO_DB_PORT" -U "$EINFO_DB_USER" -d "$EINFO_DB_NAME" -v ON_ERROR_STOP=1)

# Gibt NUR den Datensatz-Pfad auf stdout aus, alle Meldungen auf stderr
# (sonst landet "Download ..." in der Variable des Aufrufers).
fetch_and_unzip() {   # $1=url $2=name
  local zip="$WORK/$2.zip" dir="$WORK/$2"
  if [ ! -s "$zip" ]; then
    echo "  Download $1" >&2
    curl -fL --retry 2 --connect-timeout 20 -o "$zip" "$1" >&2
  fi
  if ! unzip -tq "$zip" >/dev/null 2>&1; then
    echo "FEHLER: $zip ist kein gültiges ZIP (Download erneut versuchen)" >&2
    rm -f "$zip"; exit 1
  fi
  # exit nötig: set -e greift in $( … ) nicht -> sonst still alter Stand
  rm -rf "$dir" || { echo "FEHLER: $dir nicht löschbar (Besitzer prüfen: sudo chown -R \$USER $WORK)" >&2; exit 1; }
  mkdir -p "$dir"; unzip -oq "$zip" -d "$dir"
  local ds
  ds="$(find "$dir" -maxdepth 3 -name '*.gdb' -type d | head -n1)"
  [ -z "$ds" ] && ds="$(find "$dir" -maxdepth 3 \( -name '*.gpkg' -o -name '*.gml' \) | head -n1)"
  [ -z "$ds" ] && { echo "FEHLER: kein Datensatz in $zip" >&2; exit 1; }
  echo "$ds"
}

pick_layer() {        # $1=dataset $2=regex
  local names=""
  # JSON (GDAL >= 3.7) listet ALLE Layer, auch solche in Feature-Datasets (Gruppen) einer FileGDB.
  if command -v jq >/dev/null 2>&1; then
    names="$(ogrinfo -json -ro "$1" 2>/dev/null | jq -r '.layers[]?.name' 2>/dev/null || true)"
  fi
  if [ -z "$names" ]; then
    # Textausgabe: "1: name (Typ)" bzw. bei Gruppen "Layer: name (Typ)" (eingerückt).
    # Das alte Muster kannte nur "1: name" -> Layer in Feature-Datasets wurden nie gefunden.
    names="$(ogrinfo -ro "$1" 2>/dev/null | sed -nE 's/^[[:space:]]*([0-9]+|Layer):[[:space:]]+([^ ]+).*/\2/p' || true)"
  fi
  printf '%s\n' "$names" | grep -iE "$2" | head -n1 || true
}

load_layer() {        # $1=dataset $2=layer $3=zieltabelle (im Schema einfo)
  "${PSQL[@]}" -q -c "DROP TABLE IF EXISTS einfo.$3 CASCADE;"
  # Tabellenname OHNE Schema-Präfix + SCHEMA-Option (sonst entsteht ggf. "einfo"."einfo.xyz")
  # shellcheck disable=SC2086
  ogr2ogr -f PostgreSQL "$PG_CONN" "$1" "$2" \
    -nln "$3" -lco SCHEMA=einfo -lco GEOMETRY_NAME=geom -lco FID=ogc_fid \
    -nlt PROMOTE_TO_MULTI -dim XY \
    -t_srs EPSG:4326 -spat_srs EPSG:4326 -spat $BBOX \
    -skipfailures
}

echo "=== [09] Hydro-Daten (INSPIRE) laden ==="

echo "  [1/2] Teileinzugsgebiete"
BDS="$(fetch_and_unzip "$BASINS_URL" basins)"
[ -z "$BASINS_LAYER" ] && BASINS_LAYER="$(pick_layer "$BDS" 'drainagebasin|catchment|basin')"
[ -z "$BASINS_LAYER" ] && { echo "FEHLER: Basin-Layer nicht gefunden. Layerliste: ogrinfo -ro '$BDS' – Layer dann per HYDRO_BASINS_LAYER=<name> vorgeben" >&2; exit 1; }
echo "    Datensatz: $BDS"
echo "    Layer:     $BASINS_LAYER"
load_layer "$BDS" "$BASINS_LAYER" hydro_basins_raw

echo "  [2/2] Gewässerlinien"
FDS="$(fetch_and_unzip "$FLOW_URL" flowlines)"
[ -z "$FLOW_LAYER" ] && FLOW_LAYER="$(pick_layer "$FDS" 'watercourselink|link')"
[ -z "$FLOW_LAYER" ] && { echo "FEHLER: Flowline-Layer nicht gefunden. Layerliste: ogrinfo -ro '$FDS' – Layer dann per HYDRO_FLOW_LAYER=<name> vorgeben" >&2; exit 1; }
echo "    Datensatz: $FDS"
echo "    Layer:     $FLOW_LAYER"
load_layer "$FDS" "$FLOW_LAYER" hydro_flowlines_raw

"${PSQL[@]}" -At -c "
  SELECT 'basins_raw=' || count(*) FROM einfo.hydro_basins_raw;
  SELECT 'flowlines_raw=' || count(*) FROM einfo.hydro_flowlines_raw;"

echo ""
echo "  Spalten prüfen (einmalig, Mapping steht am Anfang von 10_build_hydro_catchments.sql):"
echo "    psql -c '\\d einfo.hydro_basins_raw'   psql -c '\\d einfo.hydro_flowlines_raw'"
echo "[09] Rohdaten geladen. Als nächstes: psql -f 10_build_hydro_catchments.sql"
