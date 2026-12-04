CREATE TABLE public.session_policy (
  singleton boolean PRIMARY KEY CHECK(singleton),
  idle_minutes integer NOT NULL CHECK(idle_minutes BETWEEN 1 AND 10080),
  sweep_seconds integer NOT NULL CHECK(sweep_seconds BETWEEN 5 AND 300),
  revision bigint NOT NULL DEFAULT 0 CHECK(revision>=0)
);
INSERT INTO public.session_policy(singleton,idle_minutes,sweep_seconds) VALUES(true,15,60);
