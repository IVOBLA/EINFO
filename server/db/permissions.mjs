import { assertDatabaseRole, databaseName } from "./registry.mjs";

// SQL identifiers cannot be parameters. Only accept installer-provided,
// PostgreSQL-safe fixed role names, never HTTP input.
function identifier(value) {
  if (typeof value !== "string" || !/^[a-z_][a-z0-9_]{0,62}$/.test(value)) {
    throw new Error("Ungültiger PostgreSQL-Rollenname");
  }
  return `"${value}"`;
}

const grants = {
  core: [
    ["SELECT, INSERT, DELETE", "public.exclusive_maintenance"],
    ["SELECT, INSERT, UPDATE", "ai_memory.knowledge, ai_memory.feedback"],
    ["SELECT, INSERT", "ai_memory.history, ai_memory.conversations"],
    ["SELECT, INSERT, UPDATE, DELETE", "public.weather_warning_receipts"],
    ["SELECT, INSERT", "public.mailbox_deletion_audit"],
    ["SELECT, INSERT, UPDATE, DELETE", "public.mailbox_state, public.mailbox_messages, public.mailbox_receipts, public.mailbox_attachments, public.mail_inbox_messages, public.mail_inbox_payloads, public.mail_filed_payloads"],
    ["SELECT, INSERT, UPDATE", "public.einfo_etb, public.einfo_etb_candidates"],
    // Scope pointer, counters and operative current state. History remains
    // append-only; removal is logical except replaceable linkage/lease rows.
    ["SELECT, UPDATE", "public.scenario_state"],
    ["SELECT, INSERT, UPDATE", "public.scenarios, public.scenario_sequences, public.incidents, public.tasks, public.unit_status, public.unit_assignments, public.group_status, public.protocol_entries"],
    ["SELECT, INSERT, UPDATE, DELETE", "public.protocol_actions, public.protocol_edit_locks"],
    ["SELECT, INSERT, DELETE", "public.protocol_recipients, public.task_protocol_links"],
    ["SELECT, INSERT", "public.incident_history, public.task_history, public.protocol_history, public.protocol_print_history, public.operational_audit, public.manual_archive_history, public.vehicle_positions, public.attachment_references, public.attachment_backup_pins, public.attachment_backup_sets"],
    ["UPDATE(state)", "public.attachment_references"],
    ["SELECT", "public.board_columns, public.initialsetup_history, public.archived_scope_ids, public.incident_assignments, public.incident_sections, public.staff_assignments"],
  ],
  config: [
    ["SELECT, INSERT, UPDATE, DELETE", "public.contacts, public.contact_channels, public.contact_field_options"],
    ["SELECT, INSERT, UPDATE", "public.einfo_chatbot_config, public.einfo_etb_rules"],
    ["SELECT, INSERT", "public.system_audit, public.user_master"],
    ["SELECT, INSERT, UPDATE", "public.users"],
    ["SELECT, INSERT, DELETE", "public.user_roles"],
    ["SELECT, INSERT, UPDATE, DELETE", "public.user_sessions, public.file_metadata"],
    ["SELECT, INSERT, UPDATE", "public.mailboxes"],
    ["SELECT, UPDATE", "public.mailbox_policy, public.session_policy"],
    ["SELECT", "public.module_defaults"],
    ["SELECT, INSERT, UPDATE", "public.module_settings, public.encrypted_module_secrets"],
    ["SELECT, INSERT, UPDATE, DELETE", "public.unit_templates, public.incident_types, public.disaster_categories, public.checklist_items, public.roles, public.role_app_permissions, public.group_locations, public.scenario_templates"],
  ],
  geo: [
    ["SELECT, INSERT, UPDATE", "einfo_local.web_places"],
  ],
};

/** Grant only explicitly cut-over runtime privileges. Must be called by the schema owner
 * after installation and on future upgrades. No ownership, role membership,
 * CREATE, TRUNCATE, schema DDL or marker write permission is granted.
 * Geo reference-table grants/import role are handled by their import pipeline.
 */
