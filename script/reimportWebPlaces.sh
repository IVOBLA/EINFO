#!/usr/bin/env bash
# Only trusted own partial dumps; never replace the Geo database.
set -euo pipefail
[[ $EUID -eq 0 && ${EINFO_MAINTENANCE_CONFIRMED:-} == yes && $# -eq 3 ]] || {
  echo "Aufruf: als root mit Wartungsfreigabe, Dump, SHA256, DATA_DIR" >&2; exit 1;
}
for svc in kanban-server.service kanban-wms.service; do
  [[ "$(systemctl show -p ActiveState --value "$svc")" == inactive ]] || exit 1
done
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
for f in /etc/einfo/database/runtime.env /etc/einfo/database/restore.env; do
  [[ ! -L "$f" && $(stat -c '%u:%a' "$f") == 0:600 ]] || exit 1
done
set -a
source /etc/einfo/database/runtime.env
source /etc/einfo/database/restore.env
set +a
exec node "$ROOT/server/scripts/reimportWebPlaces.mjs" "$1" "$2" "$3" --confirm-maintenance --trusted-own-dump
