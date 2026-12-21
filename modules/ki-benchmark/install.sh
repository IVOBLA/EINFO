#!/usr/bin/env bash
# Optional offline installation, inspection and verified recovery. install,
# remove and enable stop running ESAS services themselves (inactive Stab only)
# and start exactly those again after success; other actions start nothing.
set -euo pipefail
set +x
umask 077
# Units stopped by this script for install/remove/enable (started again only
# after success). On any failure they stay stopped for a checked restart.
restart=()
die(){
  echo "KI-Benchmark: $*" >&2
  if ((${#restart[@]})); then
    echo "KI-Benchmark: Gestoppte Dienste bleiben vorsorglich gestoppt. Nach Prüfung: sudo systemctl start ${restart[*]}" >&2
  fi
  exit 1
}
[[ $EUID == 0 ]] || die "Root-Rechte erforderlich."
action="${1:-}"
case "$action" in
  install|remove|inspect|enable|disable|preflight) [[ $# == 1 ]] || die "Unerwartete Argumente." ;;
  recover) [[ $# -ge 3 && $# -le 24 ]] || die "recover LAUF-ID ERWERBS-ID [OLLAMA-URL ...]" ;;
  *) die "Aufruf: install.sh install|remove|inspect|recover|enable|disable|preflight" ;;
esac
# disable only withdraws the execution grant. It must work in every state,
# also during a deployment, with running services or an open maintenance.
# preflight only reads and reports; it never waits for or changes anything.
lenient=0
[[ "$action" == disable || "$action" == preflight ]] && lenient=1
soft(){
  if [[ $lenient == 0 ]]; then die "$*"; fi
  if [[ "$action" == disable ]]; then echo "KI-Benchmark: Hinweis: $* Sperre wird trotzdem gesetzt." >&2
  else echo "KI-Benchmark: Hinweis: $*" >&2; fi
}
# Recorded with every grant change: the real system user behind sudo and host.
operator="${SUDO_USER:-$(id -un)}"
host="$(hostname -s 2>/dev/null || hostname)"
if [[ "$action" == enable || "$action" == disable ]]; then
  [[ "$operator" =~ ^[A-Za-z0-9_][A-Za-z0-9_.@-]{0,63}$ && "$host" =~ ^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$ ]] || die "Systembenutzer oder Rechnername nicht eindeutig."
fi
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
flock -n 8 || soft "EINFO-Deployment läuft."
[[ -d "$private" && ! -L /etc/einfo && ! -L "$private" &&
   "$(stat -c '%u:%a' "$private")" == 0:700 && -f "$bootstrap" && ! -L "$bootstrap" &&
   "$(stat -c '%u:%a' "$bootstrap")" == 0:600 && ! -L "$private/setup.lock" ]] || die "Geschützter Bootstrap fehlt."
exec 9>"$private/setup.lock"
flock -n 9 || soft "Datenbankinstallation läuft."
# The regular installer manages these canonical units. Refuse alternate or
# unverified working directories rather than operate against another install.
[[ "$(systemctl show -p LoadState --value kanban-server.service)" == loaded &&
   "$(systemctl show -p WorkingDirectory --value kanban-server.service)" == "$root/server" ]] || soft "ESAS-Serverdienst nicht eindeutig zuordenbar."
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
# install, remove and enable need stopped services. Running ones are stopped
# here (only with inactive Stab) and started again after success, so the
# documented manual stop/start sequence is no longer necessary.
if [[ "$action" == install || "$action" == remove || "$action" == enable ]]; then
  bash "$root/script/checkDeployStab.sh" || die "Stab aktiv oder Stabsstatus unbekannt; nichts geändert."
  for unit in kanban-server.service kanban-wms.service chatbot.service; do
    if [[ "$(systemctl show -p ActiveState --value "$unit" 2>/dev/null)" =~ ^(active|activating|reloading)$ ]]; then restart+=("$unit"); fi
  done
  if ((${#restart[@]})); then
    echo "KI-Benchmark: Stoppe ${restart[*]} für die Moduländerung; Start nach Erfolg automatisch." >&2
    systemctl stop "${restart[@]}" || die "Dienste konnten nicht gestoppt werden."
  fi
fi
started_again(){
  ((${#restart[@]})) || return 0
  systemctl daemon-reload
  systemctl start "${restart[@]}" || { echo "KI-Benchmark: Start fehlgeschlagen: ${restart[*]} – systemctl status prüfen." >&2; return 1; }
  echo "KI-Benchmark: Dienste wieder gestartet: ${restart[*]}"
}
[[ $lenient == 1 ]] || check_stopped || die "Stabsstatus oder Stillstand der Dienste nicht bestätigt."
dropin=/etc/systemd/system/kanban-server.service.d
flag="$dropin/50-einfo-ki-benchmark.conf"
[[ ! -L "$dropin" && ! -L "$flag" ]] || soft "Unsicherer Modul-Dropin-Pfad."
if [[ $lenient == 0 && -d "$dropin" ]]; then
  [[ "$(stat -c '%u' "$dropin")" == 0 && ! "$(stat -c '%a' "$dropin")" =~ [2367][0-7]$ && ! "$(stat -c '%a' "$dropin")" =~ [2367]$ ]] || die "Ungeschützter Dropin-Pfad."
fi
expected=$'[Service]\nEnvironment=EINFO_KI_BENCHMARK=1'
if [[ $lenient == 0 && -e "$flag" ]]; then
  [[ -f "$flag" && "$(stat -c '%u' "$flag")" == 0 && "$(cat "$flag")" == "$expected" ]] || die "Fremder Modul-Dropin; kein Überschreiben oder Entfernen."
fi
node="$(command -v node)"
stage="$(mktemp -d /var/tmp/einfo-ki-benchmark.XXXXXXXX)"
tmp=""
trap 'rm -rf -- "$stage"; if [[ -n "$tmp" ]]; then rm -f -- "$tmp"; fi' EXIT
"$node" "$root/server/scripts/stageDatabaseInstaller.mjs" "$stage" --ki-benchmark
chown -R root:postgres "$stage"
chmod -R u=rwX,g=rX,o= "$stage"
[[ $lenient == 1 ]] || check_stopped || die "Dienst- oder Stabsstatus hat sich geändert."
args=("$@")
[[ "$action" == enable || "$action" == disable ]] && args=("$action" "$operator" "$host")
if [[ "$action" == preflight ]]; then
  # Only root can read the environment of the running ESAS server process.
  pid="$(systemctl show -p MainPID --value kanban-server.service 2>/dev/null || echo 0)"
  envvar(){
    [[ "$pid" =~ ^[1-9][0-9]*$ && -r "/proc/$pid/environ" ]] || return 0
    tr '\0' '\n' <"/proc/$pid/environ" | sed -n "s/^$1=//p" | tail -n 1 | tr -cd 'A-Za-z0-9:/._-' | head -c 200
  }
  args=(preflight "$pid" "$(envvar EINFO_KI_BENCHMARK)" "$(envvar EINFO_EXTERNAL_WRITERS)" "$(envvar LLM_BASE_URL)" "$root")
  rc=0
  runuser -u postgres -- env -i PATH=/usr/bin:/bin "$node" "$stage/server/scripts/kiBenchmarkLifecycle.mjs" "${args[@]}" <"$bootstrap" || rc=$?
  case $rc in
    0) echo "KI-Benchmark: Vorprüfung bestanden. Es wurde nichts geändert." >&2 ;;
    2) echo "KI-Benchmark: Vorprüfung nicht bestanden. Punkte mit Status \"fehler\" oder \"unbekannt\" vor dem Start beheben. Es wurde nichts geändert." >&2 ;;
    *) die "Vorprüfung fehlgeschlagen. Es wurde nichts geändert." ;;
  esac
  exit "$rc"
fi
runuser -u postgres -- env -i PATH=/usr/bin:/bin "$node" "$stage/server/scripts/kiBenchmarkLifecycle.mjs" "${args[@]}" <"$bootstrap" ||
  die "SQL-Lifecycle fehlgeschlagen; vorhandene Dienstkonfiguration bleibt unverändert."
if [[ "$action" == disable ]]; then
  echo "KI-Benchmark: Ausführung gesperrt (protokolliert für $operator auf $host). Dienstkonfiguration unverändert."
  exit 0
fi
check_stopped || die "Dienst- oder Stabsstatus hat sich geändert; Modulstatus prüfen."
if [[ "$action" == enable ]]; then
  echo "KI-Benchmark: Ausführung freigegeben (protokolliert für $operator auf $host). Nach dem Messfenster im Adminpanel oder mit disable wieder sperren."
  started_again
  exit
fi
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
if ((${#restart[@]})); then
  echo "KI-Benchmark: SQL-Lifecycle und Admin-Dropin $action erfolgreich. Benchmark-Ausführung nicht freigegeben."
  started_again
  exit
fi
echo "KI-Benchmark: SQL-Lifecycle und Admin-Dropin $action erfolgreich. Dienste bleiben gestoppt; Benchmark-Ausführung nicht freigegeben."
