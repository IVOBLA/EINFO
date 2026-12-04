CREATE VIEW public.chatbot_experimental_scenarios AS
SELECT d.module,COALESCE(s.settings,d.settings) AS settings
FROM public.module_defaults d LEFT JOIN public.module_settings s USING(module)
WHERE d.module IN ('experimentalScenarioConfig','scenarioPacks');
