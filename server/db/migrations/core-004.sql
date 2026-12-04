-- Durable non-operative reset receipts survive the clearing of all event data.
CREATE TABLE public.initialsetup_history (
  request_id uuid PRIMARY KEY,
  previous_scenario_id text,
  previous_generation uuid,
  new_scenario_id text NOT NULL UNIQUE,
  actor_id text NOT NULL,
  actor_label text NOT NULL,
  archive_name text NOT NULL UNIQUE CHECK(archive_name ~ '^core-[0-9a-f-]{36}[.]zip$'),
  archive_sha256 text NOT NULL CHECK(archive_sha256 ~ '^[0-9a-f]{64}$'),
  archive_bytes bigint NOT NULL CHECK(archive_bytes>0),
  row_counts jsonb NOT NULL CHECK(jsonb_typeof(row_counts)='object'),
  request_digest text NOT NULL CHECK(request_digest ~ '^[0-9a-f]{64}$'),
  completed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
