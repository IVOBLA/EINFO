-- Existing reviews remain human reviews without an invented score.
ALTER TABLE public.ki_benchmark_reviews
  ADD COLUMN reviewer_kind text NOT NULL DEFAULT 'mensch' CHECK (reviewer_kind IN ('mensch','ki')),
  ADD COLUMN reviewer_label text NOT NULL DEFAULT 'Administrator',
  ADD COLUMN score smallint CHECK (score BETWEEN 0 AND 3);
ALTER TABLE public.ki_benchmark_core_version DROP CONSTRAINT ki_benchmark_core_version_version_check;
UPDATE public.ki_benchmark_core_version SET version=3 WHERE singleton AND version=2;
ALTER TABLE public.ki_benchmark_core_version ADD CONSTRAINT ki_benchmark_core_version_version_check CHECK(version=3);
