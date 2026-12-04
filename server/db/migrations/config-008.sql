-- Neutral SMTP settings; no previous .env or JSON contents.
INSERT INTO public.module_defaults(module,settings) VALUES ('smtp',
  '{"host":"","port":587,"secure":false,"starttls":true,"user":"","from":"","replyTo":"","clientId":"","timeoutMs":15000,"rejectUnauthorized":true}'::jsonb);
