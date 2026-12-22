-- Runs only on an identified Core revision 5 installation, directly before
-- core-remove-004.sql in the same transaction.
ALTER TABLE public.ki_benchmark_runs DROP CONSTRAINT ki_benchmark_runs_failure_check, DROP COLUMN failure_code, DROP COLUMN failure_hint;
ALTER TABLE public.ki_benchmark_core_version DROP CONSTRAINT ki_benchmark_core_version_version_check;
UPDATE public.ki_benchmark_core_version SET version=4 WHERE singleton AND version=5;
ALTER TABLE public.ki_benchmark_core_version ADD CONSTRAINT ki_benchmark_core_version_version_check CHECK(version=4);
