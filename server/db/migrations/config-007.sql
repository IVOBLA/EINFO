-- Complete installer-owned AI defaults, no legacy values imported.
UPDATE public.module_defaults SET settings=settings||'{"contextMode":"rules","llmSummarization":{"enabled":false,"model":"llama3.1:8b","maxTokens":1500,"temperature":0.3,"timeout":60000}}'::jsonb
WHERE module='aiAnalysis';
CREATE VIEW public.chatbot_analysis_config AS
SELECT d.module,COALESCE(s.settings,d.settings) AS settings
FROM public.module_defaults d LEFT JOIN public.module_settings s ON s.module=d.module
WHERE d.module IN ('aiAnalysis','filteringRules');
