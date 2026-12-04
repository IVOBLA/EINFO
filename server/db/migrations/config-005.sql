ALTER TABLE public.role_app_permissions DROP CONSTRAINT role_app_permissions_permission_check;
ALTER TABLE public.role_app_permissions ADD CONSTRAINT role_app_permissions_permission_check
  CHECK(permission IN ('none','view','edit'));
