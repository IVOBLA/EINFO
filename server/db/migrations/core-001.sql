-- Initial SQL schema for existing ETB paths. Operational board/protocol/tasks
-- will be migrated in subsequent work packages; no old data imported.
CREATE TABLE public.einfo_etb (
  id uuid PRIMARY KEY, scenario_id text NOT NULL,
  nr integer NOT NULL CHECK(nr > 0),
  registered_at timestamptz NOT NULL DEFAULT clock_timestamp(), event_time timestamptz,
  direction text NOT NULL CHECK(direction IN ('ein','aus','intern')),
  address text NOT NULL, information text NOT NULL CHECK(length(information)>0),
  notes text NOT NULL, gz integer, gz_id text, correction_of integer,
  stab text NOT NULL, event text NOT NULL, actor_id text NOT NULL,
  actor_name text NOT NULL, actor_roles text[] NOT NULL,
  request_id uuid NOT NULL, request_payload jsonb NOT NULL,
  incident_id text, incident_label text, lifecycle_key text, source_key text,
  source_mode text, sender text NOT NULL CHECK(btrim(sender)<>''),
  revision integer NOT NULL DEFAULT 0 CHECK(revision>=0),
  revision_history jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(revision_history)='array'),
  UNIQUE(scenario_id,nr), UNIQUE(scenario_id,actor_id,request_id),
  FOREIGN KEY(scenario_id,correction_of) REFERENCES public.einfo_etb(scenario_id,nr)
);
CREATE UNIQUE INDEX einfo_etb_lifecycle_unique ON public.einfo_etb(scenario_id,lifecycle_key) WHERE lifecycle_key IS NOT NULL;
CREATE UNIQUE INDEX einfo_etb_source_unique ON public.einfo_etb(scenario_id,source_key) WHERE source_key IS NOT NULL;
CREATE TABLE public.einfo_etb_candidates (
  scenario_id text NOT NULL, source_key text NOT NULL, payload jsonb NOT NULL,
  status text NOT NULL CHECK(status IN ('pending','accepted','rejected','ignored','automatic')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), decided_at timestamptz,
  decided_by text, decision_note text, etb_nr integer,
  PRIMARY KEY(scenario_id,source_key),
  FOREIGN KEY(scenario_id,etb_nr) REFERENCES public.einfo_etb(scenario_id,nr)
);
CREATE INDEX einfo_etb_candidates_status_idx ON public.einfo_etb_candidates(scenario_id,status);
