-- Generic durable exclusive maintenance guard. No dependency on optional modules.
CREATE TABLE public.exclusive_maintenance (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 operation_id uuid NOT NULL UNIQUE,
 -- A resumed operation reuses its ID, never its acquisition generation.
 lease_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 purpose text NOT NULL CHECK(length(purpose) BETWEEN 1 AND 100),
 actor_id text NOT NULL CHECK(length(actor_id) BETWEEN 1 AND 200),
 started_at timestamptz NOT NULL DEFAULT clock_timestamp()
);


-- Hold the exact current lease row until the calling Core transaction ends.
-- No UPDATE privilege on the marker is needed by the runtime role.
CREATE FUNCTION public.lock_exclusive_maintenance(expected_operation uuid, expected_lease uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  PERFORM 1 FROM public.exclusive_maintenance
    WHERE singleton AND operation_id=expected_operation AND lease_id=expected_lease
    FOR KEY SHARE;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.lock_exclusive_maintenance(uuid,uuid) FROM PUBLIC;

-- An absent marker cannot be locked. Ordinary DML takes a shared row lock
-- on this permanent singleton until the writing transaction finishes. The
-- marker transition needs the conflicting lock and never waits on a writer.
-- A stale repeatable-read snapshot cannot lock a superseded row version.
CREATE TABLE einfo_meta.maintenance_gate (
  singleton boolean PRIMARY KEY CHECK(singleton),
  lease_id uuid,
  probe_xid xid8 CHECK (probe_xid IS NULL OR lease_id IS NOT NULL)
);
REVOKE ALL ON einfo_meta.maintenance_gate FROM PUBLIC;
INSERT INTO einfo_meta.maintenance_gate(singleton) VALUES(true);

CREATE FUNCTION einfo_meta.switch_maintenance_gate()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE current_lease uuid;
BEGIN
  SELECT lease_id INTO STRICT current_lease FROM einfo_meta.maintenance_gate
    WHERE singleton FOR UPDATE NOWAIT;
  IF TG_OP='INSERT' THEN
    -- Recheck after draining writers, with a fresh statement snapshot.
    IF current_lease IS NOT NULL OR current_setting('transaction_isolation') <> 'read committed'
       OR NOT EXISTS (
         SELECT 1 FROM public.scenario_state st LEFT JOIN public.scenarios s ON s.id=st.scenario_id
         WHERE st.singleton AND NOT st.active AND (
           (st.scenario_id IS NULL AND st.generation IS NULL) OR
           (s.status='planned' AND st.generation IS NULL AND s.started_at IS NULL AND s.ended_at IS NULL) OR
           (s.status='ended' AND st.generation IS NOT NULL AND s.started_at IS NOT NULL AND s.ended_at IS NOT NULL)
         )
       ) THEN
      RAISE EXCEPTION 'Exklusive Wartung bei aktivem oder unklarem Stabsstatus gesperrt' USING ERRCODE='55P03';
    END IF;
    UPDATE einfo_meta.maintenance_gate SET lease_id=NEW.lease_id WHERE singleton;
  ELSE
    IF current_lease IS DISTINCT FROM OLD.lease_id THEN
      RAISE EXCEPTION 'Inkonsistente Wartungsverriegelung' USING ERRCODE='55P03';
    END IF;
    UPDATE einfo_meta.maintenance_gate SET lease_id=NULL WHERE singleton;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION einfo_meta.switch_maintenance_gate() FROM PUBLIC;
CREATE TRIGGER switch_maintenance_gate AFTER INSERT OR DELETE ON public.exclusive_maintenance
  FOR EACH ROW EXECUTE FUNCTION einfo_meta.switch_maintenance_gate();

CREATE FUNCTION einfo_meta.guard_operational_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE gate einfo_meta.maintenance_gate%ROWTYPE;
BEGIN
  SELECT singleton,lease_id,probe_xid INTO STRICT gate FROM einfo_meta.maintenance_gate
    WHERE singleton FOR SHARE NOWAIT;
  IF gate.lease_id IS NOT NULL AND (gate.probe_xid IS NULL OR gate.probe_xid <> pg_current_xact_id()) THEN
    RAISE EXCEPTION 'Exklusive Wartung aktiv' USING ERRCODE='55P03';
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION einfo_meta.guard_operational_write() FROM PUBLIC;

-- The existing Core tables at the v31 cutover. Views write through to the
-- guarded base tables. Do not attach triggers to extensions or meta tables.
DO $guard$
DECLARE target regclass;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'ai_memory.conversations'::regclass,'ai_memory.feedback'::regclass,'ai_memory.knowledge'::regclass,
    'ai_memory.history'::regclass,'public.weather_warning_receipts'::regclass,'public.mailbox_deletion_audit'::regclass,
    'public.mailbox_state'::regclass,'public.mailbox_messages'::regclass,'public.mailbox_receipts'::regclass,
    'public.mailbox_attachments'::regclass,'public.mail_inbox_messages'::regclass,'public.mail_inbox_payloads'::regclass,
    'public.mail_filed_payloads'::regclass,'public.einfo_etb'::regclass,'public.einfo_etb_candidates'::regclass,
    'public.scenarios'::regclass,'public.scenario_state'::regclass,'public.scenario_sequences'::regclass,
    'public.staff_assignments'::regclass,'public.board_columns'::regclass,'public.incidents'::regclass,
    'public.incident_sections'::regclass,'public.incident_assignments'::regclass,'public.protocol_entries'::regclass,
    'public.protocol_edit_locks'::regclass,'public.protocol_actions'::regclass,'public.protocol_recipients'::regclass,
    'public.protocol_history'::regclass,'public.protocol_print_history'::regclass,'public.tasks'::regclass,
    'public.task_history'::regclass,'public.task_protocol_links'::regclass,'public.unit_status'::regclass,
    'public.unit_assignments'::regclass,'public.vehicle_positions'::regclass,'public.group_status'::regclass,
    'public.operational_audit'::regclass,'public.incident_history'::regclass,'public.attachment_references'::regclass,
    'public.attachment_backup_pins'::regclass,'public.attachment_backup_sets'::regclass,'public.initialsetup_history'::regclass,
    'public.manual_archive_history'::regclass,'public.archived_scope_ids'::regclass
  ] LOOP
    EXECUTE format('CREATE TRIGGER guard_operational_write BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION einfo_meta.guard_operational_write()',target);
  END LOOP;
END $guard$;

-- A successful generation check alone never grants operative writes. Only
-- a probe can temporarily authorize its own transaction. Its gate update
-- queues an unconditional commit error, even if the caller omits ROLLBACK.
CREATE FUNCTION einfo_meta.reject_probe_commit()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'Operative Prüfung muss zurückgerollt werden' USING ERRCODE='23514';
END;
$$;
REVOKE ALL ON FUNCTION einfo_meta.reject_probe_commit() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER reject_probe_commit AFTER UPDATE ON einfo_meta.maintenance_gate
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.probe_xid IS NOT NULL)
  EXECUTE FUNCTION einfo_meta.reject_probe_commit();

CREATE FUNCTION public.begin_maintenance_probe(expected_operation uuid, expected_lease uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF NOT public.lock_exclusive_maintenance(expected_operation,expected_lease) THEN
    RETURN false;
  END IF;
  UPDATE einfo_meta.maintenance_gate SET probe_xid=pg_current_xact_id()
    WHERE singleton AND lease_id=expected_lease AND probe_xid IS NULL;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.begin_maintenance_probe(uuid,uuid) FROM PUBLIC;
