-- Database-backed edit leases are scoped by immutable entry identity, not
-- by a re-used business number. They are shared across server processes.
CREATE TABLE public.protocol_edit_locks (
  scenario_id text NOT NULL,
  entry_id uuid NOT NULL,
  owner_id text NOT NULL CHECK(btrim(owner_id)<>''),
  username text,
  owner_label text NOT NULL CHECK(btrim(owner_label)<>''),
  locked_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK(expires_at>locked_at),
  PRIMARY KEY(scenario_id,entry_id),
  FOREIGN KEY(scenario_id,entry_id) REFERENCES public.protocol_entries(scenario_id,id)
);
CREATE INDEX protocol_edit_owner_idx ON public.protocol_edit_locks(scenario_id,owner_id);
-- Retain the generated PDF's basename in the immutable print receipt.
ALTER TABLE public.protocol_print_history ADD COLUMN file_name text
  CHECK(file_name IS NULL OR (length(file_name) BETWEEN 1 AND 500 AND strpos(file_name,'/')=0 AND strpos(file_name,chr(92))=0));
