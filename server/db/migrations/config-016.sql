-- Weather overrides are sparse. The AI role receives only effective flags.
CREATE VIEW public.chatbot_weather_policy AS
SELECT COALESCE(s.settings->'enabled',d.settings->'enabled') = 'true'::jsonb
   AND COALESCE(s.settings->'ai'->'enabled',d.settings->'ai'->'enabled') = 'true'::jsonb AS enabled,
       COALESCE(s.settings->'ai'->'includeInSituation',d.settings->'ai'->'includeInSituation') = 'true'::jsonb AS situation,
       COALESCE(s.settings->'ai'->'includeInSimulation',d.settings->'ai'->'includeInSimulation') = 'true'::jsonb AS simulation
FROM public.module_defaults d LEFT JOIN public.module_settings s USING(module)
WHERE d.module='weather';
