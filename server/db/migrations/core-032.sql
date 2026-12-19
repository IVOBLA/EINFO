-- Generic durable exclusive maintenance guard. No dependency on optional modules.
CREATE TABLE public.exclusive_maintenance (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 operation_id uuid NOT NULL UNIQUE,
 -- A resumed operation reuses its ID, never its acquisition generation.
 lease_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 purpose text NOT NULL CHECK(length(purpose) BETWEEN 1 AND 100),
 actor_id text NOT NULL CHECK(length(actor_id) BETWEEN 1 AND 200),
 started_at timestamptz NOT NULL DEFAULT clock_timestamp()
);


-- Hold the exact current lease row until the calling Core transaction ends.
-- No UPDATE privilege on the marker is needed by the runtime role.
CREATE FUNCTION public.lock_exclusive_maintenance(expected_operation uuid, expected_lease uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  PERFORM 1 FROM public.exclusive_maintenance
    WHERE singleton AND operation_id=expected_operation AND lease_id=expected_lease
    FOR KEY SHARE;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.lock_exclusive_maintenance(uuid,uuid) FROM PUBLIC;
