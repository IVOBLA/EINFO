INSERT INTO public.module_defaults(module,settings) VALUES
('postgisOptions','{"schema":"public","statementTimeoutMs":5000,"maxRows":200,"logSql":false,"logResponse":false,"logErrors":true,"persistLogs":true,"maskSensitive":true,"availability":{"okTtlMs":300000,"failTtlMs":15000,"queryTimeoutMs":2000}}'::jsonb);

CREATE VIEW public.chatbot_postgis_options AS
SELECT jsonb_build_object(
  'logSql',settings->'logSql','logResponse',settings->'logResponse',
  'logErrors',settings->'logErrors','persistLogs',settings->'persistLogs',
  'maskSensitive',settings->'maskSensitive',
  'availability',jsonb_build_object(
    'okTtlMs',settings->'availability'->'okTtlMs',
    'failTtlMs',settings->'availability'->'failTtlMs',
    'queryTimeoutMs',settings->'availability'->'queryTimeoutMs')) AS settings
FROM (SELECT COALESCE(s.settings,d.settings) AS settings
  FROM public.module_defaults d LEFT JOIN public.module_settings s ON s.module=d.module
  WHERE d.module='postgisOptions') options;
