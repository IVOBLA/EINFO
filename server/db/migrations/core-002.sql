-- AP4 protocol persistence. The initial AP4 tables had no runtime access.
-- Keep v1 ETB data untouched; add only fields needed for the Core domain.
ALTER TABLE public.protocol_entries
  ADD COLUMN request_key text CHECK(request_key IS NULL OR (length(request_key) BETWEEN 1 AND 100 AND request_key ~ '^[A-Za-z0-9._:-]+$')),
  ADD COLUMN request_digest text CHECK(request_digest IS NULL OR request_digest ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT protocol_request_pair CHECK((request_key IS NULL)=(request_digest IS NULL));
CREATE UNIQUE INDEX protocol_request_unique ON public.protocol_entries(scenario_id,request_key) WHERE request_key IS NOT NULL;
ALTER TABLE public.protocol_actions ADD COLUMN position integer CHECK(position>=0);
ALTER TABLE public.protocol_recipients ADD COLUMN position integer CHECK(position>=0);
CREATE UNIQUE INDEX protocol_action_position ON public.protocol_actions(entry_id,position) WHERE position IS NOT NULL;
CREATE UNIQUE INDEX protocol_recipient_position ON public.protocol_recipients(entry_id,position) WHERE position IS NOT NULL;
ALTER TABLE public.scenarios ADD COLUMN details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(details)='object');
-- Snapshot IDs are reserved even for empty manifests; a retry must not
-- silently pin data that appeared after the original snapshot.
CREATE TABLE public.attachment_backup_sets (
  backup_id uuid PRIMARY KEY,
  scenario_id text NOT NULL REFERENCES public.scenarios(id),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.attachment_backup_pins
  ADD CONSTRAINT attachment_backup_set_fk FOREIGN KEY(backup_id) REFERENCES public.attachment_backup_sets(backup_id);

-- Tasks may originate from one message and link additional messages.
ALTER TABLE public.tasks ADD COLUMN details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(details)='object'),
  ADD COLUMN deleted_at timestamptz;
CREATE TABLE public.task_protocol_links (
  scenario_id text NOT NULL, task_id uuid NOT NULL, protocol_id uuid NOT NULL,
  PRIMARY KEY(scenario_id,task_id,protocol_id),
  FOREIGN KEY(scenario_id,task_id) REFERENCES public.tasks(scenario_id,id),
  FOREIGN KEY(scenario_id,protocol_id) REFERENCES public.protocol_entries(scenario_id,id)
);
CREATE INDEX task_protocol_reverse_idx ON public.task_protocol_links(scenario_id,protocol_id,task_id);

-- Board sections and independent areas are cards, not embedded incident sections.
-- Composite reference prevents cross-scenario assignments and non-section parents.
ALTER TABLE public.incidents
  ADD COLUMN card_kind text NOT NULL DEFAULT 'incident' CHECK(card_kind IN ('incident','section','area')),
  ADD COLUMN area_card_id uuid,
  ADD COLUMN manual_personnel integer CHECK(manual_personnel>=0),
  ADD COLUMN area_parent_kind text GENERATED ALWAYS AS
    (CASE WHEN area_card_id IS NOT NULL THEN 'section'::text END) STORED,
  ADD CONSTRAINT incident_card_kind_unique UNIQUE(scenario_id,id,card_kind),
  ADD CONSTRAINT incident_section_parent FOREIGN KEY(scenario_id,area_card_id,area_parent_kind)
    REFERENCES public.incidents(scenario_id,id,card_kind),
  ADD CONSTRAINT incident_section_hierarchy CHECK(area_card_id IS NULL OR (card_kind<>'section' AND area_card_id<>id));
CREATE INDEX incidents_area_idx ON public.incidents(scenario_id,area_card_id) WHERE area_card_id IS NOT NULL;
CREATE INDEX unit_assignment_incident_active_idx ON public.unit_assignments(scenario_id,incident_id) WHERE released_at IS NULL;
-- Closed cards retain the direct manpower at the point of completion.
-- Unique historical unit IDs come from the assignment table.
ALTER TABLE public.incidents ADD COLUMN closed_personnel bigint CHECK(closed_personnel>=0);
CREATE INDEX unit_assignment_incident_history_idx ON public.unit_assignments(scenario_id,incident_id,unit_id);
-- Section color is canonical, child cards derive their display color.
ALTER TABLE public.incidents ADD COLUMN section_color text,
  ADD CONSTRAINT incident_section_color_check CHECK(
    (card_kind='section' AND section_color IS NOT NULL AND section_color ~ '^#[0-9a-f]{6}$')
    OR (card_kind<>'section' AND section_color IS NULL));
