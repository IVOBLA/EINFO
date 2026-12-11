-- Default closed; only an administrator may grant specific actions to a role.
INSERT INTO public.module_defaults(module,settings) VALUES ('aiActions','{"enabled":false,"roles":{}}'::jsonb);
