INSERT INTO public.module_defaults(module,settings) VALUES('mailInbox', '{"enabled":false,"mode":"filesystem","pollSeconds":60,"limit":50,"allowedFrom":[],"deleteAfterRead":false,"quietLogMinutes":60,"imap":{"host":"","port":993,"secure":true,"mailbox":"INBOX","user":"","rejectUnauthorized":true},"pop3":{"host":"","port":995,"secure":true,"user":"","rejectUnauthorized":true}}');
CREATE TABLE public.mail_inbox_processed (
  source_key text NOT NULL CHECK(source_key ~ '^[a-f0-9]{64}$'),
  message_key text NOT NULL CHECK(message_key ~ '^[a-f0-9]{64}$'),
  processed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  original_id text, raw bytea,
  PRIMARY KEY(source_key,message_key)
);
CREATE INDEX mail_inbox_processed_recent ON public.mail_inbox_processed(source_key,processed_at DESC);
-- Durable pre-ingest queue: no IMAP/POP3/local message is removed before its
-- raw bytes are present here. Pending messages survive restart and DB errors.
CREATE TABLE public.mail_inbox_pending (
  source_key text NOT NULL CHECK(source_key ~ '^[a-f0-9]{64}$'),
  message_key text NOT NULL CHECK(message_key ~ '^[a-f0-9]{64}$'),
  original_id text NOT NULL,
  raw bytea NOT NULL,
  queued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(source_key,message_key)
);
CREATE INDEX mail_inbox_pending_order ON public.mail_inbox_pending(source_key,queued_at);
