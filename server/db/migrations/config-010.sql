-- Only internal backups enabled by default. No previous schedule/state files imported.
INSERT INTO public.module_defaults(module,settings)
SELECT 'databaseBackupSchedule',jsonb_object_agg(target||':'||dest,jsonb_build_object(
  'enabled',dest='internal',
  'normalMinutes',CASE WHEN target='system' THEN 10080 ELSE 1440 END,
  'activeMinutes',CASE WHEN target='system' THEN 10080 WHEN target='core' AND dest='internal' THEN 15 ELSE 60 END,
  'keep',30,'at','02:00','onStart',false,'onEnd',target='system'))
FROM (VALUES ('core'),('config'),('system')) t(target)
CROSS JOIN (VALUES ('internal'),('external')) d(dest);
