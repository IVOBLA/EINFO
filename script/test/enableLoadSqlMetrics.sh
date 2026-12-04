#!/usr/bin/env bash
# Only enable database instrumentation on the ephemeral GitHub service container.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${E2E_CORE_SQL:-}" == 1 && "${E2E_PERF_FIXTURE:-}" == 1 ]]
container="${1:?isolated PostgreSQL service container ID required}"
[[ "$container" =~ ^[a-f0-9]{64}$ ]]
docker exec "$container" psql -X -v ON_ERROR_STOP=1 -U einfo_ci -d einfo_ci \
  -c "ALTER SYSTEM SET shared_preload_libraries = 'pg_stat_statements'" \
  -c "ALTER SYSTEM SET track_io_timing = 'on'"
docker restart "$container" >/dev/null
for attempt in {1..60}; do
  if docker exec "$container" pg_isready -U einfo_ci -d einfo_ci >/dev/null; then
    docker exec "$container" psql -X -v ON_ERROR_STOP=1 -U einfo_ci -d einfo_ci \
      -c "SHOW shared_preload_libraries" | grep -q pg_stat_statements
    exit 0
  fi
  sleep 1
done
echo "Isolated PostgreSQL service did not restart" >&2
exit 1
