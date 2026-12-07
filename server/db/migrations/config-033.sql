-- There are no existing messages to transfer to Core.
DO $$
BEGIN
  IF EXISTS(SELECT 1 FROM public.mailbox_messages)
    OR EXISTS(SELECT 1 FROM public.mail_inbox_pending)
    OR EXISTS(SELECT 1 FROM public.mail_inbox_processed) THEN
    RAISE EXCEPTION 'Config enthält noch Maildaten. Core-Umstellung abgebrochen.';
  END IF;
END $$;
DROP TABLE public.mailbox_attachments, public.mailbox_messages, public.mail_inbox_pending, public.mail_inbox_processed;
ALTER TABLE public.mailboxes DROP COLUMN uid_validity, DROP COLUMN last_uid, DROP COLUMN index_revision;
