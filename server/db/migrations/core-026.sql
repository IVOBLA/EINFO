-- Curated, human-confirmed knowledge. No LLM-generated facts are imported.
CREATE SCHEMA ai_memory;
REVOKE ALL ON SCHEMA ai_memory FROM PUBLIC;
CREATE TABLE ai_memory.knowledge (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_kind text NOT NULL CHECK(scope_kind IN ('user','role','system','incident')),
  scope_key text NOT NULL CHECK(length(scope_key) BETWEEN 1 AND 200),
  scenario_id text REFERENCES public.scenarios(id) ON DELETE CASCADE,
  subject text NOT NULL CHECK(length(btrim(subject)) BETWEEN 1 AND 300),
  content text NOT NULL CHECK(length(btrim(content)) BETWEEN 1 AND 4000),
  source text NOT NULL CHECK(length(source) BETWEEN 1 AND 200),
  verified boolean NOT NULL DEFAULT false,
  created_by text NOT NULL, changed_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  valid_until timestamptz,
  deleted_at timestamptz,
  revision integer NOT NULL DEFAULT 0 CHECK(revision>=0),
  CHECK((scope_kind='incident')=(scenario_id IS NOT NULL)),
  CHECK(scope_kind<>'incident' OR scope_key=scenario_id),
  CHECK(scope_kind<>'system' OR scope_key='system')
);
CREATE UNIQUE INDEX ai_memory_subject_unique ON ai_memory.knowledge(scope_kind,scope_key,lower(btrim(subject))) WHERE deleted_at IS NULL;
CREATE INDEX ai_memory_scope_idx ON ai_memory.knowledge(scope_kind,scope_key,changed_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX ai_memory_search_idx ON ai_memory.knowledge USING gin(to_tsvector('german',subject||' '||content)) WHERE deleted_at IS NULL;
CREATE TABLE ai_memory.history (
  knowledge_id uuid NOT NULL REFERENCES ai_memory.knowledge(id) ON DELETE CASCADE,
  revision integer NOT NULL,
  action text NOT NULL CHECK(action IN ('create','correct','forget','verify')),
  actor_id text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  snapshot jsonb NOT NULL,
  PRIMARY KEY(knowledge_id,revision)
);