export async function grantRuntimePrivileges(client, { role, user, chatbot = false }) {
  assertDatabaseRole(role);
  if (chatbot && role === "core") throw new Error("Chatbot darf Core nicht direkt öffnen");
  const target = identifier(user);
  const db = identifier(databaseName(role));
  const pgRole = (await client.query(`SELECT current_database() AS database, r.rolcanlogin, r.rolsuper,
    r.rolcreatedb, r.rolcreaterole, r.rolreplication, r.rolbypassrls,
    EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid) AS has_membership,
    EXISTS(SELECT 1 FROM pg_database WHERE datdba=r.oid) AS owns_database
    FROM pg_roles r WHERE r.rolname=$1`, [user])).rows[0];
  if (pgRole?.database !== databaseName(role)) throw new Error("Falsches Schema-Installationsziel");
  if (!pgRole?.rolcanlogin || ["rolsuper", "rolcreatedb", "rolcreaterole", "rolreplication", "rolbypassrls", "has_membership", "owns_database"].some(k => pgRole[k] !== false)) {
    throw new Error("Runtime-Rolle besitzt unzulässige PostgreSQL-Privilegien");
  }
  await client.query(`REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    REVOKE CONNECT, TEMPORARY ON DATABASE ${db} FROM PUBLIC;
    GRANT CONNECT ON DATABASE ${db} TO ${target};
    GRANT USAGE ON SCHEMA public, einfo_meta TO ${target};
    GRANT SELECT ON einfo_meta.database_identity TO ${target}`);
  if (role === "geo") {
    await client.query(`GRANT USAGE ON SCHEMA einfo, einfo_local TO ${target};
      GRANT SELECT ON ALL TABLES IN SCHEMA einfo TO ${target};
      GRANT USAGE, SELECT ON SEQUENCE einfo_local.web_places_id_seq TO ${target}`);
  } else if (role === "config" && !chatbot) {
    await client.query(`GRANT USAGE, SELECT ON SEQUENCE public.contacts_id_seq,
      public.contact_channels_id_seq, public.contact_field_options_id_seq, public.users_id_seq, public.checklist_items_id_seq TO ${target}`);
  }
  if (chatbot && role === "config") {
    await client.query(`REVOKE ALL ON TABLE public.einfo_chatbot_config FROM ${target};
      GRANT SELECT ON TABLE public.chatbot_geo_keywords, public.chatbot_postgis_options, public.chatbot_analysis_config, public.chatbot_web_config, public.chatbot_experimental_scenarios, public.chatbot_prompt_templates,public.chatbot_llm_tasks, public.chatbot_scenario_templates, public.chatbot_weather_policy, public.chatbot_pegel_policy, public.chatbot_unit_templates,public.chatbot_behavior_config TO ${target}`);
    return;
  }
  if (role==="geo" && chatbot) {
    await client.query(`REVOKE INSERT, UPDATE, DELETE ON TABLE einfo_local.web_places FROM ${target};
      REVOKE USAGE ON SEQUENCE einfo_local.web_places_id_seq FROM ${target};
      GRANT SELECT ON TABLE einfo_local.web_places, einfo_local.ai_knowledge TO ${target};
      GRANT EXECUTE ON FUNCTION einfo_local.confirm_web_place(text,text,text,text,text,text,text,double precision,double precision,text,text,text,text) TO ${target}`);
    return;
  }
  if(role==="geo")await client.query(`GRANT SELECT ON einfo_local.ai_knowledge, einfo_local.ai_knowledge_receipts TO ${target}; GRANT EXECUTE ON FUNCTION einfo_local.write_ai_knowledge(uuid,text,uuid,text,text,jsonb,integer) TO ${target}`);
  if(role==="config"||role==="geo")await client.query(`GRANT SELECT ON einfo_meta.maintenance_gate TO ${target};
    GRANT EXECUTE ON FUNCTION einfo_meta.switch_maintenance_lease(uuid,boolean) TO ${target}`);
  if(role==="core")await client.query(`GRANT USAGE ON SCHEMA ai_memory TO ${target};
    GRANT EXECUTE ON FUNCTION public.lock_operational_archive(text,uuid),
    public.reset_archived_operational_workspace(text,uuid,text,text,text,uuid,text,text,text,text,bigint,jsonb,text,uuid),
    public.purge_operational_board(text,uuid),
    public.begin_maintenance_probe(uuid,uuid),
    public.lock_exclusive_maintenance(uuid,uuid) TO ${target}`);
  for (const [privileges, tables] of grants[role]) {
    await client.query(`GRANT ${privileges} ON TABLE ${tables} TO ${target}`);
  }
}

// A backup session may read every current object in its own DB, but cannot
// mutate data, create objects, impersonate the owner or connect to other DBs.
export async function grantBackupPrivileges(client,{role,user}){
  assertDatabaseRole(role);
  const target=identifier(user);
  if(user!==`einfo_${role}_backup`)throw new Error("Unzulässige Backup-Rolle");
  const check=(await client.query(`SELECT current_database() AS database,
    rolcanlogin AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
      AND NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=pg_roles.oid)
      AND NOT EXISTS(SELECT 1 FROM pg_database WHERE datdba=pg_roles.oid) AS safe
    FROM pg_roles WHERE rolname=$1`,[user])).rows[0];
  if(check?.database!==databaseName(role)||check.safe!==true)throw new Error("Backup-Rolle unzulässig");
  await client.query(`GRANT CONNECT ON DATABASE ${identifier(databaseName(role))} TO ${target};
    ALTER ROLE ${target} IN DATABASE ${identifier(databaseName(role))} SET default_transaction_read_only=on`);
  const schemas=role==="geo"?["public","einfo","einfo_local","einfo_meta"]:role==="core"?["public","einfo_meta","ai_memory"]:["public","einfo_meta"];
  for(const schema of schemas){
    const name=identifier(schema);
    await client.query(`GRANT USAGE ON SCHEMA ${name} TO ${target};
      GRANT SELECT ON ALL TABLES IN SCHEMA ${name} TO ${target};
      GRANT SELECT ON ALL SEQUENCES IN SCHEMA ${name} TO ${target};
      ALTER DEFAULT PRIVILEGES IN SCHEMA ${name} GRANT SELECT ON TABLES TO ${target};
      ALTER DEFAULT PRIVILEGES IN SCHEMA ${name} GRANT SELECT ON SEQUENCES TO ${target}`);
  }
}
