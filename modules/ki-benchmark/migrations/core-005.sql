-- Optional module revision 5 (Core). The reason of a run that did not complete is
-- stored as a fixed code of failureCatalog.mjs with its hint, never as free text.
-- Runs recorded before this revision keep NULL ("Grund nicht erfasst").
ALTER TABLE public.ki_benchmark_runs
  ADD COLUMN failure_code text CONSTRAINT ki_benchmark_runs_failure_code_check CHECK (failure_code IN (
    'ABORTED','INTERRUPTED','TASK_CONFIG_CHANGED','BASE_PROFILE_CHANGED','PROFILE_INVALID',
    'TEMPLATES_CHANGED','TEMPLATE_INVALID','CATALOG_OUTDATED','PLAN_INVALID','CUSTOM_CASE_CHANGED',
    'RUN_NOT_STARTABLE','SEQUENCE_INCONSISTENT','SERVER_CHANGED','OLLAMA_VERSION_CHANGED','OLLAMA_UNREACHABLE',
    'OLLAMA_RESPONSE_INVALID','MODEL_MISSING','MODEL_CHANGED','MODEL_LOAD_FAILED','MODEL_UNSUPPORTED',
    'MODEL_NO_ANSWER','FOREIGN_MODEL','MODEL_NOT_UNLOADED','TIMEOUT','KNOWLEDGE_CHANGED',
    'KNOWLEDGE_UNAVAILABLE','APPLICATION_UNCONFIRMED','WORKER_FAILED','EXECUTION_DISABLED','NOT_AUTHORIZED',
    'STAFF_ACTIVE','MASTER_LOCKED','OTHER_OPERATION','EXTERNAL_ACCESS','OPEN_REQUESTS',
    'MAINTENANCE_LOCK','STORAGE_FAILED','UNKNOWN')),
  ADD COLUMN failure_hint text CONSTRAINT ki_benchmark_runs_failure_hint_check CHECK (length(failure_hint) BETWEEN 1 AND 300),
  ADD CONSTRAINT ki_benchmark_runs_failure_check CHECK (
    (failure_code IS NULL)=(failure_hint IS NULL) AND (failure_code IS NULL OR status NOT IN ('running','completed')));
ALTER TABLE public.ki_benchmark_core_version DROP CONSTRAINT ki_benchmark_core_version_version_check;
UPDATE public.ki_benchmark_core_version SET version=5 WHERE singleton AND version=4;
ALTER TABLE public.ki_benchmark_core_version ADD CONSTRAINT ki_benchmark_core_version_version_check CHECK(version=5);
