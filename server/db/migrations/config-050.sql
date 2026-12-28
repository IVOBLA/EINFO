-- Vorgabe 28.12.2026: Die experimentelle Simulation (ScenarioPack) ist entfernt. Bestehende Anlagen verlieren Sicht, Einstellungen,
-- Pakete, die Vorlage „winter_experimental“ und die eigenen Prompt-Vorlagen. Alle übrigen Einstellungen bleiben unverändert.
DROP VIEW IF EXISTS public.chatbot_experimental_scenarios;
DELETE FROM public.module_settings WHERE module IN ('experimentalScenarioConfig','scenarioPacks');
DELETE FROM public.module_defaults WHERE module IN ('experimentalScenarioConfig','scenarioPacks');
DELETE FROM public.scenario_templates WHERE exercise AND template_key='winter_experimental';
UPDATE public.scenario_templates SET template=template-'experimental_szenariopack',revision=revision+1 WHERE template ? 'experimental_szenariopack';
UPDATE public.module_defaults SET settings=settings-ARRAY['operations_system_prompt_experimental.txt','operations_user_prompt_experimental.txt']
  WHERE module='promptTemplates';
UPDATE public.module_settings SET settings=settings-ARRAY['operations_system_prompt_experimental.txt','operations_user_prompt_experimental.txt'],
    revision=revision+1,changed_by='system:migration-050',changed_at=clock_timestamp()
  WHERE module='promptTemplates' AND settings ?| ARRAY['operations_system_prompt_experimental.txt','operations_user_prompt_experimental.txt'];
