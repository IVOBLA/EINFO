# Source from each Geo import entrypoint. No fallback to the old DB.
geo_target() {
  local expected="${EINFO_DB_INSTALLATION_ID:-}"
  local user="${EINFO_DB_IMPORT_USER:-}"
  local password="${EINFO_DB_IMPORT_PASSWORD:-}"
  if [[ ! "$expected" =~ ^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$ ]] ||
     [[ "$user" != einfo_geo_importer || -z "$password" || -z "${EINFO_DB_HOST:-}" || -z "${EINFO_DB_PORT:-}" ]] ||
     [[ "${EINFO_DB_NAME:-einfo_geo}" != einfo_geo || "${EINFO_DB_USER:-$user}" != "$user" ]]; then
    echo "FEHLER: Geo-Import benötigt das eindeutige Geo-Importziel und Bootstrap." >&2
    return 1
  fi
  export EINFO_DB_NAME=einfo_geo EINFO_DB_USER="$user" EINFO_DB_PASS="$password"
  export PGPASSWORD="$password"
  local result
  result=$(psql -X -qAt -h "$EINFO_DB_HOST" -p "$EINFO_DB_PORT" -U "$user" -d einfo_geo \
    -v ON_ERROR_STOP=1 -v expected="$expected" <<'SQL'
SELECT count(*) = 1
FROM einfo_meta.database_identity
WHERE singleton AND current_database()='einfo_geo'
  AND current_user='einfo_geo_importer' AND logical_role='geo'
  AND architecture_version=1 AND schema_version=4
  AND einfo_meta.maintenance_idle()
  AND installation_id=:'expected'::uuid;
SQL
  ) || { echo "FEHLER: Geo-Datenbankidentität konnte nicht geprüft werden." >&2; return 1; }
  [[ "$result" = t ]] || { echo "FEHLER: Falsche Geo-Datenbankidentität." >&2; return 1; }
}
