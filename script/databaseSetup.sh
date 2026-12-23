#!/usr/bin/env bash
# Root-only local cluster provisioning and Geo operations.
set -euo pipefail
umask 077
[[ $EUID == 0 ]] || { echo "Datenbanksetup benötigt root." >&2; exit 1; }
# Never execute with xtrace enabled: importer password is held in the environment.
set +x
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NODE="$(command -v node)"
PRIVATE=/etc/einfo/database
BOOTSTRAP="$PRIVATE/bootstrap.json"
RUNTIME="$PRIVATE/runtime.env"
IMPORT="$PRIVATE/import.env"
WMS="$PRIVATE/wms.env"
die(){ echo "EINFO-DB: $*" >&2; exit 1; }
[[ ! -L /etc/einfo && ! -L "$PRIVATE" ]] || die "Unsicherer Bootstrap-Pfad."
install -d -o root -g root -m 700 "$PRIVATE"
[[ "$(stat -c '%u' /etc/einfo)" == 0 && ! "$(stat -c '%a' /etc/einfo)" =~ [2367][0-7]$ && ! "$(stat -c '%a' /etc/einfo)" =~ [2367]$ ]] || die "Unsicheres Bootstrap-Elternverzeichnis."
[[ "$(stat -c '%u:%a' "$PRIVATE")" == 0:700 ]] || die "Ungeschützter Bootstrap-Pfad."
secure_file(){
  [[ -f "$1" && ! -L "$1" && "$(stat -c '%u:%a' "$1")" == 0:600 ]]
}
[[ ! -L "$PRIVATE/setup.lock" ]] || die "Unsichere Sperrdatei."
exec 9>"$PRIVATE/setup.lock"
flock -n 9 || die "Eine Datenbankinstallation oder ein Import läuft bereits."
for file in "$BOOTSTRAP" "$RUNTIME" "$IMPORT" "$WMS"; do
  if [[ -e "$file" || -L "$file" ]]; then secure_file "$file" || die "Unsichere Bootstrap-Datei."; fi
