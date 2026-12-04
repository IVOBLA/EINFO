-- Mailbox role configuration, cursor and message bodies have a single SQL owner.
ALTER TABLE public.mailboxes ADD COLUMN role_key text NOT NULL UNIQUE CHECK(role_key ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$'),
  ADD COLUMN configured boolean NOT NULL DEFAULT true,
  ADD COLUMN uid_validity text,
  ADD COLUMN last_uid bigint NOT NULL DEFAULT 0 CHECK(last_uid>=0),
  ADD COLUMN index_revision bigint NOT NULL DEFAULT 0 CHECK(index_revision>=0);
ALTER TABLE public.mailbox_messages ADD COLUMN body jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(body)='object');
CREATE TABLE public.mailbox_policy (
  singleton boolean PRIMARY KEY CHECK(singleton),
  poll_seconds integer NOT NULL CHECK(poll_seconds BETWEEN 20 AND 3600),
  revision bigint NOT NULL DEFAULT 0
);
INSERT INTO public.mailbox_policy(singleton,poll_seconds) VALUES(true,60);

-- Mail body and attachment bytes commit atomically with the IMAP cursor;
-- no filesystem dependency or dangling references in Config backups.
CREATE TABLE public.mailbox_attachments (
  message_id uuid NOT NULL REFERENCES public.mailbox_messages(id) ON DELETE CASCADE,
  ordinal integer NOT NULL CHECK(ordinal>=0),
  content bytea NOT NULL CHECK(octet_length(content)<=26214400),
  PRIMARY KEY(message_id,ordinal)
);
