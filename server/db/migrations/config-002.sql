-- Neutral default, no old configuration files are imported.
INSERT INTO public.module_defaults(module,settings) VALUES
('lagekarteStart','{"mode":"area","bbox":null,"maxZoom":14,"incidentColumns":["neu","in-bearbeitung"]}'::jsonb);
