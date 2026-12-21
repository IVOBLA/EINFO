-- Optional module revision 2 (Config). Append-only record of every change to
-- the execution grant. Only the privileged offline installer writes it; the
-- runtime role may read it. Not part of the maintenance checksums, so the
-- grant can always be withdrawn, also while a maintenance marker is open.
CREATE TABLE public.ki_benchmark_execution_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  enabled boolean NOT NULL,
  previous boolean NOT NULL,
  system_user_name text NOT NULL CHECK(system_user_name ~ '^[A-Za-z0-9_][A-Za-z0-9_.@-]{0,63}$'),
  host_name text NOT NULL CHECK(host_name ~ '^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$'),
  tool text NOT NULL DEFAULT 'install.sh' CHECK(tool='install.sh')
);
ALTER TABLE public.ki_benchmark_config_version DROP CONSTRAINT ki_benchmark_config_version_version_check;
UPDATE public.ki_benchmark_config_version SET version=2 WHERE singleton AND version=1;
ALTER TABLE public.ki_benchmark_config_version ADD CONSTRAINT ki_benchmark_config_version_version_check CHECK(version=2);
