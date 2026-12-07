CREATE TABLE public.mailbox_state (
  role_key text PRIMARY KEY CHECK(role_key ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$'),
  source_key text,
  uid_validity text,
  last_uid bigint NOT NULL DEFAULT 0 CHECK(last_uid>=0),
  index_revision bigint NOT NULL DEFAULT 0 CHECK(index_revision>=0)
);
CREATE TABLE public.mailbox_messages (
  id uuid PRIMARY KEY,
  role_key text NOT NULL REFERENCES public.mailbox_state(role_key),
  metadata jsonb NOT NULL,
  body jsonb NOT NULL
);
CREATE INDEX mailbox_messages_order_idx ON public.mailbox_messages(role_key,id);
CREATE TABLE public.mailbox_receipts (
  role_key text NOT NULL REFERENCES public.mailbox_state(role_key),
  source_key text NOT NULL,
  message_id text NOT NULL,
  PRIMARY KEY(role_key,source_key,message_id)
);
CREATE TABLE public.mailbox_attachments (
  message_id uuid NOT NULL REFERENCES public.mailbox_messages(id) ON DELETE CASCADE,
  ordinal integer NOT NULL CHECK(ordinal>=0),
  content bytea NOT NULL CHECK(octet_length(content)<=26214400),
  PRIMARY KEY(message_id,ordinal)
);

-- Parsed messages and receipts can be restored and processed without MIME bytes.
CREATE TABLE public.mail_inbox_messages (
  source_key text NOT NULL CHECK(source_key ~ '^[a-f0-9]{64}$'),
  message_key text NOT NULL CHECK(message_key ~ '^[a-f0-9]{64}$'),
  original_id text NOT NULL,
  message jsonb NOT NULL,
  raw_digest text NOT NULL,
  queued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  processed_at timestamptz,
  disposition text CHECK(disposition IN ('processed','committed','stale','unbound')),
  scope_id text,
  scope_generation uuid,
  CHECK((scope_id IS NULL AND scope_generation IS NULL) OR (scope_id IS NOT NULL AND length(scope_id) BETWEEN 1 AND 200)),
  PRIMARY KEY(source_key,message_key)
);
CREATE INDEX mail_inbox_pending_order ON public.mail_inbox_messages(source_key,queued_at,message_key)
  WHERE processed_at IS NULL;
CREATE TABLE public.mail_inbox_payloads (
  source_key text NOT NULL,
  message_key text NOT NULL,
  raw bytea NOT NULL CHECK(octet_length(raw)<=52428800),
  PRIMARY KEY(source_key,message_key),
  FOREIGN KEY(source_key,message_key) REFERENCES public.mail_inbox_messages ON DELETE CASCADE
);

-- Copies explicitly filed by users remain independent of mailbox retention.
CREATE TABLE public.mail_filed_payloads (
  id uuid PRIMARY KEY,
  content bytea NOT NULL CHECK(octet_length(content)<=26214400)
);
