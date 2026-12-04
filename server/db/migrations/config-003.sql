-- Installed neutral print defaults, not an import of an existing configuration.
INSERT INTO public.module_defaults(module,settings) VALUES
('printCopies','{"mode":"auto","fixedCopies":3}'::jsonb);

-- Never enable automatic import on a freshly installed system. Runtime startup
-- still explicitly disables an existing module override, as before.
UPDATE public.module_defaults SET settings=jsonb_set(settings,'{enabled}','false'::jsonb)
WHERE module='autoImport';
