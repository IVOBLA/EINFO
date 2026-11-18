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
trap 'cleanup' EXIT

# 1) Dateien – konsistenter Stand OHNE Dienste anzuhalten (Stabssystem bleibt erreichbar):
#    zuerst in einen Zwischenordner kopieren, dann jede JSON-Datei prüfen. Der Server
#    überschreibt JSON-Dateien direkt (writeFile); erwischt die Kopie eine Datei mitten im
#    Schreiben, ist sie ungültig -> diese Datei erneut kopieren (bis zu 5 Versuche).
STAGE="$(mktemp -d)"
cleanup() { rm -f "$DATA_FILE.part" "$DB_FILE.part"; rm -rf "$STAGE"; }

paths=()
for p in "$APP_DIR/server/data" "$APP_DIR/server/.env" "$APP_DIR/chatbot/knowledge/web" \
         "$APP_DIR/chatbot/server/data/task-config.local.json" "$APP_HOME/deploy.conf" "$PASS_FILE"; do
  [[ -e "$p" ]] && paths+=("$p")
done
[[ ${#paths[@]} -gt 0 ]] || { echo "FEHLER: nichts zu sichern unter $APP_DIR" >&2; exit 1; }
for p in "${paths[@]}"; do
  mkdir -p "$STAGE$(dirname "$p")"
  cp -a "$p" "$STAGE$p"
done

invalid_json() {   # gibt ungültige JSON-Dateien im Zwischenordner aus (relativ zu $STAGE)
  find "$STAGE" -type f -name '*.json' -print0 | while IFS= read -r -d '' f; do
    python3 -c 'import json,sys; json.load(open(sys.argv[1], encoding="utf-8-sig"))' "$f" 2>/dev/null \
      || printf '%s\n' "${f#"$STAGE"}"
  done
}

for attempt in 1 2 3 4 5; do
  mapfile -t bad < <(invalid_json)
  [[ ${#bad[@]} -eq 0 ]] && break
  [[ $attempt -eq 5 ]] && { printf 'FEHLER: ungültige JSON-Datei(en) nach 5 Versuchen:\n%s\n' "${bad[@]}" >&2; exit 1; }
  sleep 1
  for f in "${bad[@]}"; do
    if [[ -e "$f" ]]; then cp -a "$f" "$STAGE$f"; else rm -f "$STAGE$f"; fi   # inzwischen gelöscht -> weglassen
  done
done

tar -czf "$DATA_FILE.part" -C "$STAGE" .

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
