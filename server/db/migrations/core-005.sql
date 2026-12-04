-- Print outcomes refer to the exact immutable message revision that was rendered.
ALTER TABLE public.protocol_print_history
  ADD COLUMN printed_revision bigint NOT NULL DEFAULT 0 CHECK(printed_revision>=0),
  ADD CONSTRAINT protocol_print_revision_fk FOREIGN KEY(entry_id,printed_revision)
    REFERENCES public.protocol_history(entry_id,revision);
