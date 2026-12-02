#!/usr/bin/env bash
#===============================================================================
# ESAS/EINFO – Dateisicherung (ohne PostgreSQL und Einsatzarchiv)
#
#   sudo bash script/backup.sh [ZIELVERZEICHNIS]      (Standard: /backup)
#
# Sichert:
#   esas-data-<Zeit>.tar.gz  server/data (inkl. Uploads), server/.env, chatbot/knowledge
#                            (hochgeladenes und gelerntes Wissen), task-config.local.json,
#                            deploy.conf, DB-Passwort
# Keine Datenbank-Dumps und keine Einsatzarchive; nur Dateisicherung.
# Bei Fehler bleibt keine fertige Sicherungsdatei zurück.
# Cron-Beispiel (täglich 02:15, 14 Tage aufbewahren):
#   15 2 * * * root KEEP_DAYS=14 bash /home/bfkdo/kanban/script/backup.sh /backup >> /var/log/esas-backup.log 2>&1
#===============================================================================
set -euo pipefail

APP_HOME="${APP_HOME:-/home/bfkdo}"
APP_DIR="${APP_DIR:-${APP_HOME}/kanban}"
DEST="${1:-/backup}"
KEEP_DAYS="${KEEP_DAYS:-0}"                 # 0 = nichts löschen
PASS_FILE="${PASS_FILE:-${APP_HOME}/.einfo_db_pass}"
TS="$(date +%Y%m%d-%H%M%S)"

mkdir -p "$DEST"
chmod 700 "$DEST"
umask 077

DATA_FILE="$DEST/esas-data-$TS.tar.gz"
cleanup() { rm -f "$DATA_FILE.part"; }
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
cleanup() { rm -f "$DATA_FILE.part"; rm -rf "$STAGE"; }

paths=()
for p in "$APP_DIR/server/data" "$APP_DIR/server/.env" "$APP_DIR/chatbot/knowledge" \
         "$APP_DIR/chatbot/server/data/task-config.local.json" "$APP_HOME/deploy.conf" "$PASS_FILE"; do
  [[ -e "$p" ]] && paths+=("$p")
done
[[ ${#paths[@]} -gt 0 ]] || { echo "FEHLER: nichts zu sichern unter $APP_DIR" >&2; exit 1; }
for p in "${paths[@]}"; do
  mkdir -p "$STAGE$(dirname "$p")"
  if [[ "$p" == "$APP_DIR/server/data" ]]; then
    mkdir -p "$STAGE$p"
    tar -C "$p" --exclude="./archive" --exclude="./backups" --exclude="./board.json" --exclude="./Lage_log.csv" --exclude="./board-transaction.json" --exclude="./board.json.lock*" --exclude="./board.json.*.tmp" --exclude="./Lage_log.csv.*.tmp" --exclude="./board-transaction.json.*.tmp" -cf - . | tar -C "$STAGE$p" -xf -
  else
    cp -a "$p" "$STAGE$p"
  fi
done

# Gibt Dateien (absolute Originalpfade) aus, die neu kopiert oder entfernt werden müssen.
unstable_files() {
  python3 - "$STAGE" "$APP_DIR/server/data" "${paths[@]}" <<'PYEOF2'
import json, os, sys, time
stage, data_root, roots = sys.argv[1], sys.argv[2], sys.argv[3:]
now = time.time()
out = set()
def excluded(src):
    if os.path.dirname(src) != data_root:
        return False
    f = os.path.basename(src)
    return f in ("board.json", "Lage_log.csv", "board-transaction.json") or f.startswith("board.json.lock") or (f.endswith(".tmp") and f.startswith(("board.json.", "Lage_log.csv.", "board-transaction.json.")))
def check(src):
    if excluded(src):
        return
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
        if base == data_root:
            dirs[:] = [d for d in dirs if d not in ("archive", "backups")]
            files = [f for f in files if f not in ("archive", "backups")]
        for f in files:
            p = os.path.join(base, f); seen.add(p); check(p)
    sroot = stage + root
    for base, dirs, files in os.walk(sroot):
        if base == stage + data_root:
            dirs[:] = [d for d in dirs if d not in ("archive", "backups")]
        for f in files:
            p = os.path.join(base, f)[len(stage):]
            if excluded(p):
                continue
            if p not in seen:
                out.add(p)                     # gelöscht während der Kopie
for p in sorted(out):
    print(p)
PYEOF2
}

for attempt in $(seq 1 20); do
  # Preserve the Python exit status; process substitution silently loses it.
  bad_output="$(unstable_files)"
  [[ -z "$bad_output" ]] && break
  mapfile -t bad <<< "$bad_output"
  [[ $attempt -eq 20 ]] && { printf 'FEHLER: Datei(en) ändern sich laufend, Sicherung nicht konsistent:\n%s\n' "${bad[@]}" >&2; exit 1; }
  sleep 2
  for f in "${bad[@]}"; do
    if [[ -e "$f" ]]; then mkdir -p "$STAGE$(dirname "$f")"; cp -a "$f" "$STAGE$f"; else rm -f "$STAGE$f"; fi
  done
done

if [[ -d "$APP_DIR/server/data" ]]; then
  node --input-type=module - "$APP_DIR/server" "$STAGE$APP_DIR/server/data" <<'NODEEOF'
import path from "node:path";
import fs from "node:fs/promises";
import {pathToFileURL} from "node:url";
const [server,stage]=process.argv.slice(2);
const root=path.join(server,"data");
const {withJsonFileLock}=await import(pathToFileURL(path.join(server,"utils/atomicFile.mjs")).href);
await withJsonFileLock(path.join(root,"board.json"),async()=>{
  try { await fs.lstat(path.join(root,"board-transaction.json")); throw new Error("Board-Transaktion ausstehend; erst EINFO-Recovery durchführen"); }
  catch(e){if(e.code!=="ENOENT")throw e;}
  for(const name of ["board.json","Lage_log.csv"]){
    const source=path.join(root,name),dest=path.join(stage,name);
    let stat;try{stat=await fs.lstat(source);}catch(e){if(e.code==="ENOENT")continue;throw e;}
    if(!stat.isFile())throw new Error("Kein reguläres Board-/Log-File: "+name);
    await fs.copyFile(source,dest);
    await fs.utimes(dest,stat.atime,stat.mtime);
    if(name==="board.json")JSON.parse(await fs.readFile(dest,"utf8"));
  }
});
NODEEOF
fi

tar -czf "$DATA_FILE.part" -C "$STAGE" .

# Nur die Dateisicherung veröffentlichen.
mv "$DATA_FILE.part" "$DATA_FILE"
echo "OK  $DATA_FILE"

# 3) Alte Sicherungen entfernen
if [[ "$KEEP_DAYS" -gt 0 ]]; then
  find "$DEST" -maxdepth 1 -name 'esas-data-*.tar.gz' -type f -mtime "+$KEEP_DAYS" -print -delete
fi
