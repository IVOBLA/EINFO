-- New installation policy. No previous backup.json or transfer settings imported.
INSERT INTO public.module_defaults(module,settings) VALUES('fileBackup',
'{"enabled":true,"intervalMinutes":1440,"activeStabIntervalMinutes":15,"keep":5,"startAt":"","onStart":true,"onEnd":false,"external":{"enabled":false,"intervalMinutes":1440,"activeStabIntervalMinutes":60,"host":"","port":22,"user":"","keyFile":"","remoteDir":"","keepRemote":10,"keepLocal":10,"startAt":"","onStart":false,"onEnd":false}}'::jsonb);
