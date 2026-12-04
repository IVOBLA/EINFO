-- Request-scoped caches subscribe through the verified Config pool.
-- PostgreSQL delivers this non-sensitive invalidation only after COMMIT.
CREATE FUNCTION public.notify_config_request_cache()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  PERFORM pg_notify('einfo_config_cache', TG_TABLE_NAME);
  RETURN NULL;
END;
$$;
CREATE TRIGGER cache_roles AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.roles
FOR EACH STATEMENT EXECUTE FUNCTION public.notify_config_request_cache();
CREATE TRIGGER cache_role_permissions AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.role_app_permissions
FOR EACH STATEMENT EXECUTE FUNCTION public.notify_config_request_cache();
CREATE TRIGGER cache_module_settings AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.module_settings
FOR EACH STATEMENT EXECUTE FUNCTION public.notify_config_request_cache();
CREATE TRIGGER cache_module_defaults AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.module_defaults
FOR EACH STATEMENT EXECUTE FUNCTION public.notify_config_request_cache();
CREATE TRIGGER cache_unit_templates AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.unit_templates
FOR EACH STATEMENT EXECUTE FUNCTION public.notify_config_request_cache();
CREATE TRIGGER cache_incident_types AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.incident_types
FOR EACH STATEMENT EXECUTE FUNCTION public.notify_config_request_cache();
CREATE TRIGGER cache_group_locations AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.group_locations
FOR EACH STATEMENT EXECUTE FUNCTION public.notify_config_request_cache();

-- The administrator's learned-weight reset/status no longer uses a JSON file.
INSERT INTO public.module_defaults(module,settings) VALUES('learnedFilters',
  '{"version":"1.0.0","learned_weights":{},"context_effectiveness":{"contexts_analyzed":0,"feedback_received":0}}'::jsonb);

-- Ordered access paths for session/identity, mailbox index and batched contacts.
CREATE INDEX user_roles_order_idx ON public.user_roles(user_id,sort_order,role_id);
CREATE INDEX role_id_folded_idx ON public.roles(lower(id));
CREATE INDEX user_sessions_user_active_idx ON public.user_sessions(user_id,expires_at) WHERE revoked_at IS NULL;
CREATE INDEX mailbox_messages_order_idx ON public.mailbox_messages(mailbox_id,id);
DROP INDEX public.idx_contact_channels_contact_id;
CREATE INDEX contact_channels_order_idx ON public.contact_channels(contact_id,is_primary DESC,priority,id);
