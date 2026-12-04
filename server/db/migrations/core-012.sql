-- Bound the duplicate-confirmation read to recent entries in the workspace.
CREATE INDEX protocol_created_scope_idx ON public.protocol_entries(scenario_id,created_at DESC);
