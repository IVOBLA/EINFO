#!/usr/bin/env bash
# Authorize existing permanent restore operators. Never creates roles or elevates app logins.
set -euo pipefail
set +x
umask 077
[[ $EUID -eq 0 && $# -eq 1 ]] || { echo "Root und geschützte Konfigurationsdatei erforderlich" >&2; exit 1; }
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIR=/etc/einfo/database
[[ ! -L "$DIR" && $(stat -c '%u:%a' "$DIR") == 0:700 ]] || exit 1
[[ ! -L "$DIR/runtime.env" && $(stat -c '%u:%a' "$DIR/runtime.env") == 0:600 ]] || exit 1
[[ ! -L "$1" && $(stat -c '%u:%a' "$1") == 0:600 ]] || exit 1
exec 9>"$DIR/setup.lock"
flock -n 9 || exit 1
set -a
source "$DIR/runtime.env"
set +a
tmp="$(mktemp "$DIR/.restore.XXXXXXXX")"
trap 'rm -f "$tmp"' EXIT
cp -- "$1" "$tmp"
node "$ROOT/server/scripts/checkTypedRestoreOperator.mjs" "$tmp"
mv -f -- "$tmp" "$DIR/restore.env"
echo "Geschützte Restore-Konfiguration gespeichert; Aktivierung erst beim nächsten ausdrücklich freigegebenen Dienstneustart."
