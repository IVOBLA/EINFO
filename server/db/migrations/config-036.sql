-- Meldezettel-Scan (eSCL/AirScan, Passmarken-Druck, KI-Handschrift): Standard = alles aus.
INSERT INTO public.module_defaults(module,settings) VALUES('scanner','{"version":1,"enabled":false,"escl":{"url":"","insecureTls":false,"source":"Feeder","resolution":300,"colorMode":"Grayscale8","timeoutSeconds":120},"print":{"blank":false,"entries":false},"ai":{"enabled":false}}'::jsonb);
