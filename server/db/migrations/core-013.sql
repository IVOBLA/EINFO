-- Workspace-scoped extra units and split vehicles. Retiring a split unit
-- hides it from operational choices without deleting assignment history.
ALTER TABLE public.unit_status
  ADD COLUMN origin text NOT NULL DEFAULT 'template' CHECK(origin IN ('template','extra','clone')),
  ADD COLUMN clone_of text,
  ADD COLUMN retired_at timestamptz,
  ADD CONSTRAINT unit_clone_origin CHECK((origin='clone')=(clone_of IS NOT NULL)),
  ADD CONSTRAINT unit_clone_not_self CHECK(clone_of IS NULL OR clone_of<>unit_id),
  ADD CONSTRAINT unit_clone_retirement CHECK(retired_at IS NULL OR origin='clone'),
  ADD CONSTRAINT unit_clone_source FOREIGN KEY(scenario_id,clone_of) REFERENCES public.unit_status(scenario_id,unit_id);
DROP INDEX public.unit_status_group_idx;
CREATE INDEX unit_active_group_idx ON public.unit_status(scenario_id,organization_label,unit_id) WHERE retired_at IS NULL;
