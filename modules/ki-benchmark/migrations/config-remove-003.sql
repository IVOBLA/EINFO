-- Runs only on an identified Config revision 3 installation, directly before
-- config-remove-002.sql in the same transaction (which drops the log table).
DROP FUNCTION IF EXISTS public.ki_benchmark_set_execution(boolean,text,text,text);
ALTER TABLE public.ki_benchmark_config_version DROP CONSTRAINT ki_benchmark_config_version_version_check;
UPDATE public.ki_benchmark_config_version SET version=2 WHERE singleton AND version=3;
ALTER TABLE public.ki_benchmark_config_version ADD CONSTRAINT ki_benchmark_config_version_version_check CHECK(version=2);
