-- Generic rollback evidence. Hash only protected application tables.
-- A deployment may not silently retrofit evidence to an existing lease.
DO $guard$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM einfo_meta.maintenance_gate WHERE singleton AND lease_id IS NULL FOR UPDATE NOWAIT)
  THEN RAISE EXCEPTION 'Wartung vor Migration abschließen'; END IF;
END $guard$;
ALTER TABLE einfo_meta.maintenance_gate ADD COLUMN baseline bytea,
  ADD COLUMN verified_lease uuid,
  ADD CONSTRAINT maintenance_has_evidence CHECK ((lease_id IS NULL) = (baseline IS NULL));

-- The migration supplies a versioned, fixed set of qualified names. No
-- caller-controlled relation, expression, SQL fragment or output is accepted.
CREATE FUNCTION einfo_meta.protected_fingerprint()
RETURNS bytea LANGUAGE plpgsql SET search_path=pg_catalog SET TimeZone='UTC'
  SET DateStyle='ISO, YMD' SET IntervalStyle='iso_8601' SET bytea_output='hex'
  SET extra_float_digits=3 AS $$
DECLARE target regclass; part bytea; result bytea:=''::bytea;
BEGIN
  FOREACH target IN ARRAY ARRAY[__PROTECTED_TABLES__]::regclass[] LOOP
    IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=target AND tgname='guard_operational_write'
      AND tgtype=62 AND tgenabled IN ('O','A') AND tgfoid='einfo_meta.guard_operational_write()'::regprocedure)
      THEN RAISE EXCEPTION 'Schreibschutz fehlt für %',target; END IF;
    -- Equal rows in different physical orders must yield the same proof.
    -- Aggregate only fixed-length row hashes, never the source data.
    EXECUTE format('SELECT sha256(coalesce(string_agg(h, %L::bytea ORDER BY h), %L::bytea))
      FROM (SELECT sha256(convert_to(to_jsonb(src)::text, %L)) AS h FROM %s AS src) AS hashes',
      '','','UTF8',target) INTO STRICT part;
    result:=result||part;
  END LOOP;
  RETURN sha256(result);
END;
$$;
REVOKE ALL ON FUNCTION einfo_meta.protected_fingerprint() FROM PUBLIC;

CREATE FUNCTION einfo_meta.verify_maintenance_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF OLD.lease_id IS NULL AND NEW.lease_id IS NOT NULL THEN
    NEW.baseline:=einfo_meta.protected_fingerprint();
    NEW.verified_lease:=NULL;
  ELSIF OLD.lease_id IS NOT NULL AND NEW.lease_id IS NULL THEN
    IF OLD.baseline IS NULL OR OLD.baseline IS DISTINCT FROM einfo_meta.protected_fingerprint() THEN
      RAISE EXCEPTION 'Datenstand seit Wartungsbeginn verändert';
    END IF;
    NEW.verified_lease:=OLD.lease_id;
    NEW.baseline:=NULL;
  ELSE
    RAISE EXCEPTION 'Ungültiger Wechsel der Wartungsverriegelung';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION einfo_meta.verify_maintenance_change() FROM PUBLIC;
CREATE TRIGGER verify_maintenance_change BEFORE UPDATE OF lease_id ON einfo_meta.maintenance_gate
  FOR EACH ROW EXECUTE FUNCTION einfo_meta.verify_maintenance_change();
