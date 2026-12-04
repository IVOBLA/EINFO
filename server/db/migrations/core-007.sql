-- Non-operative registry retained across all archive/reset operations.
CREATE TABLE public.archived_scope_ids (
  kind text NOT NULL CHECK(kind IN ('scenario','generation')),
  value text NOT NULL CHECK(btrim(value)<>'' AND (kind<>'generation' OR value ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')),
  PRIMARY KEY(kind,value)
);
-- Preserve identifiers already present in v6 receipts; never read old files.
INSERT INTO public.archived_scope_ids(kind,value)
SELECT 'scenario',previous_scenario_id FROM public.initialsetup_history WHERE previous_scenario_id IS NOT NULL
UNION SELECT 'scenario',new_scenario_id FROM public.initialsetup_history
UNION SELECT 'generation',previous_generation::text FROM public.initialsetup_history WHERE previous_generation IS NOT NULL
UNION SELECT 'generation',new_generation::text FROM public.initialsetup_history WHERE new_generation IS NOT NULL;
