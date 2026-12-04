-- Archive receipts are technical evidence, not part of the resettable workspace.
CREATE TABLE public.manual_archive_history (
  request_id uuid PRIMARY KEY,
  scenario_id text NOT NULL CHECK(length(scenario_id) BETWEEN 1 AND 200),
  generation uuid,
  actor_id text NOT NULL,
  actor_label text NOT NULL,
  archive_name text NOT NULL UNIQUE CHECK(archive_name ~ '^core-[0-9a-f-]{36}[.]zip$'),
  archive_sha256 text NOT NULL CHECK(archive_sha256 ~ '^[0-9a-f]{64}$'),
  archive_bytes bigint NOT NULL CHECK(archive_bytes>0),
  row_counts jsonb NOT NULL CHECK(jsonb_typeof(row_counts)='object'),
  completed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- Preserve already existing SQL evidence on a schema update. This does not
-- read or import any old operational files.
INSERT INTO public.manual_archive_history(request_id,scenario_id,generation,actor_id,actor_label,
  archive_name,archive_sha256,archive_bytes,row_counts,completed_at)
SELECT a.correlation_id,a.scenario_id,s.correlation_id,a.actor_id,a.actor_label,
  a.snapshot->>'archive_name',a.snapshot->>'archive_sha256',(a.snapshot->>'archive_bytes')::bigint,
  a.snapshot->'row_counts',a.recorded_at
FROM public.operational_audit a
LEFT JOIN LATERAL (
  SELECT prior.correlation_id FROM public.operational_audit prior
  WHERE prior.scenario_id=a.scenario_id AND prior.entity_type='scenario' AND prior.action='start'
    AND prior.recorded_at<=a.recorded_at ORDER BY prior.recorded_at DESC,prior.id DESC LIMIT 1
) s ON true
WHERE a.entity_type='scenario' AND a.action='manual-archive';
