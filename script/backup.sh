#!/usr/bin/env bash
#===============================================================================
# ESAS/EINFO – Datensicherung (Dateien + PostgreSQL)
#
#   sudo bash script/backup.sh [ZIELVERZEICHNIS]      (Standard: /backup)
#
# Sichert:
#   esas-data-<Zeit>.tar.gz  server/data (inkl. Uploads), server/.env, chatbot/knowledge
#                            (hochgeladenes und gelerntes Wissen), task-config.local.json,
#                            deploy.conf, DB-Passwort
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
#    zuerst in einen Zwischenordner kopieren (cp -a behält Größe und Änderungszeit), dann
#    a) JEDE Datei mit dem Original vergleichen (Größe + mtime in ns): Hat der Server oder ein
#       Upload (Aufgaben-Anhänge, Einsatz-Uploads bis 50 MB) sie während der Kopie geändert,
#       (Größe oder Änderungszeit weicht ab) bzw. wird eine Nicht-JSON-Datei gerade noch
#       geschrieben (Änderung in den letzten 3 s),
#       wird sie erneut kopiert; neue Dateien kommen dazu, gelöschte fallen weg.
#    b) jede JSON-Datei parsen (der Server schreibt JSON nicht atomar).
#    Bis zu 20 Durchgänge (ca. 40 s); ist danach noch nicht alles stabil, Abbruch mit Fehler.
STAGE="$(mktemp -d)"
cleanup() { rm -f "$DATA_FILE.part" "$DB_FILE.part"; rm -rf "$STAGE"; }

paths=()
for p in "$APP_DIR/server/data" "$APP_DIR/server/.env" "$APP_DIR/chatbot/knowledge" \
         "$APP_DIR/chatbot/server/data/task-config.local.json" "$APP_HOME/deploy.conf" "$PASS_FILE"; do
  [[ -e "$p" ]] && paths+=("$p")
done
[[ ${#paths[@]} -gt 0 ]] || { echo "FEHLER: nichts zu sichern unter $APP_DIR" >&2; exit 1; }
for p in "${paths[@]}"; do
  mkdir -p "$STAGE$(dirname "$p")"
  cp -a "$p" "$STAGE$p"
done

# Gibt Dateien (absolute Originalpfade) aus, die neu kopiert oder entfernt werden müssen.
unstable_files() {
  python3 - "$STAGE" "${paths[@]}" <<'PYEOF2'
import json, os, sys, time
stage, roots = sys.argv[1], sys.argv[2:]
now = time.time()
out = set()
def check(src):
    dst = stage + src
    try:
        s = os.stat(src)
    except FileNotFoundError:
        if os.path.lexists(dst):
            out.add(src)                       # im Original gelöscht
        return
    try:
        d = os.stat(dst)
    except FileNotFoundError:
        out.add(src); return                   # neu hinzugekommen
    # Nicht-JSON-Dateien (Uploads, CSV), die sich in den letzten 3 s geändert haben, gelten als
    # "wird noch geschrieben" -> warten. JSON wird stattdessen geparst (siehe unten).
    recent = not src.endswith(".json") and now - s.st_mtime < 3
    if (s.st_size, s.st_mtime_ns) != (d.st_size, d.st_mtime_ns) or recent:
        out.add(src); return
    if src.endswith(".json"):
        try:
            with open(dst, encoding="utf-8-sig") as fh:
                json.load(fh)
        except Exception:
            out.add(src)
for root in roots:
    if os.path.isfile(root) or not os.path.isdir(root):
        check(root); continue
    seen = set()
    for base, dirs, files in os.walk(root):
        for f in files:
            p = os.path.join(base, f); seen.add(p); check(p)
    sroot = stage + root
    for base, dirs, files in os.walk(sroot):
        for f in files:
            p = os.path.join(base, f)[len(stage):]
            if p not in seen:
                out.add(p)                     # gelöscht während der Kopie
for p in sorted(out):
    print(p)
PYEOF2
}

for attempt in $(seq 1 20); do
  mapfile -t bad < <(unstable_files)
  [[ ${#bad[@]} -eq 0 ]] && break
  [[ $attempt -eq 20 ]] && { printf 'FEHLER: Datei(en) ändern sich laufend, Sicherung nicht konsistent:\n%s\n' "${bad[@]}" >&2; exit 1; }
  sleep 2
  for f in "${bad[@]}"; do
    if [[ -e "$f" ]]; then mkdir -p "$STAGE$(dirname "$f")"; cp -a "$f" "$STAGE$f"; else rm -f "$STAGE$f"; fi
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
