-- Durable mail acquisition identity. A queued provider message is never
-- rebound to a different Core workspace after a restart or initialsetup.
-- NULL is reserved for previously unbound messages; no data is migrated.
ALTER TABLE public.mail_inbox_pending
  ADD COLUMN scope_id text,
  ADD COLUMN scope_generation uuid,
  ADD CONSTRAINT mail_inbox_pending_scope CHECK(
    (scope_id IS NULL AND scope_generation IS NULL) OR
    (scope_id IS NOT NULL AND length(scope_id) BETWEEN 1 AND 200));
ALTER TABLE public.mail_inbox_processed
  ADD COLUMN scope_id text,
  ADD COLUMN scope_generation uuid,
  ADD COLUMN disposition text NOT NULL DEFAULT 'processed'
    CHECK(disposition IN ('processed','committed','stale','unbound')),
  ADD CONSTRAINT mail_inbox_processed_scope CHECK(
    (scope_id IS NULL AND scope_generation IS NULL) OR
    (scope_id IS NOT NULL AND length(scope_id) BETWEEN 1 AND 200));
