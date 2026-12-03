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

-- Structurally ready for the later atomic module cutovers (AP4).
-- For now the file-backed modules remain authoritative; no migration,
-- dual writes or default fake scenario is created here.
CREATE TABLE public.scenarios (
  id text PRIMARY KEY CHECK(btrim(id)<>''),
  title text NOT NULL CHECK(btrim(title)<>''),
  stab text NOT NULL,
  exercise boolean NOT NULL,
  event_type text, initial_situation text, weather jsonb,
  started_at timestamptz, ended_at timestamptz,
  status text NOT NULL CHECK(status IN ('planned','active','ended')),
  CHECK(ended_at IS NULL OR started_at IS NOT NULL AND ended_at>=started_at)
);
CREATE TABLE public.scenario_state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  scenario_id text REFERENCES public.scenarios(id),
  active boolean NOT NULL DEFAULT false,
  generation uuid,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK(NOT active OR scenario_id IS NOT NULL AND generation IS NOT NULL)
);
INSERT INTO public.scenario_state(singleton,active) VALUES(true,false);
CREATE TABLE public.scenario_sequences (
  scenario_id text PRIMARY KEY REFERENCES public.scenarios(id),
  next_gz bigint NOT NULL DEFAULT 1 CHECK(next_gz>0),
  next_incident bigint NOT NULL DEFAULT 1 CHECK(next_incident>0)
);
CREATE TABLE public.staff_assignments (
  scenario_id text NOT NULL REFERENCES public.scenarios(id),
  role_id text NOT NULL, user_id text NOT NULL, user_label text NOT NULL,
  assigned_at timestamptz NOT NULL DEFAULT clock_timestamp(), released_at timestamptz,
  PRIMARY KEY(scenario_id,role_id,user_id,assigned_at),
  CHECK(released_at IS NULL OR released_at>=assigned_at)
);
CREATE TABLE public.board_columns (
  id text PRIMARY KEY, name text NOT NULL, sort_order integer NOT NULL UNIQUE CHECK(sort_order>=0)
);
INSERT INTO public.board_columns VALUES('neu','Neu',0),('in-bearbeitung','In Bearbeitung',1),('erledigt','Erledigt',2);
CREATE TABLE public.incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), scenario_id text NOT NULL REFERENCES public.scenarios(id),
  human_id bigint NOT NULL CHECK(human_id>0), title text NOT NULL,
  column_id text NOT NULL REFERENCES public.board_columns(id), sort_order integer NOT NULL CHECK(sort_order>=0),
  incident_type text, address text, latitude double precision, longitude double precision,
  description text NOT NULL DEFAULT '', notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  closed_at timestamptz, revision bigint NOT NULL DEFAULT 0 CHECK(revision>=0),
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(details)='object'),
  UNIQUE(scenario_id,human_id), UNIQUE(scenario_id,id),
  CHECK((latitude IS NULL)=(longitude IS NULL)),
  CHECK(latitude BETWEEN -90 AND 90), CHECK(longitude BETWEEN -180 AND 180)
);
CREATE INDEX incidents_board_idx ON public.incidents(scenario_id,column_id,sort_order);
CREATE TABLE public.incident_sections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), scenario_id text NOT NULL, incident_id uuid NOT NULL,
  name text NOT NULL, notes text NOT NULL DEFAULT '', sort_order integer NOT NULL DEFAULT 0,
  FOREIGN KEY(scenario_id,incident_id) REFERENCES public.incidents(scenario_id,id), UNIQUE(scenario_id,id), UNIQUE(scenario_id,incident_id,id)
);
CREATE INDEX incident_sections_parent_idx ON public.incident_sections(scenario_id,incident_id);
CREATE TABLE public.incident_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), scenario_id text NOT NULL, incident_id uuid NOT NULL,
  section_id uuid, unit_id text NOT NULL, unit_label text NOT NULL, crew integer CHECK(crew>=0),
  assigned_at timestamptz NOT NULL DEFAULT clock_timestamp(), released_at timestamptz,
  FOREIGN KEY(scenario_id,incident_id) REFERENCES public.incidents(scenario_id,id),
  FOREIGN KEY(scenario_id,incident_id,section_id) REFERENCES public.incident_sections(scenario_id,incident_id,id),
  CHECK(released_at IS NULL OR released_at>=assigned_at)
);
CREATE INDEX incident_assignment_idx ON public.incident_assignments(scenario_id,incident_id,released_at);
CREATE TABLE public.protocol_entries (
  id uuid NOT NULL DEFAULT gen_random_uuid(), scenario_id text NOT NULL REFERENCES public.scenarios(id),
  gz bigint NOT NULL CHECK(gz>0), event_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  direction text NOT NULL, channel text, message_type text, sender text NOT NULL,
  content text NOT NULL, responsibility text, status text NOT NULL,
  created_by text NOT NULL, created_by_label text NOT NULL,
  acknowledged_at timestamptz, completed_at timestamptz, incident_id uuid,
  revision bigint NOT NULL DEFAULT 0 CHECK(revision>=0),
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(details)='object'),
  PRIMARY KEY(id), UNIQUE(scenario_id,gz), UNIQUE(scenario_id,id),
  FOREIGN KEY(scenario_id,incident_id) REFERENCES public.incidents(scenario_id,id)
);
CREATE INDEX protocol_time_idx ON public.protocol_entries(scenario_id,event_at);
CREATE INDEX protocol_status_idx ON public.protocol_entries(scenario_id,status);
CREATE TABLE public.protocol_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), entry_id uuid NOT NULL REFERENCES public.protocol_entries(id),
  action text NOT NULL, responsibility text, status text, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE public.protocol_recipients (
  entry_id uuid NOT NULL REFERENCES public.protocol_entries(id), recipient_id text NOT NULL,
  recipient_label text NOT NULL, acknowledged_at timestamptz, PRIMARY KEY(entry_id,recipient_id)
);
CREATE TABLE public.protocol_history (
  entry_id uuid NOT NULL REFERENCES public.protocol_entries(id), revision bigint NOT NULL CHECK(revision>=0),
  action text NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor_id text NOT NULL, actor_label text NOT NULL, snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
  PRIMARY KEY(entry_id,revision)
);
CREATE TABLE public.protocol_print_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), entry_id uuid NOT NULL REFERENCES public.protocol_entries(id),
  printed_at timestamptz NOT NULL DEFAULT clock_timestamp(), actor_id text, printer text, success boolean NOT NULL
);
CREATE VIEW public.business_journal AS
 SELECT scenario_id,gz,id,event_at,direction,channel,sender,content,status,responsibility
 FROM public.protocol_entries;
