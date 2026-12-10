-- Learning from past feedback is an explicit opt-in, independent of current ratings.
INSERT INTO public.module_defaults(module,settings) VALUES ('aiMemoryLearning','{"enabled":false}'::jsonb);
