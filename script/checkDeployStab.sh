#!/usr/bin/env bash
# Local installation operator, read-only SQL. Works before AND after stopping
# the application; no stale file status, no runtime credential printed/sourced.
set -euo pipefail
[[ $EUID == 0 ]] || exit 1
bootstrap=/etc/einfo/database/bootstrap.json
[[ -d /etc/einfo/database && ! -L /etc/einfo && ! -L /etc/einfo/database &&
   "$(stat -c '%u:%a' /etc/einfo/database)" == 0:700 &&
   -f "$bootstrap" && ! -L "$bootstrap" && "$(stat -c '%u:%a' "$bootstrap")" == 0:600 ]] || exit 1
installation="$(jq -er '.EINFO_DB_INSTALLATION_ID | select(test("^[a-fA-F0-9-]{36}$"))' "$bootstrap")"
[[ "$(jq -r '.EINFO_DB_HOST' "$bootstrap")" == 127.0.0.1 &&
   "$(jq -r '.EINFO_DB_PORT | tostring' "$bootstrap")" == 5432 ]] || exit 1
answer="$(runuser -u postgres -- env -i PATH=/usr/bin:/bin PGCONNECT_TIMEOUT=5 PGOPTIONS='-c statement_timeout=5000' psql -X -qAt -v ON_ERROR_STOP=1 -h /var/run/postgresql -p 5432 -d einfo_core -v installation="$installation" <<'SQL'
BEGIN READ ONLY;
SELECT
  (SELECT count(*)=1 FROM einfo_meta.database_identity WHERE singleton AND logical_role='core'
     AND installation_id=:'installation'::uuid AND architecture_version=1)
  AND (SELECT count(*)=1 FROM public.scenario_state WHERE singleton)
  AND EXISTS (
    SELECT 1 FROM public.scenario_state st LEFT JOIN public.scenarios s ON s.id=st.scenario_id
    WHERE st.singleton AND NOT st.active AND (
      (st.scenario_id IS NULL AND st.generation IS NULL) OR
      (s.status='planned' AND st.generation IS NULL AND s.started_at IS NULL AND s.ended_at IS NULL) OR
      (s.status='ended' AND st.generation IS NOT NULL AND s.started_at IS NOT NULL AND s.ended_at IS NOT NULL)
    )
  );
COMMIT;
SQL
)"
[[ "$answer" == t ]]
