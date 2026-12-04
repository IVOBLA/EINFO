-- AP4: retain board display identity, duration of current status and the
-- historical assignment labels; no operational JSON data is imported.
ALTER TABLE public.incidents
  ADD COLUMN origin text NOT NULL DEFAULT 'manual' CHECK(origin IN ('manual','import')),
  ADD COLUMN status_since timestamptz,
  ADD COLUMN independent_area_color text CHECK(independent_area_color ~ '^#[0-9a-f]{6}$'),
  ADD CONSTRAINT incident_area_color_kind CHECK(card_kind='area' OR independent_area_color IS NULL);
UPDATE public.incidents SET status_since=created_at;
ALTER TABLE public.incidents ALTER COLUMN status_since SET NOT NULL;
CREATE FUNCTION public.incident_status_since() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='INSERT' THEN NEW.status_since=NEW.created_at;
  ELSIF NEW.column_id IS DISTINCT FROM OLD.column_id THEN NEW.status_since=clock_timestamp();
  ELSE NEW.status_since=OLD.status_since;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER incident_status_since BEFORE INSERT OR UPDATE ON public.incidents
  FOR EACH ROW EXECUTE FUNCTION public.incident_status_since();

ALTER TABLE public.unit_assignments
  ADD COLUMN unit_label_snapshot text,
  ADD COLUMN organization_snapshot text;
UPDATE public.unit_assignments a SET unit_label_snapshot=u.unit_label,organization_snapshot=u.organization_label
  FROM public.unit_status u WHERE a.scenario_id=u.scenario_id AND a.unit_id=u.unit_id;
ALTER TABLE public.unit_assignments
  ALTER COLUMN unit_label_snapshot SET NOT NULL,
  ALTER COLUMN organization_snapshot SET NOT NULL;
CREATE FUNCTION public.assignment_label_snapshot() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    SELECT u.unit_label,u.organization_label INTO STRICT NEW.unit_label_snapshot,NEW.organization_snapshot
      FROM public.unit_status u WHERE u.scenario_id=NEW.scenario_id AND u.unit_id=NEW.unit_id;
  ELSE
    NEW.unit_label_snapshot=OLD.unit_label_snapshot;
    NEW.organization_snapshot=OLD.organization_snapshot;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER assignment_label_snapshot BEFORE INSERT OR UPDATE ON public.unit_assignments
  FOR EACH ROW EXECUTE FUNCTION public.assignment_label_snapshot();

-- Align with batched board and latest-per-unit history queries. The older
-- prefix-only indexes are replaced rather than retained as duplicates.
DROP INDEX public.incidents_visible_board_idx;
CREATE INDEX incidents_visible_board_idx ON public.incidents(scenario_id,column_id,sort_order,human_id)
  WHERE archived_at IS NULL;
DROP INDEX public.unit_assignment_incident_history_idx;
CREATE INDEX unit_assignment_incident_history_idx ON public.unit_assignments
  (scenario_id,incident_id,unit_id,assigned_at DESC,id DESC)
  INCLUDE(unit_label_snapshot,organization_snapshot);
CREATE INDEX unit_status_group_idx ON public.unit_status(scenario_id,organization_label,unit_id);