CREATE TABLE public.tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), scenario_id text NOT NULL REFERENCES public.scenarios(id),
  role_id text NOT NULL, role_label text NOT NULL, title text NOT NULL, description text NOT NULL DEFAULT '',
  status text NOT NULL, responsible_id text, responsible_label text, priority text, due_at timestamptz,
  protocol_id uuid, incident_id uuid, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(), revision bigint NOT NULL DEFAULT 0 CHECK(revision>=0),
  FOREIGN KEY(scenario_id,protocol_id) REFERENCES public.protocol_entries(scenario_id,id),
  FOREIGN KEY(scenario_id,incident_id) REFERENCES public.incidents(scenario_id,id),
  UNIQUE(scenario_id,id)
);
CREATE INDEX tasks_role_status_idx ON public.tasks(scenario_id,role_id,status,due_at);
CREATE TABLE public.task_history (
  task_id uuid NOT NULL REFERENCES public.tasks(id), revision bigint NOT NULL CHECK(revision>=0),
  action text NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor_id text NOT NULL, actor_label text NOT NULL, snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
  PRIMARY KEY(task_id,revision)
);
CREATE TABLE public.unit_status (
  scenario_id text NOT NULL REFERENCES public.scenarios(id), unit_id text NOT NULL, unit_label text NOT NULL,
  organization_label text NOT NULL, crew integer CHECK(crew>=0), status text NOT NULL,
  alerted_at timestamptz, changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(scenario_id,unit_id)
);
CREATE TABLE public.unit_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), scenario_id text NOT NULL,
  unit_id text NOT NULL, incident_id uuid NOT NULL,
  assigned_at timestamptz NOT NULL DEFAULT clock_timestamp(), released_at timestamptz,
  FOREIGN KEY(scenario_id,unit_id) REFERENCES public.unit_status(scenario_id,unit_id),
  FOREIGN KEY(scenario_id,incident_id) REFERENCES public.incidents(scenario_id,id),
  CHECK(released_at IS NULL OR released_at>=assigned_at)
);
CREATE UNIQUE INDEX unit_assignment_active_idx ON public.unit_assignments(scenario_id,unit_id) WHERE released_at IS NULL;
CREATE TABLE public.vehicle_positions (
  scenario_id text NOT NULL, unit_id text NOT NULL, recorded_at timestamptz NOT NULL,
  latitude double precision NOT NULL CHECK(latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK(longitude BETWEEN -180 AND 180), source text NOT NULL,
  PRIMARY KEY(scenario_id,unit_id,recorded_at),
  FOREIGN KEY(scenario_id,unit_id) REFERENCES public.unit_status(scenario_id,unit_id)
);
CREATE TABLE public.operational_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), scenario_id text NOT NULL REFERENCES public.scenarios(id),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(), actor_id text NOT NULL, actor_label text NOT NULL,
  entity_type text NOT NULL, entity_id text NOT NULL, action text NOT NULL, correlation_id uuid,
  snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object')
);
CREATE INDEX operational_audit_idx ON public.operational_audit(scenario_id,recorded_at);
CREATE TABLE public.incident_history (
  incident_id uuid NOT NULL REFERENCES public.incidents(id), revision bigint NOT NULL CHECK(revision>=0),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(), action text NOT NULL, actor_id text NOT NULL,
  actor_label text NOT NULL, snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
  PRIMARY KEY(incident_id,revision)
);
CREATE TABLE public.attachment_references (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), scenario_id text NOT NULL REFERENCES public.scenarios(id),
  storage_key text NOT NULL CHECK(storage_key<>'' AND left(storage_key,1)<>'/' AND storage_key !~ '(^|/)[.][.](/|$)'),
  version bigint NOT NULL CHECK(version>0), sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
  byte_count bigint NOT NULL CHECK(byte_count>=0), original_name text NOT NULL,
  state text NOT NULL CHECK(state IN ('pending','published','delete_pending','missing')),
  protocol_id uuid, incident_id uuid, task_id uuid, mailbox_message_id text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(storage_key,version),
  FOREIGN KEY(scenario_id,protocol_id) REFERENCES public.protocol_entries(scenario_id,id),
  FOREIGN KEY(scenario_id,incident_id) REFERENCES public.incidents(scenario_id,id),
  FOREIGN KEY(scenario_id,task_id) REFERENCES public.tasks(scenario_id,id)
);
-- The file writer is not enabled until AP4; pins and reference validation are
-- required before snapshots of file-backed data can be called consistent.
CREATE TABLE public.attachment_backup_pins (
  backup_id uuid NOT NULL, attachment_id uuid NOT NULL REFERENCES public.attachment_references(id),
  expires_at timestamptz NOT NULL, PRIMARY KEY(backup_id,attachment_id)
);
