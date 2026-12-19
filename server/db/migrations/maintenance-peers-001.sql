-- Generic companion barriers in Config and Geo. Neither runtime can open
-- the other database or change the Core marker with these permissions.
CREATE TABLE einfo_meta.maintenance_gate (
  singleton boolean PRIMARY KEY CHECK(singleton),
  lease_id uuid
);
REVOKE ALL ON einfo_meta.maintenance_gate FROM PUBLIC;
INSERT INTO einfo_meta.maintenance_gate(singleton) VALUES(true);

CREATE FUNCTION einfo_meta.switch_maintenance_lease(expected uuid, acquire boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE held uuid;
BEGIN
  IF expected IS NULL OR acquire IS NULL THEN RETURN false; END IF;
  IF acquire THEN
    SELECT lease_id INTO STRICT held FROM einfo_meta.maintenance_gate WHERE singleton FOR UPDATE NOWAIT;
    IF held IS NOT NULL THEN RETURN false; END IF;
    UPDATE einfo_meta.maintenance_gate SET lease_id=expected WHERE singleton;
  ELSE
    -- Wait for any ambiguous acquisition to settle before compensating.
    SELECT lease_id INTO STRICT held FROM einfo_meta.maintenance_gate WHERE singleton FOR UPDATE;
    IF held IS DISTINCT FROM expected THEN RETURN false; END IF;
    UPDATE einfo_meta.maintenance_gate SET lease_id=NULL WHERE singleton;
  END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION einfo_meta.switch_maintenance_lease(uuid,boolean) FROM PUBLIC;

CREATE FUNCTION einfo_meta.maintenance_idle()
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE held uuid;
BEGIN
  SELECT lease_id INTO STRICT held FROM einfo_meta.maintenance_gate WHERE singleton FOR SHARE NOWAIT;
  RETURN held IS NULL;
END;
$$;
REVOKE ALL ON FUNCTION einfo_meta.maintenance_idle() FROM PUBLIC;

CREATE FUNCTION einfo_meta.guard_operational_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF NOT einfo_meta.maintenance_idle() THEN
    RAISE EXCEPTION 'Exklusive Wartung aktiv' USING ERRCODE='55P03';
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION einfo_meta.guard_operational_write() FROM PUBLIC;

DO $guard$
DECLARE targets regclass[]; target regclass; role_name text;
BEGIN
  SELECT logical_role INTO STRICT role_name FROM einfo_meta.database_identity WHERE singleton;
  IF role_name='config' THEN
    targets:=ARRAY[
      'public.contacts','public.contact_channels','public.contact_field_options','public.einfo_chatbot_config',
      'public.einfo_etb_rules','public.unit_templates','public.incident_types','public.roles','public.role_app_permissions',
      'public.group_locations','public.module_defaults','einfo_meta.seed_manifest','public.users','public.user_roles',
      'public.user_sessions','public.module_settings','public.encrypted_module_secrets','public.scenario_templates',
      'public.system_audit','public.file_metadata','public.mailboxes','public.user_master','public.mailbox_policy',
      'public.session_policy','public.checklist_items','public.disaster_categories'
    ]::regclass[];
  ELSIF role_name='geo' THEN
    targets:=ARRAY['einfo_local.web_places','einfo_local.ai_knowledge','einfo_local.ai_knowledge_receipts']::regclass[];
  ELSE
    RAISE EXCEPTION 'Ungültiges Wartungsziel';
  END IF;
  FOREACH target IN ARRAY targets LOOP
    EXECUTE format('CREATE TRIGGER guard_operational_write BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION einfo_meta.guard_operational_write()',target);
  END LOOP;
END $guard$;
