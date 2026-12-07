#!/usr/bin/env bash
# Manual target-host benchmark. No production service, credentials, mounts or database.
set -euo pipefail
umask 077
usage() {
  cat <<'HELP'
Aufruf: bash script/loadtest.sh --normal|--large|--peak|--endurance|--backup-internal|--backup-external|--backup-both [--output VERZEICHNIS]
Startet einen isolierten Docker-Lasttest des ausgecheckten Git-Commits.
Voraussetzungen: Docker, Git, Python 3; Internet für den erstmaligen Image-Build.
Nicht während eines echten Einsatzes ausführen: Der Test beansprucht die Host-Ressourcen.
HELP
}
case "${1:-}" in
  --normal) profile=normal; seconds=600; records=150; clients=10; rate=23; backup=none ;;
  --large) profile=large; seconds=600; records=500; clients=20; rate=45; backup=none ;;
  --peak) profile=large; seconds=900; records=500; clients=30; rate=68; backup=none ;;
  --endurance) profile=endurance; seconds=18000; records=250; clients=10; rate=23; backup=none ;;
  --backup-internal|--backup-external|--backup-both)
    profile=large; seconds=1800; records=500; clients=20; rate=45; backup="${1#--backup-}" ;;
  --help|-h) usage; exit 0 ;;
  *) usage >&2; exit 2 ;;
esac
mode="${1#--}"
shift
output="${HOME}/einfo-loadtest-results"
if [[ ${1:-} == --output && $# == 2 && -n $2 ]]; then output="$2"; shift 2; fi
(($# == 0)) || { usage >&2; exit 2; }
for tool in docker git python3; do command -v "$tool" >/dev/null || { echo "$tool fehlt" >&2; exit 1; }; done
# Do not inherit a remote Docker context from the invoking shell.
unset DOCKER_CONTEXT DOCKER_HOST DOCKER_TLS_VERIFY DOCKER_CERT_PATH
docker() { command docker --host unix:///var/run/docker.sock "$@"; }
repo="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
commit="$(git -C "$repo" rev-parse HEAD)"
# git archive deliberately excludes untracked operational data and local configuration.
mkdir -p -- "$output"
output="$(cd -- "$output" && pwd)"
run="$(mktemp -d "$output/einfo-$mode-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX")"
image="einfo-local-loadtest:$commit"
container=""
sampler=""
cleanup() {
  [[ -z "$sampler" ]] || { kill "$sampler" 2>/dev/null || true; wait "$sampler" 2>/dev/null || true; }
  [[ -z "$container" ]] || docker rm -f -v "$container" >/dev/null 2>&1 || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
printf 'commit=%s\nprofile=%s\nmode=%s\nseconds=%s\nrecords=%s\nclients=%s\nrate_per_min=%s\nbackup=%s\n' \
  "$commit" "$profile" "$mode" "$seconds" "$records" "$clients" "$rate" "$backup" > "$run/run.txt"
echo "Baue isoliertes Testimage ($commit) …"
status=0
if git -C "$repo" archive --format=tar "$commit" | docker build -f script/test/loadtest.Dockerfile -t "$image" - > "$run/build.log" 2>&1; then
  if container="$(docker create --network none --shm-size 1g --init "$image" "$profile" "$seconds" "$records" "$clients" "$rate" "$backup" 2>>"$run/build.log")"; then
    # Collect only aggregate host and isolated container metrics, not operational data.
    (
      while :; do
        date -u +%FT%TZ
        cat /proc/loadavg /proc/stat /proc/meminfo /proc/diskstats /proc/net/dev
        docker stats --no-stream --format '{{json .}}' "$container" || true
        sleep 30
      done
    ) > "$run/resources.log" 2>&1 &
    sampler=$!
    echo "Starte $mode auf isoliertem Testsystem; Messdauer: $seconds Sekunden …"
    if docker start -a "$container" 2>&1 | tee "$run/test.log"; then
      status="$(docker inspect --format '{{.State.ExitCode}}' "$container")"
    else
      status=$?
    fi
    kill "$sampler" 2>/dev/null || true
    wait "$sampler" 2>/dev/null || true
    sampler=""
    for item in realistic-report.json test-results ergebnis playwright-report; do
      docker cp "$container:/opt/einfo/e2e/$item" "$run/" 2>/dev/null || true
    done
    if [[ "$status" == 0 && ! -s "$run/realistic-report.json" ]]; then status=1; fi
  else
    status=1
    container=""
  fi
else
  status=1
fi
printf 'exit_code=%s\n' "$status" >> "$run/run.txt"
python3 - "$run" <<'PYTHON'
import pathlib, sys, zipfile
root = pathlib.Path(sys.argv[1])
archive = root.with_suffix(".zip")
with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED) as z:
    for file in sorted(root.rglob("*")):
        if file.is_file() and not file.is_symlink():
            z.write(file, file.relative_to(root))
print(f"Ergebnis: {archive}")
PYTHON
exit "$status"
