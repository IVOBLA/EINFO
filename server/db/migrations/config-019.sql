CREATE VIEW public.chatbot_prompt_templates AS
SELECT COALESCE(s.settings,d.settings) AS settings
FROM public.module_defaults d LEFT JOIN public.module_settings s USING(module)
WHERE d.module='promptTemplates';
