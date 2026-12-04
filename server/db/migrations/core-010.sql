-- Preserve the former print history semantics for the SQL protocol cutover.
-- Existing prepared SQL receipts may lack a known page count; never invent it.
ALTER TABLE public.protocol_print_history
  ADD COLUMN page_count integer CHECK(page_count>=0),
  ADD COLUMN print_mode text NOT NULL DEFAULT 'bundle' CHECK(print_mode IN ('bundle','single')),
  ADD COLUMN recipients text[] NOT NULL DEFAULT '{}',
  ADD COLUMN actor_label text,
  ADD CONSTRAINT protocol_print_page_outcome CHECK(page_count IS NULL OR
    (success AND page_count>0 OR NOT success AND page_count=0));
CREATE INDEX protocol_print_entry_idx ON public.protocol_print_history(entry_id,printed_at,id);
