-- Config template removals preserve immutable operational identity and history.
ALTER TABLE public.unit_status DROP CONSTRAINT unit_clone_retirement;
ALTER TABLE public.unit_status ADD CONSTRAINT unit_clone_retirement
  CHECK(retired_at IS NULL OR origin IN ('clone','template'));
