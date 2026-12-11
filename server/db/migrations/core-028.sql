-- Completed conversational turns are private to their actual actor and role.
-- A copy of each turn is captured by the existing restricted operational
-- archive; the live table cascades when Initialsetup removes its workspace.
CREATE TABLE ai_memory.conversations (
 scenario_id text NOT NULL REFERENCES public.scenarios(id) ON DELETE CASCADE,
 conversation_id uuid NOT NULL, turn_id uuid NOT NULL, actor_id text NOT NULL,
 role_id text NOT NULL, question text NOT NULL CHECK(length(question) BETWEEN 1 AND 12000),
 answer text NOT NULL CHECK(length(answer) BETWEEN 1 AND 64000),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(scenario_id,actor_id,role_id,conversation_id,turn_id)
);
CREATE INDEX ai_conversations_actor_idx ON ai_memory.conversations(scenario_id,actor_id,role_id,conversation_id,recorded_at);
