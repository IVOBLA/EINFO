-- Logical paths are mutable; the physical payload key never changes.
ALTER TABLE public.file_metadata
  ADD COLUMN payload_id uuid UNIQUE,
  ADD COLUMN attributes jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(attributes)='object'),
  ADD COLUMN is_folder boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT file_metadata_shape CHECK(
    (is_folder AND payload_id IS NULL AND byte_count=0 AND sha256=repeat('0',64))
    OR (NOT is_folder AND payload_id IS NOT NULL)
  );
