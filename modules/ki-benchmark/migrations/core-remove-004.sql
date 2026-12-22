-- Runs only on an identified Core revision 4 installation, directly before
-- core-remove-003.sql in the same transaction.
DROP FUNCTION IF EXISTS public.ki_benchmark_delete_run(uuid);
ALTER TABLE public.ki_benchmark_core_version DROP CONSTRAINT ki_benchmark_core_version_version_check;
UPDATE public.ki_benchmark_core_version SET version=3 WHERE singleton AND version=4;
ALTER TABLE public.ki_benchmark_core_version ADD CONSTRAINT ki_benchmark_core_version_version_check CHECK(version=3);
