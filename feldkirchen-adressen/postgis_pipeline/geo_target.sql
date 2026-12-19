-- Fail closed even when a SQL import file is invoked directly via psql.
\set ON_ERROR_STOP on
\getenv einfo_installation_id EINFO_DB_INSTALLATION_ID
SELECT 1 / count(*) AS verified_geo_identity
FROM einfo_meta.database_identity
WHERE singleton AND current_database()='einfo_geo'
  AND current_user='einfo_geo_importer' AND logical_role='geo'
  AND architecture_version=1 AND schema_version=4
  AND einfo_meta.maintenance_idle()
  AND installation_id=:'einfo_installation_id'::uuid;
