-- Optional module revision 3 (Config). The execution grant can also be changed
-- in the admin panel (Administrator with unlocked master key). The runtime role
-- receives no direct write right on the grant or its log: it may only call this
-- SECURITY DEFINER function, which always logs tool 'adminpanel' and the ESAS
-- user. Entries of install.sh therefore cannot be forged over HTTP.
ALTER TABLE public.ki_benchmark_execution_log DROP CONSTRAINT ki_benchmark_execution_log_tool_check;
ALTER TABLE public.ki_benchmark_execution_log
  ADD COLUMN esas_user text CHECK(esas_user IS NULL OR (length(esas_user) BETWEEN 1 AND 200 AND esas_user !~ '[[:cntrl:]]')),
  ADD CONSTRAINT ki_benchmark_execution_log_tool_check CHECK(tool IN ('install.sh','adminpanel')),
  ADD CONSTRAINT ki_benchmark_execution_log_actor_check CHECK((tool='adminpanel')=(esas_user IS NOT NULL));
CREATE FUNCTION public.ki_benchmark_set_execution(p_enabled boolean,p_esas_user text,p_system_user text,p_host text)
RETURNS TABLE(previous boolean,enabled boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_previous boolean;
BEGIN
  IF p_enabled IS NULL THEN RAISE EXCEPTION 'Ungültige Freigabeaktion' USING ERRCODE='22023'; END IF;
  PERFORM set_config('lock_timeout','5s',true);
  SELECT s.enabled INTO v_previous FROM public.ki_benchmark_settings s WHERE s.singleton FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Moduleinstellungen fehlen' USING ERRCODE='P0002'; END IF;
  UPDATE public.ki_benchmark_settings SET enabled=p_enabled WHERE singleton;
  INSERT INTO public.ki_benchmark_execution_log(enabled,previous,system_user_name,host_name,tool,esas_user)
    VALUES(p_enabled,v_previous,p_system_user,p_host,'adminpanel',p_esas_user);
  RETURN QUERY SELECT v_previous,p_enabled;
END $$;
REVOKE ALL ON FUNCTION public.ki_benchmark_set_execution(boolean,text,text,text) FROM PUBLIC;
ALTER TABLE public.ki_benchmark_config_version DROP CONSTRAINT ki_benchmark_config_version_version_check;
UPDATE public.ki_benchmark_config_version SET version=3 WHERE singleton AND version=2;
ALTER TABLE public.ki_benchmark_config_version ADD CONSTRAINT ki_benchmark_config_version_version_check CHECK(version=3);
