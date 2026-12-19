#!/usr/bin/env bash
# Optional offline installation, inspection and verified recovery. No service starts.
set -euo pipefail
set +x
umask 077
die(){ echo "KI-Benchmark: $*" >&2; exit 1; }
[[ $EUID == 0 ]] || die "Root-Rechte erforderlich."
action="${1:-}"
case "$action" in
  install|remove|inspect) [[ $# == 1 ]] || die "Unerwartete Argumente." ;;
  recover) [[ $# -ge 3 && $# -le 24 ]] || die "recover LAUF-ID ERWERBS-ID [OLLAMA-URL ...]" ;;
  *) die "Aufruf: install.sh install|remove|inspect|recover" ;;
esac
if [[ "$action" == remove ]]; then
  echo "Entfernung löscht Benchmarkläufe, Ergebnisse, eigene Fälle und Moduleinstellungen. Gewünschte Exporte vorher im Adminpanel sichern." >&2
fi
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
private=/etc/einfo/database
bootstrap="$private/bootstrap.json"
[[ -d "$root/.git" && ! -L "$root/.git" && ! -L "$root/.git/einfo-deploy.lock" ]] || die "Installiertes Git-Repository erforderlich."
# Same lock as deploy.sh, then the existing protected database setup lock.
lock="$root/.git/einfo-deploy.lock"
# If deploy has not created its lock yet, retain the repository owner's
# ability to run ordinary non-root deploy.sh afterwards.
if [[ ! -e "$lock" ]]; then
  if (set -o noclobber; : >"$lock") 2>/dev/null; then
    chown --reference="$root/.git" "$lock" || die "Deployment-Sperre konnte nicht eingerichtet werden."
  fi
fi
[[ -f "$lock" && ! -L "$lock" ]] || die "Unsichere Deployment-Sperre."
exec 8>>"$lock"
flock -n 8 || die "EINFO-Deployment läuft."
[[ -d "$private" && ! -L /etc/einfo && ! -L "$private" &&
   "$(stat -c '%u:%a' "$private")" == 0:700 && -f "$bootstrap" && ! -L "$bootstrap" &&
   "$(stat -c '%u:%a' "$bootstrap")" == 0:600 && ! -L "$private/setup.lock" ]] || die "Geschützter Bootstrap fehlt."
exec 9>"$private/setup.lock"
flock -n 9 || die "Datenbankinstallation läuft."
# The regular installer manages these canonical units. Refuse alternate or
# unverified working directories rather than operate against another install.
[[ "$(systemctl show -p LoadState --value kanban-server.service)" == loaded &&
   "$(systemctl show -p WorkingDirectory --value kanban-server.service)" == "$root/server" ]] || die "ESAS-Serverdienst nicht eindeutig zuordenbar."
check_stopped(){
  local name load state pid control group
  for name in kanban-server.service kanban-wms.service chatbot.service; do
    load="$(systemctl show -p LoadState --value "$name" 2>/dev/null)" || [[ "$load" == not-found ]] || return 1
    [[ "$load" == not-found ]] && continue
    [[ "$load" == loaded || "$load" == masked ]] || return 1
    state="$(systemctl show -p ActiveState --value "$name")" || return 1
    pid="$(systemctl show -p MainPID --value "$name")" || return 1
    control="$(systemctl show -p ControlPID --value "$name")" || return 1
    [[ ( "$state" == inactive || "$state" == failed ) && "$pid" == 0 && "$control" == 0 ]] || return 1
    group="$(systemctl show -p ControlGroup --value "$name")" || return 1
    if [[ -n "$group" && -d "/sys/fs/cgroup$group" ]]; then
      grep -qx 'populated 0' "/sys/fs/cgroup$group/cgroup.events" || return 1
    fi
  done
  # An orphaned child can survive a failed service. Treat an unavailable
  # process inventory as unknown, never as proof of a clean shutdown.
  local rc=0
  pgrep -f -- '(^|/)ki-benchmark/workerProcess[.]mjs([[:space:]]|$)' >/dev/null || rc=$?
  [[ $rc == 1 ]] || return 1
  bash "$root/script/checkDeployStab.sh"
}
check_stopped || die "Stabsstatus oder Stillstand der Dienste nicht bestätigt."
dropin=/etc/systemd/system/kanban-server.service.d
flag="$dropin/50-einfo-ki-benchmark.conf"
[[ ! -L "$dropin" && ! -L "$flag" ]] || die "Unsicherer Modul-Dropin-Pfad."
if [[ -d "$dropin" ]]; then
  [[ "$(stat -c '%u' "$dropin")" == 0 && ! "$(stat -c '%a' "$dropin")" =~ [2367][0-7]$ && ! "$(stat -c '%a' "$dropin")" =~ [2367]$ ]] || die "Ungeschützter Dropin-Pfad."
fi
expected=$'[Service]\nEnvironment=EINFO_KI_BENCHMARK=1'
if [[ -e "$flag" ]]; then
  [[ -f "$flag" && "$(stat -c '%u' "$flag")" == 0 && "$(cat "$flag")" == "$expected" ]] || die "Fremder Modul-Dropin; kein Überschreiben oder Entfernen."
fi
node="$(command -v node)"
stage="$(mktemp -d /var/tmp/einfo-ki-benchmark.XXXXXXXX)"
tmp=""
trap 'rm -rf -- "$stage"; if [[ -n "$tmp" ]]; then rm -f -- "$tmp"; fi' EXIT
"$node" "$root/server/scripts/stageDatabaseInstaller.mjs" "$stage" --ki-benchmark
chown -R root:postgres "$stage"
chmod -R u=rwX,g=rX,o= "$stage"
check_stopped || die "Dienst- oder Stabsstatus hat sich geändert."
runuser -u postgres -- env -i PATH=/usr/bin:/bin "$node" "$stage/server/scripts/kiBenchmarkLifecycle.mjs" "$@" <"$bootstrap" ||
  die "SQL-Lifecycle fehlgeschlagen; vorhandene Dienstkonfiguration bleibt unverändert."
check_stopped || die "Dienst- oder Stabsstatus hat sich geändert; Modulstatus prüfen."
if [[ "$action" == inspect || "$action" == recover ]]; then
  echo "KI-Benchmark: Prüfung $action abgeschlossen. Dienstkonfiguration unverändert, Dienste bleiben gestoppt."
  exit 0
fi
if [[ "$action" == install ]]; then
  install -d -o root -g root -m 755 "$dropin"
  tmp="$(mktemp "$dropin/.einfo-ki-benchmark.XXXXXXXX")"
  printf '%s\n' "$expected" >"$tmp"
  chmod 644 "$tmp"
  mv -f -- "$tmp" "$flag"
  tmp=""
else
  rm -f -- "$flag"
fi
systemctl daemon-reload
echo "KI-Benchmark: SQL-Lifecycle und Admin-Dropin $action erfolgreich. Dienste bleiben gestoppt; Benchmark-Ausführung nicht freigegeben."
