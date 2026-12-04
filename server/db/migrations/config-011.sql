-- First-start master and session lifecycle; no accounts or secrets created.
CREATE TABLE public.user_master (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  salt text NOT NULL, params jsonb NOT NULL CHECK(jsonb_typeof(params)='object'),
  verifier text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.user_roles ADD COLUMN sort_order integer NOT NULL DEFAULT 0 CHECK(sort_order>=0);
ALTER TABLE public.user_sessions ADD COLUMN last_seen_at timestamptz NOT NULL DEFAULT clock_timestamp();
CREATE INDEX user_sessions_active_idx ON public.user_sessions(last_seen_at,expires_at) WHERE revoked_at IS NULL;
ALTER TABLE public.users ADD CONSTRAINT users_display_name_required CHECK(btrim(display_name)<>'');
-- Keep historical user IDs referenced by file metadata and audit.
DROP INDEX public.users_username_idx;
CREATE UNIQUE INDEX users_username_idx ON public.users(lower(username)) WHERE enabled;