done
mode="${1:-}"
case "$mode" in
  install|upgrade|recovery)
    [[ "$mode" != upgrade || -s "$BOOTSTRAP" ]] || die "Keine Drei-Datenbank-Installation; Neuinstallation erforderlich."
    if [[ ! -e "$BOOTSTRAP" && ( -e "$RUNTIME" || -e "$IMPORT" || -e "$WMS" ) ]]; then die "Unvollständiger Bootstrap."; fi
    tmp="$(mktemp "$PRIVATE/.bootstrap.XXXXXXXX")"
    runtime_tmp="$(mktemp "$PRIVATE/.runtime.XXXXXXXX")"
    import_tmp="$(mktemp "$PRIVATE/.import.XXXXXXXX")"
    wms_tmp="$(mktemp "$PRIVATE/.wms.XXXXXXXX")"
    stage="$(mktemp -d /var/tmp/einfo-db-installer.XXXXXXXX)"
    trap 'rm -f -- "$tmp" "$runtime_tmp" "$import_tmp" "$wms_tmp"; rm -rf -- "$stage"' EXIT
    node "$DIR/server/scripts/stageDatabaseInstaller.mjs" "$stage"
    chown -R root:postgres "$stage"
    chmod -R u=rwX,g=rX,o= "$stage"
    input=/dev/null
    [[ ! -e "$BOOTSTRAP" ]] || input="$BOOTSTRAP"
    provision_mode="$mode"
    if [[ "$mode" == recovery ]]; then
      [[ -n "${2:-}" ]] && secure_file "$2" || die "Geschützter Recovery-Bootstrap erforderlich."
      if [[ -e "$BOOTSTRAP" ]]; then
        cmp -s -- "$BOOTSTRAP" "$2" || die "Recovery-Bootstrap weicht vom bereits installierten Bootstrap ab."
        provision_mode=recovery-resume
      fi
      input="$2"
    fi
    # postgres peer authentication; no inherited PG environment or passwords in argv.
    runuser -u postgres -- env -i PATH=/usr/bin:/bin "$NODE" "$stage/server/scripts/provisionDatabases.mjs" "$provision_mode" <"$input" >"$tmp" ||
      die "Datenbankprüfung/Provisionierung fehlgeschlagen; vorhandene Dateien bleiben erhalten."
    node "$DIR/server/scripts/provisionDatabases.mjs" runtime <"$tmp" >"$runtime_tmp"
    node "$DIR/server/scripts/provisionDatabases.mjs" import <"$tmp" >"$import_tmp"
    node "$DIR/server/scripts/provisionDatabases.mjs" wms <"$tmp" >"$wms_tmp"
    # The canonical bootstrap is published first; rerun can regenerate the projections.
    mv -f -- "$tmp" "$BOOTSTRAP"
    mv -f -- "$runtime_tmp" "$RUNTIME"
    mv -f -- "$import_tmp" "$IMPORT"
    mv -f -- "$wms_tmp" "$WMS"
    # Existing managed services must receive the same protected environment
    # as a fresh installation. Never expose runtime credentials to WMS.
    if [[ "$mode" == upgrade && -d /run/systemd/system ]]; then
      changed=0
      for service in kanban-server kanban-wms; do
        [[ -f "/etc/systemd/system/$service.service" ]] || continue
        dropin="/etc/systemd/system/$service.service.d"
        [[ ! -L "$dropin" ]] || die "Unsicherer systemd-Dropin-Pfad."
        install -d -o root -g root -m 755 "$dropin"
        unit_tmp="$(mktemp "$dropin/.einfo-db-env.XXXXXXXX")"
        if [[ "$service" == kanban-server ]]; then
          printf '[Service]\nEnvironmentFile=%s\nEnvironment=EINFO_BACKUP_BOOTSTRAP_ENVELOPE=/var/lib/einfo-backup/bootstrap.gpg\n' "$RUNTIME" >"$unit_tmp"
          unit_name=10-einfo-db-runtime.conf
        else
          printf '[Service]\nEnvironmentFile=%s\n' "$WMS" >"$unit_tmp"
          unit_name=10-einfo-wms-catalog.conf
        fi
        chmod 644 "$unit_tmp"
        mv -f -- "$unit_tmp" "$dropin/$unit_name"
        changed=1
      done
      if [[ "$changed" == 1 ]]; then systemctl daemon-reload; fi
    fi
    if [[ -d /run/systemd/system ]]; then
      app_user=""
      if [[ -f /etc/systemd/system/kanban-server.service ]]; then
        app_user="$(systemctl show -p User --value kanban-server.service)"
      fi
      if [[ -z "$app_user" ]] && id bfkdo >/dev/null 2>&1; then app_user=bfkdo; fi
      # Low-level provisioning without an application account has no web
      # service to authorize. Fullsetup creates bfkdo before provisioning.
      if [[ -n "$app_user" ]]; then bash "$DIR/script/installRestoreWorker.sh" "$app_user"; fi
    fi
    echo "EINFO-DB: Core, Config, Geo und getrennte Zugangsrollen geprüft."
    ;;
  geo)
    shift
    secure_file "$BOOTSTRAP" && secure_file "$IMPORT" || die "Geo-Bootstrap fehlt."
    expected="$(node "$DIR/server/scripts/provisionDatabases.mjs" import <"$BOOTSTRAP")"
    [[ "$(cat "$IMPORT")" == "$expected" ]] || die "Import-Bootstrap weicht von der Installationsidentität ab."
    unset expected
    # Only generated, strictly validated assignments; never source the app's .env.
    set -a
    source "$IMPORT"
    set +a
    # Remove generic inherited targets and check the fixed importer connection.
    unset EINFO_DB_NAME EINFO_DB_USER EINFO_DB_PASS PGPASSWORD PGOPTIONS PGSERVICE
    PIPE="$DIR/feldkirchen-adressen/postgis_pipeline"
    source "$PIPE/geo_target.sh"
    geo_target
    cd "$PIPE"
    case "${1:-}" in
      districts)
        PSQL=(psql -X -q -h "$EINFO_DB_HOST" -p "$EINFO_DB_PORT" -U "$EINFO_DB_USER" -d "$EINFO_DB_NAME" -v ON_ERROR_STOP=1)
        # Do not enable optional Geo functionality on installations without an OSM import.
        imported="$("${PSQL[@]}" -Atc "SELECT to_regclass('einfo.municipalities') IS NOT NULL")"
        [[ "$imported" == t ]] || { echo "EINFO-DB: Kein OSM-Import; Bezirksimport übersprungen."; exit 0; }
        [[ "$("${PSQL[@]}" -Atc "SELECT EXISTS(SELECT 1 FROM einfo.municipalities)")" == t ]] || exit 0
        exists="$("${PSQL[@]}" -Atc "SELECT to_regclass('einfo.districts') IS NOT NULL")"
        if [[ "$exists" == t ]] && [[ "$("${PSQL[@]}" -Atc "SELECT EXISTS(SELECT 1 FROM einfo.districts)")" == t ]]; then exit 0; fi
        bash ./12_load_districts_upgrade.sh "${2:-}"
        ;;
      views)
        # Geänderte Sichten ohne neuen Import nachziehen. Alles in EINER Transaktion: Schlägt es fehl, bleiben die alten.
        # Leserechte kommen über die Standardrechte der Importrolle.
        PSQL=(psql -X -q -h "$EINFO_DB_HOST" -p "$EINFO_DB_PORT" -U "$EINFO_DB_USER" -d "$EINFO_DB_NAME" -v ON_ERROR_STOP=1)
        imported="$("${PSQL[@]}" -Atc "SELECT to_regclass('planet_osm_point') IS NOT NULL AND to_regclass('planet_osm_polygon') IS NOT NULL AND to_regclass('einfo.municipalities') IS NOT NULL")"
        [[ "$imported" == t ]] || { echo "EINFO-DB: Kein OSM-Import; Geo-Sichten übersprungen."; exit 0; }
        sha="$(sha256sum 06_create_views.sql | cut -d' ' -f1)"
        applied="$("${PSQL[@]}" -Atc "SELECT value FROM einfo.hydro_meta WHERE key='views_sql_sha256'" 2>/dev/null || true)"
        [[ "$sha" != "$applied" ]] || exit 0
        "${PSQL[@]}" --single-transaction -f 06_create_views.sql -c "
          CREATE TABLE IF NOT EXISTS einfo.hydro_meta (key text PRIMARY KEY, value text, updated_at timestamptz DEFAULT now());
          INSERT INTO einfo.hydro_meta (key,value) VALUES ('views_sql_sha256','$sha')
          ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value,updated_at=now();" >/dev/null
        echo "EINFO-DB: Geo-Sichten aktualisiert."
        ;;
      osm) shift; bash ./run_all.sh "$@" ;;
      hydro) bash ./09_load_hydro_static.sh
        psql -X -h "$EINFO_DB_HOST" -p "$EINFO_DB_PORT" -U "$EINFO_DB_USER" -d "$EINFO_DB_NAME" \
          --single-transaction -v ON_ERROR_STOP=1 -v assume_digitized="${HYDRO_ASSUME_DIGITIZED:-0}" -f 10_build_hydro_catchments.sql
        psql -X -h "$EINFO_DB_HOST" -p "$EINFO_DB_PORT" -U "$EINFO_DB_USER" -d "$EINFO_DB_NAME" -f 11_check_hydro.sql ;;
      status) psql -X -qAt -v ON_ERROR_STOP=1 -h "$EINFO_DB_HOST" -p "$EINFO_DB_PORT" -U "$EINFO_DB_USER" -d "$EINFO_DB_NAME" \
          -c "SELECT CASE WHEN EXISTS (SELECT 1 FROM einfo.hydro_basins) THEN count(*) ELSE 0 END FROM einfo.hydro_waters" ;;
      record|rebuild)
        action="$1"; shift
        PSQL=(psql -X -q -h "$EINFO_DB_HOST" -p "$EINFO_DB_PORT" -U "$EINFO_DB_USER" -d "$EINFO_DB_NAME" -v ON_ERROR_STOP=1)
        sha="$(sha256sum 10_build_hydro_catchments.sql | cut -d' ' -f1)"
        if [[ "$action" == rebuild ]]; then
          raw="$("${PSQL[@]}" -Atc "SELECT to_regclass('einfo.hydro_basins_raw') IS NOT NULL AND to_regclass('einfo.hydro_flowlines_raw') IS NOT NULL")"
          [[ "$raw" == t ]] || { echo "EINFO-DB: Hydro-Rohdaten fehlen; kein Neuaufbau."; exit 0; }
          applied="$("${PSQL[@]}" -Atc "SELECT value FROM einfo.hydro_meta WHERE key='build_sql_sha256'" 2>/dev/null || true)"
          [[ "${1:-auto}" != auto || "$sha" != "$applied" ]] || exit 0
          "${PSQL[@]}" --single-transaction -v assume_digitized="${HYDRO_ASSUME_DIGITIZED:-0}" -f 10_build_hydro_catchments.sql
        fi
        "${PSQL[@]}" -c "
          CREATE TABLE IF NOT EXISTS einfo.hydro_meta (key text PRIMARY KEY, value text, updated_at timestamptz DEFAULT now());
          INSERT INTO einfo.hydro_meta (key,value) VALUES ('build_sql_sha256','$sha')
          ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value,updated_at=now();"
        ;;
      *) die "Unbekannter Geo-Vorgang." ;;
    esac
    ;;
  *) die "Aufruf: databaseSetup.sh install|upgrade|recovery|geo ..." ;;
esac
