-- Narrow owner-executed archive/reset boundary. Runtime never receives
-- DELETE on histories, direct receipt writes or owner credentials.
CREATE FUNCTION public.lock_operational_archive(expected_id text, expected_generation uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE current_state public.scenario_state%ROWTYPE;
BEGIN
  SELECT * INTO STRICT current_state FROM public.scenario_state WHERE singleton FOR UPDATE;
  IF current_state.active OR current_state.scenario_id IS DISTINCT FROM expected_id OR current_state.generation IS DISTINCT FROM expected_generation THEN
    RAISE EXCEPTION 'Arbeitsbereich inzwischen geändert oder aktiv' USING ERRCODE='P0001';
  END IF;
  LOCK TABLE
    public.attachment_backup_pins,
    public.attachment_backup_sets,
    public.attachment_references,
    public.einfo_etb,
    public.einfo_etb_candidates,
    public.group_status,
    public.incident_assignments,
    public.incident_history,
    public.incident_sections,
    public.incidents,
    public.operational_audit,
    public.protocol_actions,
    public.protocol_edit_locks,
    public.protocol_entries,
    public.protocol_history,
    public.protocol_print_history,
    public.protocol_recipients,
    public.scenario_sequences,
    public.scenarios,
    public.staff_assignments,
    public.task_history,
    public.task_protocol_links,
    public.tasks,
    public.unit_assignments,
    public.unit_status,
    public.vehicle_positions
    IN SHARE ROW EXCLUSIVE MODE;
  IF EXISTS(SELECT 1 FROM public.attachment_backup_sets WHERE expires_at>clock_timestamp()) THEN
    RAISE EXCEPTION 'Laufende Dateisicherung verhindert Initialsetup' USING ERRCODE='P0001';
  END IF;
END
$$;
REVOKE ALL ON FUNCTION public.lock_operational_archive(text,uuid) FROM PUBLIC;

CREATE FUNCTION public.reset_archived_operational_workspace(
  expected_id text, expected_generation uuid, new_id text, new_title text, new_stab text,
  reset_id uuid, reset_actor text, reset_label text, zip_name text, zip_hash text,
  zip_bytes bigint, counts jsonb, digest text, start_generation uuid
) RETURNS public.initialsetup_history LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE receipt public.initialsetup_history%ROWTYPE; table_name text; actual_count bigint;
BEGIN
  PERFORM public.lock_operational_archive(expected_id, expected_generation);
  IF btrim(new_id)='' OR length(new_id)>200 OR btrim(new_title)='' OR length(new_title)>1000
    OR btrim(new_stab)='' OR length(new_stab)>200
    OR btrim(reset_actor)='' OR btrim(reset_label)='' OR length(reset_actor)>200 OR length(reset_label)>200
    OR EXISTS(SELECT 1 FROM public.scenarios WHERE id=new_id)
    OR EXISTS(SELECT 1 FROM public.initialsetup_history WHERE previous_scenario_id=new_id OR new_scenario_id=new_id)
    OR EXISTS(SELECT 1 FROM public.archived_scope_ids WHERE kind='scenario' AND value=new_id)
    OR (start_generation IS NOT NULL AND (
      EXISTS(SELECT 1 FROM public.operational_audit WHERE entity_type='scenario' AND action='start' AND correlation_id=start_generation)
      OR EXISTS(SELECT 1 FROM public.initialsetup_history WHERE previous_generation=start_generation OR new_generation=start_generation)
      OR EXISTS(SELECT 1 FROM public.archived_scope_ids WHERE kind='generation' AND value=start_generation::text)))
  THEN RAISE EXCEPTION 'Ungültiger oder wiederverwendeter Initialsetup-Auftrag' USING ERRCODE='P0001'; END IF;
  -- The durable filesystem archive is verified by the application while these
  -- locks are held. Recheck its table counts; no arbitrary target names.
  FOREACH table_name IN ARRAY ARRAY['scenario_state','board_columns','attachment_backup_pins','attachment_backup_sets','attachment_references','einfo_etb_candidates','einfo_etb','task_protocol_links','task_history','tasks','protocol_edit_locks','protocol_actions','protocol_recipients','protocol_print_history','protocol_history','protocol_entries','vehicle_positions','unit_assignments','group_status','unit_status','incident_assignments','incident_sections','incident_history','incidents','staff_assignments','operational_audit','scenario_sequences','scenarios'] LOOP
    EXECUTE format('SELECT count(*) FROM public.%I',table_name) INTO actual_count;
    IF (counts->>table_name)::bigint IS DISTINCT FROM actual_count THEN
      RAISE EXCEPTION 'Archivbestand stimmt nicht überein' USING ERRCODE='P0001';
    END IF;
  END LOOP;
  INSERT INTO public.archived_scope_ids(kind,value)
    SELECT 'scenario',id FROM public.scenarios
    UNION SELECT 'generation',correlation_id::text FROM public.operational_audit
      WHERE entity_type='scenario' AND action='start' AND correlation_id IS NOT NULL
    ON CONFLICT DO NOTHING;
  UPDATE public.scenario_state SET scenario_id=NULL,active=false,generation=NULL,changed_at=clock_timestamp() WHERE singleton;
  DELETE FROM public.attachment_backup_pins;
  DELETE FROM public.attachment_backup_sets;
  DELETE FROM public.attachment_references;
  DELETE FROM public.einfo_etb_candidates;
  DELETE FROM public.einfo_etb;
  DELETE FROM public.task_protocol_links;
  DELETE FROM public.task_history;
  DELETE FROM public.tasks;
  DELETE FROM public.protocol_edit_locks;
  DELETE FROM public.protocol_actions;
  DELETE FROM public.protocol_recipients;
  DELETE FROM public.protocol_print_history;
  DELETE FROM public.protocol_history;
  DELETE FROM public.protocol_entries;
  DELETE FROM public.vehicle_positions;
  DELETE FROM public.unit_assignments;
  DELETE FROM public.group_status;
  DELETE FROM public.unit_status;
  DELETE FROM public.incident_assignments;
  DELETE FROM public.incident_sections;
  DELETE FROM public.incident_history;
  DELETE FROM public.incidents;
  DELETE FROM public.staff_assignments;
  DELETE FROM public.operational_audit;
  DELETE FROM public.scenario_sequences;
  DELETE FROM public.scenarios;
  INSERT INTO public.scenarios(id,title,stab,exercise,status) VALUES(new_id,new_title,new_stab,false,'planned');
  INSERT INTO public.scenario_sequences(scenario_id) VALUES(new_id);
  UPDATE public.scenario_state SET scenario_id=new_id,changed_at=clock_timestamp() WHERE singleton;
  INSERT INTO public.initialsetup_history(request_id,previous_scenario_id,previous_generation,new_scenario_id,
    actor_id,actor_label,archive_name,archive_sha256,archive_bytes,row_counts,request_digest,new_generation)
    VALUES(reset_id,expected_id,expected_generation,new_id,reset_actor,reset_label,zip_name,zip_hash,zip_bytes,counts,digest,start_generation)
    RETURNING * INTO receipt;
  RETURN receipt;
END
$$;
REVOKE ALL ON FUNCTION public.reset_archived_operational_workspace(text,uuid,text,text,text,uuid,text,text,text,text,bigint,jsonb,text,uuid) FROM PUBLIC;
