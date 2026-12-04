-- Persist the ordered task columns per workspace and role. Existing SQL rows
-- get deterministic positions; no legacy file contents are read.
ALTER TABLE public.tasks ADD COLUMN sort_order bigint NOT NULL DEFAULT 0;
WITH ranked AS (
  SELECT id,row_number() OVER(PARTITION BY scenario_id,role_id,status ORDER BY created_at DESC,id)-1 AS position
  FROM public.tasks WHERE deleted_at IS NULL
)
UPDATE public.tasks t SET sort_order=ranked.position FROM ranked WHERE t.id=ranked.id;
CREATE INDEX tasks_board_order_idx ON public.tasks(scenario_id,role_id,status,sort_order,id) WHERE deleted_at IS NULL;
