-- Optional module revision 2. Original checkpoints remain immutable.
CREATE TABLE public.ki_benchmark_reviews (
  run_id uuid NOT NULL,
  case_index integer NOT NULL,
  revision integer NOT NULL CHECK(revision>0),
  actor_id text NOT NULL CHECK(length(btrim(actor_id)) BETWEEN 1 AND 200),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  facts_valid boolean NOT NULL,
  context_valid boolean NOT NULL,
  note text NOT NULL CHECK(length(btrim(note)) BETWEEN 1 AND 1000),
  PRIMARY KEY(run_id,case_index,revision),
  FOREIGN KEY(run_id,case_index) REFERENCES public.ki_benchmark_results(run_id,case_index)
);
ALTER TABLE public.ki_benchmark_core_version DROP CONSTRAINT ki_benchmark_core_version_version_check;
UPDATE public.ki_benchmark_core_version SET version=2 WHERE singleton AND version=1;
ALTER TABLE public.ki_benchmark_core_version ADD CONSTRAINT ki_benchmark_core_version_version_check CHECK(version=2);
