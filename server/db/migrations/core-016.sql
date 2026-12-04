-- Automated delivery receipts are distinct from the Meldestelle print
-- bundle: they do not increment the bundle count or lock its content edits.
ALTER TABLE public.protocol_print_history DROP CONSTRAINT protocol_print_history_print_mode_check;
ALTER TABLE public.protocol_print_history ADD CONSTRAINT protocol_print_history_print_mode_check
  CHECK(print_mode IN ('bundle','single','auto','line'));
CREATE INDEX operational_print_cursor_idx
  ON public.operational_audit(scenario_id,entity_type,entity_id,recorded_at DESC,id DESC)
  WHERE entity_type='print_delivery' AND action='cursor';
