-- Feedback is experience, not verified operational fact; retained across Initialsetup.
CREATE TABLE ai_memory.feedback (
  scenario_id text NOT NULL, event_type text,
  suggestion_id text NOT NULL, analysis_id text NOT NULL,
  actor_id text NOT NULL, role_id text NOT NULL,
  helpful boolean NOT NULL, title text NOT NULL, description text NOT NULL,
  corrected_title text, corrected_description text, notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  removed_at timestamptz, removed_by text,
  PRIMARY KEY (scenario_id,suggestion_id,actor_id)
);
CREATE INDEX ai_feedback_scenario_idx ON ai_memory.feedback(scenario_id,changed_at DESC) WHERE removed_at IS NULL;
CREATE INDEX ai_feedback_learning_idx ON ai_memory.feedback(event_type,role_id,changed_at DESC) WHERE removed_at IS NULL;
