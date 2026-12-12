-- Optional module objects; install only by existing schema-owner workflow.
CREATE TABLE IF NOT EXISTS public.ki_benchmark_core_version (
 singleton boolean PRIMARY KEY CHECK(singleton), version integer NOT NULL CHECK(version=1)
);
INSERT INTO public.ki_benchmark_core_version(singleton,version) VALUES(true,1) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS public.ki_benchmark_runs (
 id uuid PRIMARY KEY,
 status text NOT NULL CHECK(status IN ('queued','running','paused','completed','aborted','failed','recovery')),
 plan jsonb NOT NULL CHECK(jsonb_typeof(plan)='array'),
 next_index integer NOT NULL DEFAULT 0 CHECK(next_index>=0),
 catalog_version text NOT NULL,
 created_by text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS public.ki_benchmark_results (
 run_id uuid NOT NULL REFERENCES public.ki_benchmark_runs(id) ON DELETE CASCADE,
 case_index integer NOT NULL CHECK(case_index>=0),
 result jsonb NOT NULL CHECK(jsonb_typeof(result)='object'),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(run_id,case_index)
);
