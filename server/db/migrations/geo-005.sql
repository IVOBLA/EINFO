-- An import pipeline can open another connection after its preflight. Deny
-- new connections for its dedicated role for the whole Geo generation.
-- The gate row and database ACL change commit or roll back together.
DO $guard$
BEGIN
  IF NOT einfo_meta.maintenance_idle() THEN
    RAISE EXCEPTION 'Geo-Wartung vor Migration abschließen';
  END IF;
END $guard$;

CREATE FUNCTION einfo_meta.guard_import_connection()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE importer oid;
BEGIN
  IF current_database()<>'einfo_geo' OR NOT EXISTS(
    SELECT 1 FROM einfo_meta.database_identity WHERE singleton AND logical_role='geo'
  ) THEN RAISE EXCEPTION 'Unbekanntes Importziel'; END IF;
  SELECT oid INTO STRICT importer FROM pg_roles WHERE rolname='einfo_geo_importer'
    AND rolcanlogin AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication AND NOT rolbypassrls;
  IF EXISTS(SELECT 1 FROM pg_auth_members WHERE roleid=importer OR member=importer) THEN
    RAISE EXCEPTION 'Importrolle ist nicht isoliert';
  END IF;
  IF OLD.lease_id IS NULL AND NEW.lease_id IS NOT NULL THEN
    -- Do not grant a right on release that did not exist on admission.
    IF NOT EXISTS (
      SELECT 1 FROM pg_database d CROSS JOIN LATERAL aclexplode(d.datacl) a
      WHERE d.datname=current_database() AND a.grantee=importer AND a.grantor=d.datdba
        AND a.privilege_type='CONNECT' AND NOT a.is_grantable
    ) THEN RAISE EXCEPTION 'Importberechtigung nicht eindeutig'; END IF;
    REVOKE CONNECT ON DATABASE einfo_geo FROM einfo_geo_importer;
    IF has_database_privilege(importer,current_database(),'CONNECT') IS DISTINCT FROM false THEN
      RAISE EXCEPTION 'Weitere Importberechtigung aktiv';
    END IF;
  ELSIF OLD.lease_id IS NOT NULL AND NEW.lease_id IS NULL THEN
    IF has_database_privilege(importer,current_database(),'CONNECT') IS DISTINCT FROM false THEN
      RAISE EXCEPTION 'Importberechtigung während Wartung verändert';
    END IF;
    GRANT CONNECT ON DATABASE einfo_geo TO einfo_geo_importer;
    IF has_database_privilege(importer,current_database(),'CONNECT') IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Importberechtigung nicht wiederhergestellt';
    END IF;
  ELSE
    RAISE EXCEPTION 'Ungültiger Wechsel der Geo-Wartung';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION einfo_meta.guard_import_connection() FROM PUBLIC;
CREATE TRIGGER guard_import_connection BEFORE UPDATE OF lease_id ON einfo_meta.maintenance_gate
  FOR EACH ROW EXECUTE FUNCTION einfo_meta.guard_import_connection();
