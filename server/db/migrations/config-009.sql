-- Read-only projection: the chatbot cannot see other module settings or secrets.
CREATE VIEW public.chatbot_web_config AS
SELECT COALESCE(s.settings,d.settings) AS settings
FROM public.module_defaults d LEFT JOIN public.module_settings s ON s.module=d.module
WHERE d.module='webSearch';
