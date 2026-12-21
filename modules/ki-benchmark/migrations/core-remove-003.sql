ALTER TABLE public.ki_benchmark_reviews DROP COLUMN reviewer_kind, DROP COLUMN reviewer_label, DROP COLUMN score;
ALTER TABLE public.ki_benchmark_core_version DROP CONSTRAINT ki_benchmark_core_version_version_check;
UPDATE public.ki_benchmark_core_version SET version=2 WHERE singleton AND version=3;
ALTER TABLE public.ki_benchmark_core_version ADD CONSTRAINT ki_benchmark_core_version_version_check CHECK(version=2);
