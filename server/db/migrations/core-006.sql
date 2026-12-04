-- Bind a combined archive-and-start receipt to its immutable start generation.
ALTER TABLE public.initialsetup_history ADD COLUMN new_generation uuid UNIQUE;
CREATE INDEX initialsetup_previous_generation_idx ON public.initialsetup_history(previous_generation) WHERE previous_generation IS NOT NULL;
CREATE INDEX initialsetup_previous_scenario_idx ON public.initialsetup_history(previous_scenario_id) WHERE previous_scenario_id IS NOT NULL;
