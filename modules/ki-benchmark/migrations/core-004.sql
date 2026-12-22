-- Optional module revision 4 (Core). Single stored runs can be deleted in the
-- admin panel (Administrator with unlocked master key). The runtime role keeps
-- no DELETE right on module tables: it may only call this SECURITY DEFINER
-- function, which protects active runs and sources of planned retries.
CREATE FUNCTION public.ki_benchmark_delete_run(p_id uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_status text;
BEGIN
  PERFORM set_config('lock_timeout','5s',true);
  SELECT r.status INTO v_status FROM public.ki_benchmark_runs r WHERE r.id=p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'missing'; END IF;
  IF v_status IN ('running','recovery') OR EXISTS(
    SELECT 1 FROM public.exclusive_maintenance m WHERE m.operation_id=p_id) THEN RETURN 'active'; END IF;
  IF EXISTS(SELECT 1 FROM public.ki_benchmark_runs r WHERE r.status IN ('queued','paused','running','recovery')
    AND r.plan #>> '{0,retryOf}'=p_id::text) THEN RETURN 'referenced'; END IF;
  -- Reviews reference results without cascade; results follow the run.
  DELETE FROM public.ki_benchmark_reviews WHERE run_id=p_id;
  DELETE FROM public.ki_benchmark_runs WHERE id=p_id;
  RETURN 'deleted';
END $$;
REVOKE ALL ON FUNCTION public.ki_benchmark_delete_run(uuid) FROM PUBLIC;
ALTER TABLE public.ki_benchmark_core_version DROP CONSTRAINT ki_benchmark_core_version_version_check;
UPDATE public.ki_benchmark_core_version SET version=4 WHERE singleton AND version=3;
ALTER TABLE public.ki_benchmark_core_version ADD CONSTRAINT ki_benchmark_core_version_version_check CHECK(version=4);
