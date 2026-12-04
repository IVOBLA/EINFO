-- Only the three AI permission flags, never source URLs or other settings.
CREATE VIEW public.chatbot_pegel_policy AS
SELECT (cfg->'enabled' = 'true'::jsonb AND cfg->'ai'->'enabled' = 'true'::jsonb) AS enabled,
       (cfg->'ai'->'includeInSituation' = 'true'::jsonb) AS situation,
       (cfg->'ai'->'includeInSimulation' = 'true'::jsonb) AS simulation
FROM (SELECT COALESCE(s.settings,d.settings) AS cfg
      FROM public.module_defaults d LEFT JOIN public.module_settings s ON s.module=d.module
      WHERE d.module='pegel') x;
