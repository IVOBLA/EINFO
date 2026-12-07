CREATE TABLE public.mailbox_deletion_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role_key text NOT NULL REFERENCES public.mailbox_state(role_key),
  actor_id text NOT NULL,
  folder text NOT NULL CHECK(folder IN ('inbox','sent')),
  message_ids uuid[] NOT NULL CHECK(cardinality(message_ids)>0),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
