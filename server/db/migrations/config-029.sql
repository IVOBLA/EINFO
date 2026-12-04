INSERT INTO public.module_defaults(module,settings) VALUES('chatbotBehavior',
  '{"ragTopK":5,"ragMaxContextChars":2500,"ragScoreThreshold":0.35,"memoryLongScenarioMinItems":100,"memoryMaxAgeMinutes":720,"memoryRecencyHalfLifeMinutes":120,"memoryLongScenarioTopK":12,"promptMaxBoardItems":25,"promptMaxTasks":50,"promptMaxProtocol":30,"defaultSeed":42}'::jsonb);
CREATE VIEW public.chatbot_behavior_config AS
  SELECT COALESCE(s.settings,d.settings) AS settings
  FROM public.module_defaults d LEFT JOIN public.module_settings s ON s.module=d.module
  WHERE d.module='chatbotBehavior';

CREATE TRIGGER cache_mailbox_policy AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.mailbox_policy
FOR EACH STATEMENT EXECUTE FUNCTION public.notify_config_request_cache();
CREATE TRIGGER cache_mailbox_config AFTER INSERT OR UPDATE OF label,settings,enabled,configured OR DELETE OR TRUNCATE ON public.mailboxes
FOR EACH STATEMENT EXECUTE FUNCTION public.notify_config_request_cache();
