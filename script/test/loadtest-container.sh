#!/usr/bin/env bash
# Runs only in a disposable private container, never on the target host itself.
set -euo pipefail
export E2E_LOCAL_LOAD=1
node --input-type=module -e 'import {isLocalLoadContainer} from "./e2e/support/isolated-load-environment.mjs"; if (!isLocalLoadContainer()) process.exit(1)'
[[ $(id -u) == 0 ]]
profile="${1:?profile required}"
export E2E_REALISTIC_MODE="$profile"
export E2E_REALISTIC_DURATION_SEC="${2:?duration required}" E2E_PERF_N="${3:?records required}"
export E2E_PERF_CLIENTS="${4:?clients required}" E2E_REALISTIC_RATE_PER_MIN="${5:?rate required}"
backup="${6:?backup mode required}"
case "$backup" in
  none) export BACKUP_AUTO=off ;;
  internal|external|both) export E2E_BACKUP_LOAD_MODE="$backup" E2E_BACKUP_LOAD_CONTEXT=active BACKUP_AUTO=on ;;
  *) exit 2 ;;
esac
export E2E_CORE_SQL=1 E2E_CI_CONTACTS_DB=1 E2E_PERF_FIXTURE=1 E2E_NO_SERVER=0 E2E_REUSE=0 E2E_REBUILD=1
export EINFO_AI_ENABLED=0 E2E_CHROME_PATH=/usr/bin/chromium PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
export EINFO_PG_BIN_DIR=/usr/lib/postgresql/16/bin
# A new private cluster inside the container. No host volumes or sockets are used.
pgdata="$(mktemp -d /tmp/einfo-load-pg.XXXXXX)"
chown postgres:postgres "$pgdata"
pwfile="$(mktemp)"
printf '%s\n' einfo_ci_only > "$pwfile"
chown postgres:postgres "$pwfile"
runuser -u postgres -- "$EINFO_PG_BIN_DIR/initdb" -D "$pgdata" -U einfo_ci --auth=scram-sha-256 --pwfile="$pwfile"
rm -f "$pwfile"
runuser -u postgres -- "$EINFO_PG_BIN_DIR/pg_ctl" -D "$pgdata" -l "$pgdata/postgres.log" \
  -o "-h 127.0.0.1 -p 5432 -k $pgdata -c shared_preload_libraries=pg_stat_statements -c track_io_timing=on" -w start
trap 'runuser -u postgres -- "$EINFO_PG_BIN_DIR/pg_ctl" -D "$pgdata" -m fast -w stop || true' EXIT
PGPASSWORD=einfo_ci_only "$EINFO_PG_BIN_DIR/createdb" -h 127.0.0.1 -U einfo_ci einfo_ci
export RUNNER_TEMP="$(mktemp -d /tmp/einfo-load-transfer.XXXXXX)"
chown einfo-load:einfo-load "$RUNNER_TEMP"
if [[ "$backup" == external || "$backup" == both ]]; then
  runuser -u einfo-load -- bash script/test/isolatedTransferFixture.sh npm run test:realistic --prefix e2e
else
  runuser -u einfo-load -- npm run test:realistic --prefix e2e
fi
