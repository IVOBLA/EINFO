#!/usr/bin/env bash
# Manuelle, verschlüsselte Datei-/Bootstrap-Sicherung im bestätigten Wartungsfenster.
# Kein Datenbank-Dump, kein Einsatzarchiv, kein Cron-Auftrag, kein Anhalten von Diensten.
set -euo pipefail
umask 077
[[ $EUID -eq 0 && ${EINFO_MAINTENANCE_CONFIRMED:-} == yes ]] || {
  echo "Root und ausdrückliche Wartungsfreigabe erforderlich." >&2; exit 1;
}
APP_HOME="${APP_HOME:-/home/bfkdo}"
APP_DIR="${APP_DIR:-$APP_HOME/kanban}"
DEST="${1:-/backup}"
RECIPIENT="${EINFO_BACKUP_GPG_FINGERPRINT:-}"
[[ $RECIPIENT =~ ^[A-Fa-f0-9]{40,64}$ ]] || { echo "GPG-Fingerprint erforderlich" >&2; exit 1; }
for service in kanban-server.service kanban-wms.service; do
  [[ "$(systemctl show -p ActiveState --value "$service")" == inactive ]] || {
    echo "Sicherung verschoben: $service nicht inaktiv" >&2; exit 1;
  }
done
status="$APP_DIR/server/data/conf/stab_status.json"
python3 - "$status" <<'PY'
import json, sys
with open(sys.argv[1]) as f:
    data=json.load(f)
if data.get("active") is not False:
    raise SystemExit("Sicherung verschoben: Stabsstatus nicht eindeutig inaktiv")
PY
install -d -m 0700 "$DEST"
[[ ! -L $DEST && $(stat -c '%u:%a' "$DEST") == 0:700 ]] || exit 1
case "$(stat -f -c %T "$DEST")" in tmpfs|ramfs) echo "Persistenter Datenträger erforderlich" >&2; exit 1;; esac
[[ $(df -PB1 "$DEST" | awk 'NR==2 {print $4}') -ge 536870912 ]] || exit 1
exec 9>"$DEST/.manual-backup.lock"
flock -n 9 || { echo "Ein weiterer Wartungsauftrag läuft" >&2; exit 1; }
stage="$(mktemp -d "$DEST/.stage.XXXXXX")"
trap 'rm -rf -- "$stage"' EXIT
name="einfo-files-$(date -u +%Y%m%dT%H%M%SZ)-$RANDOM.tar.gz.gpg"
[[ ! -e "$DEST/$name" ]] || exit 1
roots=()
for p in "$APP_DIR/server/data" "$APP_DIR/server/.env" "$APP_DIR/chatbot/knowledge" "$APP_DIR/chatbot/server/data/task-config.local.json" "$APP_HOME/deploy.conf" /etc/einfo/database/bootstrap.json; do
  [[ ! -e "$p" ]] || roots+=("${p#/}")
done
[[ ${#roots[@]} -gt 0 && -f /etc/einfo/database/bootstrap.json ]] || exit 1
# Never archive an in-flight transaction or recursively copy old backups.
[[ ! -e "$APP_DIR/server/data/board-transaction.json" ]] || { echo "Ausstehende Board-Recovery" >&2; exit 1; }
ionice -c 3 nice -n 15 tar -C / --exclude="$APP_DIR/server/data/archive" --exclude="${APP_DIR#/}/server/data/archive" \
 --exclude="${APP_DIR#/}/server/data/backups" --exclude='*/conf/backup-audit' \
 --exclude='*/backup-runtime-state.json' \
 --exclude='*/database-backup-runtime-state.json' \
 -czf - "${roots[@]}" | gpg --batch --yes --trust-model always --recipient "$RECIPIENT" --encrypt --output "$stage/$name"
for service in kanban-server.service kanban-wms.service; do
  [[ "$(systemctl show -p ActiveState --value "$service")" == inactive ]] || exit 1
done
[[ -s "$stage/$name" ]] || exit 1
(cd "$stage" && sha256sum -- "$name" > "$name.sha256" && sha256sum -c "$name.sha256")
mv -- "$stage/$name" "$DEST/$name"
mv -- "$stage/$name.sha256" "$DEST/$name.sha256"
echo "OK $DEST/$name (Dateien/Bootstrap; kein DB-Gesamtstand)"
