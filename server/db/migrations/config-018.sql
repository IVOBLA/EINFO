CREATE VIEW public.chatbot_llm_tasks AS
SELECT COALESCE(s.settings,d.settings) AS settings
FROM public.module_defaults d LEFT JOIN public.module_settings s USING(module)
WHERE d.module='llmTasks';
