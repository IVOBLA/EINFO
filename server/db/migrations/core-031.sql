ALTER TABLE public.unit_status ADD COLUMN unavailable_reason text
  CHECK (unavailable_reason IS NULL OR (NOT available AND length(btrim(unavailable_reason)) BETWEEN 1 AND 500));
ALTER TABLE public.group_status ADD COLUMN unavailable_reason text
  CHECK (unavailable_reason IS NULL OR (NOT available AND length(btrim(unavailable_reason)) BETWEEN 1 AND 500));
