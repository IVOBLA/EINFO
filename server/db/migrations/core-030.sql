-- Original operational crew strength is retained while S1 reduces vehicle crews.
ALTER TABLE public.unit_status ADD COLUMN crew_standard integer CHECK (crew_standard >= 0);
