-- Stable human-readable template identifier, distinct from operative scenario IDs.
ALTER TABLE public.scenario_templates ADD COLUMN template_key text
  GENERATED ALWAYS AS (template->>'id') STORED;
ALTER TABLE public.scenario_templates ALTER COLUMN template_key SET NOT NULL;
ALTER TABLE public.scenario_templates ADD CHECK (template_key ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$');
ALTER TABLE public.scenario_templates ADD UNIQUE(template_key);
-- Chatbot receives only templates, not configuration or identities.
CREATE VIEW public.chatbot_scenario_templates AS
SELECT template_key, title, template FROM public.scenario_templates WHERE exercise;
