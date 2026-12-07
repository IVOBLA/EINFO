CREATE FUNCTION public.protect_regional_etb_snapshot()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.request_payload ? 'regional'
     AND (NEW.request_payload IS DISTINCT FROM OLD.request_payload
       OR NEW.source_key IS DISTINCT FROM OLD.source_key
       OR NEW.scenario_id IS DISTINCT FROM OLD.scenario_id
       OR NEW.id IS DISTINCT FROM OLD.id) THEN
    RAISE EXCEPTION 'ETB regional snapshot linkage is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER protect_regional_etb_snapshot
BEFORE UPDATE OF request_payload,source_key,scenario_id,id ON public.einfo_etb
FOR EACH ROW EXECUTE FUNCTION public.protect_regional_etb_snapshot();
