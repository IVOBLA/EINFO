#!/usr/bin/env bash
#===============================================================================
# ESAS/EINFO – Datensicherung (Dateien + PostgreSQL)
#
#   sudo bash script/backup.sh [ZIELVERZEICHNIS]      (Standard: /backup)
#
# Sichert:
#   esas-data-<Zeit>.tar.gz  server/data, server/.env, gelernte Webinhalte,
#                            task-config.local.json, deploy.conf, DB-Passwort
#   esas-db-<Zeit>.dump      Kontakte (Schema public) + Web-Adressen (einfo_local),
#                            ohne OSM-Rohdaten und ohne PostGIS-Systemtabelle
# OSM-Daten und Einzugsgebiete sind nicht enthalten (jederzeit neu ladbar).
#
# Bricht mit Exit-Code != 0 ab, wenn ein Teil fehlschlägt. Beide Dateien entstehen
# zuerst als *.part und werden erst umbenannt, wenn beide Teile erfolgreich waren.
# Cron-Beispiel (täglich 02:15, 14 Tage aufbewahren):
#   15 2 * * * root KEEP_DAYS=14 bash /home/bfkdo/kanban/script/backup.sh /backup >> /var/log/esas-backup.log 2>&1
#===============================================================================
set -euo pipefail

APP_HOME="${APP_HOME:-/home/bfkdo}"
APP_DIR="${APP_DIR:-${APP_HOME}/kanban}"
DEST="${1:-/backup}"
KEEP_DAYS="${KEEP_DAYS:-0}"                 # 0 = nichts löschen
DB_HOST="${EINFO_DB_HOST:-127.0.0.1}"
DB_NAME="${EINFO_DB_NAME:-einfo_osm}"
DB_USER="${EINFO_DB_USER:-einfo}"
PASS_FILE="${PASS_FILE:-${APP_HOME}/.einfo_db_pass}"
TS="$(date +%Y%m%d-%H%M%S)"

mkdir -p "$DEST"
chmod 700 "$DEST"
umask 077

DATA_FILE="$DEST/esas-data-$TS.tar.gz"
DB_FILE="$DEST/esas-db-$TS.dump"
cleanup() { rm -f "$DATA_FILE.part" "$DB_FILE.part"; }
trap cleanup EXIT

# 1) Dateien (fehlende optionale Pfade werden übersprungen, nicht ignoriert)
paths=()
for p in "$APP_DIR/server/data" "$APP_DIR/server/.env" "$APP_DIR/chatbot/knowledge/web" \
         "$APP_DIR/chatbot/server/data/task-config.local.json" "$APP_HOME/deploy.conf" "$PASS_FILE"; do
  [[ -e "$p" ]] && paths+=("$p")
done
[[ ${#paths[@]} -gt 0 ]] || { echo "FEHLER: nichts zu sichern unter $APP_DIR" >&2; exit 1; }
tar -czf "$DATA_FILE.part" "${paths[@]}"

# 2) Datenbank – pg_dump schreibt selbst in die Datei, sein Exit-Code zählt
[[ -r "$PASS_FILE" ]] || { echo "FEHLER: DB-Passwort nicht lesbar: $PASS_FILE" >&2; exit 1; }
PGPASSWORD="$(cat "$PASS_FILE")" pg_dump -h "$DB_HOST" -U "$DB_USER" -d "$DB_NAME" \
  -n public -n einfo_local -T 'public.planet_osm_*' -T public.spatial_ref_sys \
  -Fc -f "$DB_FILE.part"
pg_restore -l "$DB_FILE.part" >/dev/null      # Datei lesbar/vollständig?

# Beide Teile erst veröffentlichen, wenn BEIDE erfolgreich waren – sonst entstünde ein
# halbes Paar, das bei einer Wiederherstellung mit einer älteren Sicherung gemischt wird.
mv "$DATA_FILE.part" "$DATA_FILE"
mv "$DB_FILE.part" "$DB_FILE"
echo "OK  $DATA_FILE"
echo "OK  $DB_FILE"

# 3) Alte Sicherungen entfernen
if [[ "$KEEP_DAYS" -gt 0 ]]; then
  find "$DEST" -maxdepth 1 -name 'esas-*' -type f -mtime "+$KEEP_DAYS" -print -delete
fi
