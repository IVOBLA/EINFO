CREATE TABLE IF NOT EXISTS public.ki_benchmark_config_version (
 singleton boolean PRIMARY KEY CHECK(singleton), version integer NOT NULL CHECK(version=1)
);
INSERT INTO public.ki_benchmark_config_version(singleton,version) VALUES(true,1) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS public.ki_benchmark_settings (
 singleton boolean PRIMARY KEY CHECK(singleton),
 enabled boolean NOT NULL DEFAULT false,
 settings jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(settings)='object')
);
INSERT INTO public.ki_benchmark_settings(singleton) VALUES(true) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS public.ki_benchmark_custom_cases (
 id uuid PRIMARY KEY, definition jsonb NOT NULL CHECK(jsonb_typeof(definition)='object'),
 enabled boolean NOT NULL DEFAULT true, updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
