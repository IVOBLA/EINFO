-- A board reset or "Erledigt leeren" hides cards without deleting their
-- identity, GZ/task references, assignments, attachments or audit history.
ALTER TABLE public.incidents ADD COLUMN archived_at timestamptz;
CREATE INDEX incidents_visible_board_idx ON public.incidents(scenario_id,column_id,sort_order)
  WHERE archived_at IS NULL;
