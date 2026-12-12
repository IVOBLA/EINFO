-- Generic durable exclusive maintenance guard. No dependency on optional modules.
CREATE TABLE public.exclusive_maintenance (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 operation_id uuid NOT NULL UNIQUE,
 purpose text NOT NULL CHECK(length(purpose) BETWEEN 1 AND 100),
 actor_id text NOT NULL CHECK(length(actor_id) BETWEEN 1 AND 200),
 started_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
