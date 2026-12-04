-- Default permits cache-only use, with no external network fetch.
INSERT INTO public.module_defaults(module,settings) VALUES
('assetProxy','{"mode":"offline-only","urlOverrides":{},"lagekartUrl":"/api/assetproxy/de/?target=https%3A%2F%2Fwww.lagekarte.info"}'::jsonb);
