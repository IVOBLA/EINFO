-- Scenario-scoped availability and position events. No legacy file imports.
ALTER TABLE public.unit_status
  ADD COLUMN available boolean NOT NULL DEFAULT true,
  ADD COLUMN unavailable_until timestamptz,
  ADD CONSTRAINT unit_availability_until CHECK(NOT available OR unavailable_until IS NULL);
CREATE TABLE public.group_status (
  scenario_id text NOT NULL REFERENCES public.scenarios(id),
  organization_label text NOT NULL CHECK(btrim(organization_label)<>''),
  available boolean NOT NULL DEFAULT true,
  unavailable_until timestamptz,
  alerted boolean NOT NULL DEFAULT false,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(scenario_id,organization_label),
  CHECK(NOT available OR unavailable_until IS NULL)
);
-- Each position channel has its own history; clearing a channel is an
-- immutable event, not deletion of the last recorded fix.
ALTER TABLE public.vehicle_positions
  ALTER COLUMN latitude DROP NOT NULL,
  ALTER COLUMN longitude DROP NOT NULL,
  ADD COLUMN channel text NOT NULL DEFAULT 'gps' CHECK(channel IN ('gps','override')),
  ADD COLUMN incident_id uuid,
  ADD CONSTRAINT position_coordinate_pair CHECK((latitude IS NULL)=(longitude IS NULL)),
  ADD CONSTRAINT position_incident_scope FOREIGN KEY(scenario_id,incident_id) REFERENCES public.incidents(scenario_id,id);
ALTER TABLE public.vehicle_positions DROP CONSTRAINT vehicle_positions_pkey;
ALTER TABLE public.vehicle_positions ADD PRIMARY KEY(scenario_id,unit_id,channel,recorded_at);
