#!/usr/bin/env bash
# Root-owned, local socket-activated restore execution. Never stage app data
# or expose PostgreSQL superuser passwords to the web service.
set -euo pipefail
set +x
umask 077
[[ $EUID == 0 ]] || exit 1
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PRIVATE=/etc/einfo/database
LIB=/usr/local/lib/einfo-restore
[[ -d /run/systemd/system ]] || { echo "Restore-Worker benötigt systemd." >&2; exit 1; }
[[ ! -L "$LIB" && ! -L "$PRIVATE" && "$(stat -c '%u:%a' "$PRIVATE")" == 0:700 ]] || exit 1
[[ -f "$PRIVATE/runtime.env" && ! -L "$PRIVATE/runtime.env" && "$(stat -c '%u:%a' "$PRIVATE/runtime.env")" == 0:600 ]] || exit 1
for f in "$PRIVATE/restore.env" "$PRIVATE/restore.disabled"; do
  if [[ -e "$f" || -L "$f" ]]; then
    [[ -f "$f" && ! -L "$f" && "$(stat -c '%u:%a' "$f")" == 0:600 ]] || exit 1
  fi
done
app_user="${1:-bfkdo}"
[[ "$app_user" =~ ^[a-z_][a-z0-9_-]*$ && "$app_user" != root && "$app_user" != postgres ]] || exit 1
app_group="$(id -gn "$app_user")"
[[ "$app_group" =~ ^[a-z_][a-z0-9_-]*$ && "$app_group" != root && "$app_group" != postgres ]] || exit 1
install -d -o root -g postgres -m 0750 "$LIB"
[[ "$(stat -c '%u:%a' "$LIB")" == 0:750 ]] || exit 1
version="$(mktemp -d "$LIB/version.XXXXXXXX")"
trap 'rm -rf -- "$version"' EXIT
node "$ROOT/server/scripts/stageDatabaseInstaller.mjs" "$version" --restore-worker
[[ -z "$(find "$version" -type l -print -quit)" ]] || { echo "Restore-Worker-Staging enthält symbolische Links." >&2; exit 1; }
chown -R root:postgres "$version"
chmod -R u=rwX,g=rX,o= "$version"
# Root-owned parent makes publishing the code atomically safe. Never follow
# a web-writable symlink or execute the checkout as postgres.
link="$(mktemp -d "$LIB/.publish.XXXXXXXX")"
ln -s "$(basename "$version")" "$link/current"
mv -fT "$link/current" "$LIB/current"
rmdir "$link"
trap - EXIT
dropin=/etc/systemd/system/kanban-server.service.d/20-einfo-restore-worker.conf
[[ ! -L /etc/systemd/system/kanban-server.service.d && ! -L "$dropin" ]] || exit 1
install -d -o root -g root -m 0755 /etc/systemd/system/kanban-server.service.d
tmp="$(mktemp /etc/systemd/system/.einfo-restore.XXXXXXXX)"
{
  printf '[Service]\nEnvironment=EINFO_DB_RESTORE_SOCKET=/run/einfo-restore.sock\n'
  printf 'UnsetEnvironment='
  for role in CORE CONFIG GEO; do
    for key in USER PASSWORD HOST PORT DATABASE; do printf 'EINFO_DB_RESTORE_%s_%s ' "$role" "$key"; done
  done
  printf '\n'
} > "$tmp"
chmod 644 "$tmp"; mv -fT "$tmp" "$dropin"
# Remove exactly the historical optional operator line from the managed
# base unit; other custom unit settings remain untouched.
unit=/etc/systemd/system/kanban-server.service
if [[ -f "$unit" ]]; then
  [[ ! -L "$unit" && "$(stat -c %u "$unit")" == 0 ]] || exit 1
  sed -i '\|^EnvironmentFile=-/etc/einfo/database/restore.env$|d' "$unit"
fi
cat > /etc/systemd/system/einfo-restore.socket <<EOF
[Unit]
Description=EINFO local database restore socket
After=postgresql.service

[Socket]
ListenStream=/run/einfo-restore.sock
SocketUser=root
SocketGroup=$app_group
SocketMode=0660
Accept=yes
MaxConnections=4
RemoveOnStop=yes

[Install]
WantedBy=sockets.target
EOF
cat > /etc/systemd/system/einfo-restore@.service <<'EOF'
[Unit]
Description=EINFO isolated database restore worker
After=postgresql.service
Requires=postgresql.service

[Service]
Type=exec
User=postgres
Group=postgres
EnvironmentFile=/etc/einfo/database/runtime.env
EnvironmentFile=-/etc/einfo/database/restore.env
Environment=KANBAN_LOG_DIR=/var/lib/einfo-restore/logs
ExecStart=/usr/bin/node /usr/local/lib/einfo-restore/current/server/scripts/restoreWorker.mjs
StandardInput=socket
StandardOutput=null
StandardError=journal
StateDirectory=einfo-restore
StateDirectoryMode=0700
UMask=0077
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
CapabilityBoundingSet=
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
IPAddressDeny=any
IPAddressAllow=localhost
EOF
chmod 644 /etc/systemd/system/einfo-restore.socket /etc/systemd/system/einfo-restore@.service
# A listening socket alone does not prove the worker can execute or access
# PostgreSQL. Check via the same unprivileged group and status protocol as
# the web server; this does not upload data or perform a restore.
verify_restore_worker() {
  local attempt
  for attempt in 1 2 3; do
    if (cd / && runuser -u "$app_user" -- /usr/bin/node --input-type=module -e '
      import {pathToFileURL} from "node:url";
      const {managedRestoreStatus}=await import(pathToFileURL(process.argv[1]).href);
      if(!await managedRestoreStatus())process.exitCode=1;
    ' "$ROOT/server/services/restoreWorkerProtocol.mjs"); then
      return 0
    fi
    [[ "$attempt" == 3 ]] || sleep 1
  done
  echo "Restore-Worker ist nicht bereit; technische Diagnose: journalctl -u 'einfo-restore@*.service'." >&2
  return 1
}
systemctl daemon-reload
if [[ -f "$PRIVATE/restore.disabled" ]]; then
  systemctl disable --now einfo-restore.socket
else
  systemctl enable --now einfo-restore.socket
  systemctl is-active --quiet einfo-restore.socket
  verify_restore_worker
fi
