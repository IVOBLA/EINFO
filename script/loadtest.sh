#!/usr/bin/env bash
set -euo pipefail
umask 077

usage() {
  cat <<'HELP'
sudo bash script/loadtest.sh [--normal|--large|--peak|--endurance|
  --backup-normal|--backup-large|--backup-matrix|--all|
  --backup-internal|--backup-external|--backup-both|--check]
  --credentials DATEI [--output VERZEICHNIS] [--confirm-write]
  [--context active|idle] [--backup baseline|internal|external|both]

Testet ausschließlich den installierten EINFO-Dienst über nginx/HTTPS.
Schreibende Tests erfordern einen vorbereiteten Lasttest-Übungsarbeitsbereich
und eine ausdrückliche Betriebsfreigabe. --check startet keine Last.
HELP
}

mode=
output="/var/lib/einfo-loadtest/results"
credentials="/etc/einfo/loadtest-credentials.json"
context=
backup=
confirm=0
while (($#)); do
  case "$1" in
    --help|-h) usage; exit 0 ;;
    --normal|--large|--peak|--endurance|--backup-normal|--backup-large|--backup-matrix|--all|--backup-internal|--backup-external|--backup-both|--check)
      [[ -z "$mode" ]] || exit 2
      mode="${1#--}" ;;
    --credentials|--output|--context|--backup)
      [[ $# -ge 2 && -n "$2" && "$2" != --* ]] || exit 2
      case "$1" in
        --credentials) credentials="$2" ;;
        --output) output="$2" ;;
        --context) context="$2" ;;
        --backup) backup="$2" ;;
      esac
      shift ;;
    --confirm-write) confirm=1 ;;
    *) usage >&2; exit 2 ;;
  esac
  shift
done
if [[ -z "$mode" ]]; then
  [[ -t 0 ]] || { usage >&2; exit 2; }
  cat <<'MENU'
1  Normaler Lasttest
2  Großeinsatz-Lasttest
3  Fünf-Stunden-Langzeittest
4  Backup-Lasttest Normal
5  Backup-Lasttest Großeinsatz
6  Vollständige Backup-Testmatrix
7  Alle Lasttests
8  Voraussetzungen prüfen
0  Beenden
MENU
  read -r -p 'Auswahl: ' selected
  case "$selected" in
    1) mode=normal ;; 2) mode=large ;; 3) mode=endurance ;;
    4) mode=backup-normal ;; 5) mode=backup-large ;; 6) mode=backup-matrix ;;
    7) mode=all ;; 8) mode=check ;; 0) exit 0 ;; *) exit 2 ;;
  esac
fi
case "$context" in ""|active|idle) ;; *) exit 2 ;; esac
case "$backup" in ""|baseline|internal|external|both) ;; *) exit 2 ;; esac
if [[ "$mode" != check && "$confirm" == 0 ]]; then
  [[ -t 0 ]] || { echo 'Schreibfreigabe fehlt (--confirm-write).' >&2; exit 2; }
  read -r -p 'Übungsbetrieb geprüft, keine reale Einsatzarbeit, Schreibzugriffe freigegeben? LASTTEST eingeben: ' answer
  [[ "$answer" == LASTTEST ]] || exit 2
  confirm=1
fi
[[ "$EUID" == 0 ]] || { echo 'Bitte über sudo auf dem installierten Ubuntu-Zielhost starten.' >&2; exit 1; }
for tool in systemctl nginx node python3 runuser flock git ip setsid; do
  command -v "$tool" >/dev/null || { echo "$tool fehlt." >&2; exit 1; }
done
mkdir -p -m 700 /run/einfo-loadtest
exec 9>/run/einfo-loadtest/lock
flock -n 9 || { echo 'Ein Lasttest oder eine Vorprüfung läuft bereits.' >&2; exit 1; }
repo="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
credentials="$(realpath -e -- "$credentials")"
mkdir -p -m 700 -- "$output"
output="$(realpath -e -- "$output")"
cd -- "$repo"
[[ -f e2e/node_modules/@playwright/test/cli.js ]] || { echo 'Playwright fehlt. Im Checkout npm ci --prefix e2e ausführen.' >&2; exit 1; }

worker=
stop_worker() {
  if [[ -n "$worker" ]]; then
    kill -TERM -- "-$worker" 2>/dev/null || true
    wait "$worker" 2>/dev/null || true
    worker=
  fi
}
on_signal() {
  stop_worker
  finish_report "$1" || true
  exit "$1"
}
finish_report() {
  [[ -n "${run:-}" ]] || return 0
  local report_status=0
  python3 script/loadtest-report.py "$run" "$1" || report_status=$?
  run=
  return "$report_status"
}
run_profile() {
  local profile="$1" destination="$2" state="$3" status=0
  if [[ -t 0 && -n "$state" && "$profile" != check ]]; then
    echo "Profil $profile, Sicherung $destination, Stabszustand $state. Einen frischen Arbeitsbereich vorbereiten."
    read -r -p 'Bereit? LASTTEST eingeben: ' answer
    [[ "$answer" == LASTTEST ]] || return 2
  fi
  run="$(mktemp -d "$output/EINFO-Lasttest-$(date -u +%Y%m%dT%H%M%SZ)-$profile-XXXXXX")"
  trap 'on_signal 130' INT
  trap 'on_signal 143' TERM
  printf '%s\n' "$profile $destination ${state:-auto}" > "$run/profile"
  # Deliberately discard raw Playwright output (request details and journal rows).
  # setsid lets signals stop the complete runner, including browser processes.
  setsid env -i PATH="$PATH" HOME=/root LANG=C.UTF-8 EINFO_TARGET_RUN="$run" \
    EINFO_TARGET_PROFILE="$profile" EINFO_TARGET_BACKUP="$destination" EINFO_TARGET_CONTEXT="$state" \
    E2E_CREDENTIALS_FILE="$credentials" EINFO_TARGET_AUTHORIZED="$confirm" \
    node e2e/node_modules/@playwright/test/cli.js test -c e2e/playwright.loadtest.config.mjs >/dev/null 2>&1 &
  worker=$!
  wait "$worker" || status=$?
  worker=
  finish_report "$status" || status=$?
  return "$status"
}
matrix() {
  local state profile destination code=0 failed=0
  for state in active idle; do
    for profile in normal large; do
      for destination in baseline internal external both; do
        code=0
        run_profile "$profile" "$destination" "$state" || code=$?
        if [[ "$code" == 2 ]]; then return 2; fi
        if [[ "$code" != 0 ]]; then failed=1; fi
      done
    done
  done
  return "$failed"
}
case "$mode" in
  check) run_profile check "${backup:-baseline}" "$context" ;;
  normal|large|peak|endurance) run_profile "$mode" "${backup:-baseline}" "$context" ;;
  backup-normal|backup-large) run_profile "${mode#backup-}" "${backup:-both}" "$context" ;;
  backup-internal|backup-external|backup-both) run_profile large "${mode#backup-}" "$context" ;;
  backup-matrix|all)
    [[ -t 0 ]] || { echo 'Für die nichtinteraktive Matrix je Zustand --normal bzw. --large mit --backup und --context aufrufen.' >&2; exit 2; }
    status=0
    matrix || status=$?
    [[ "$status" != 2 ]] || exit 2
    if [[ "$mode" == all ]]; then
      run_profile peak baseline "${context:-idle}" || status=$?
      [[ "$status" != 2 ]] || exit 2
      run_profile endurance baseline "${context:-idle}" || status=$?
    fi
    exit "$status" ;;
esac
