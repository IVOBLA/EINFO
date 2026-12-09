-- Global demo switch, protected by the same lifecycle lock as operational writes.
ALTER TABLE public.scenario_state ADD COLUMN demo_started_at timestamptz;
