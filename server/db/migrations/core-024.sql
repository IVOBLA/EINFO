-- Per-user, per-content-revision receipts. Independent of operational archives.
CREATE TABLE public.weather_warning_receipts (
  user_id text NOT NULL CHECK (length(user_id) BETWEEN 1 AND 200),
  revision text NOT NULL CHECK (revision ~ '^[0-9a-f]{64}$'),
  read_at timestamptz,
  sounded_at timestamptz,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, revision),
  CHECK (read_at IS NOT NULL OR sounded_at IS NOT NULL)
);
CREATE INDEX weather_warning_receipts_expiry_idx ON public.weather_warning_receipts(expires_at);
