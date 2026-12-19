import {ARCHITECTURE_VERSION,assertDatabaseRole} from "./registry.mjs";
import {migrationsForRole} from "./migrations.mjs";
const literal=v=>"'"+String(v).replaceAll("'","''")+"'";
const ident=v=>'"'+String(v).replaceAll('"','""')+'"';
export function databaseLoginNames(role){
  assertDatabaseRole(role);
  return ["einfo_"+role+"_runtime","einfo_"+role+"_backup",...(role==="geo"?["einfo_geo_chatbot","einfo_geo_importer"]:role==="config"?["einfo_config_chatbot"]:[])];
}
const tables={
  core:["ai_memory.conversations","ai_memory.feedback","ai_memory.knowledge","ai_memory.history","public.weather_warning_receipts","public.mailbox_deletion_audit","public.mailbox_state","public.mailbox_messages","public.mailbox_receipts","public.mailbox_attachments","public.mail_inbox_messages","public.mail_inbox_payloads","public.mail_filed_payloads","public.einfo_etb","public.einfo_etb_candidates","public.scenarios","public.scenario_state","public.scenario_sequences","public.staff_assignments","public.board_columns","public.incidents","public.incident_sections","public.incident_assignments","public.protocol_entries","public.protocol_edit_locks","public.protocol_actions","public.protocol_recipients","public.protocol_history","public.protocol_print_history","public.business_journal","public.tasks","public.task_history","public.task_protocol_links","public.unit_status","public.unit_assignments","public.vehicle_positions","public.group_status","public.operational_audit","public.incident_history","public.attachment_references","public.attachment_backup_pins","public.attachment_backup_sets","public.initialsetup_history","public.manual_archive_history","public.archived_scope_ids"],
  config:["public.chatbot_geo_keywords","public.chatbot_behavior_config","public.chatbot_unit_templates","public.chatbot_experimental_scenarios","public.chatbot_prompt_templates","public.chatbot_llm_tasks","public.chatbot_scenario_templates","public.chatbot_weather_policy","public.chatbot_pegel_policy","public.chatbot_web_config","public.chatbot_analysis_config","public.chatbot_postgis_options","public.contacts","public.contact_channels","public.contact_field_options","public.einfo_chatbot_config","public.einfo_etb_rules","public.unit_templates","public.incident_types","public.disaster_categories","public.checklist_items","public.roles","public.role_app_permissions","public.group_locations","public.module_defaults","einfo_meta.seed_manifest","public.user_master","public.users","public.user_roles","public.user_sessions","public.module_settings","public.encrypted_module_secrets","public.scenario_templates","public.system_audit","public.file_metadata","public.mailboxes","public.mailbox_policy","public.session_policy"],
  geo:["einfo_local.ai_knowledge","einfo_local.ai_knowledge_receipts","einfo_local.web_places","public.spatial_ref_sys"],
};
// SQL appended within the existing isolated psql session after the dump's
// transaction commits, still before any database rename. ON_ERROR_STOP makes
// absent/incompatible markers or incomplete schema a failed restore.
export function restoredSchemaValidation(target){
  const role=assertDatabaseRole(target.role),versions=migrationsForRole(role);
  const expected=versions.map(v=>"("+v.version+","+literal(v.description)+")").join(",");
  const requiredObjects=role==="core"?[...tables[role],"public.protocol_request_unique","public.protocol_action_position","public.protocol_recipient_position","public.task_protocol_reverse_idx","public.incidents_area_idx","public.incidents_visible_board_idx","public.tasks_board_order_idx","public.unit_assignment_incident_active_idx","public.unit_assignment_incident_history_idx"]:tables[role];
  const missing=requiredObjects.map(t=>"pg_catalog.to_regclass("+literal(t)+") IS NULL");
  // Views are guarded through their base tables. Imported reference layers
  // are separate from the local Geo records maintained by ESAS.
  const guarded=tables[role].filter(t=>t!=="public.business_journal"&&!t.startsWith("public.chatbot_")&&t!=="public.spatial_ref_sys");
  missing.push(`EXISTS (SELECT 1 FROM unnest(ARRAY[${guarded.map(literal).join(",")}]) AS expected(rel)
        WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid=to_regclass(expected.rel)
          AND tgname='guard_operational_write' AND tgenabled IN ('O','A') AND tgtype=62
          AND tgfoid=to_regprocedure('einfo_meta.guard_operational_write()')))`);
  if(role!=="core"){
    missing.push("pg_catalog.to_regprocedure('einfo_meta.switch_maintenance_lease(uuid,boolean)') IS NULL",
      "pg_catalog.to_regprocedure('einfo_meta.maintenance_idle()') IS NULL",
      "NOT EXISTS (SELECT 1 FROM einfo_meta.maintenance_gate WHERE singleton AND lease_id IS NULL)");
  }
  if(role==="core"){
    missing.push(
      "pg_catalog.to_regprocedure('public.lock_exclusive_maintenance(uuid,uuid)') IS NULL",
      "pg_catalog.to_regprocedure('public.begin_maintenance_probe(uuid,uuid)') IS NULL",
      "EXISTS (SELECT 1 FROM public.exclusive_maintenance)",
      "NOT EXISTS (SELECT 1 FROM einfo_meta.maintenance_gate WHERE singleton AND lease_id IS NULL AND probe_xid IS NULL)",
      "NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.exclusive_maintenance'::regclass AND tgname='switch_maintenance_gate' AND tgenabled IN ('O','A') AND tgtype=13 AND tgfoid=to_regprocedure('einfo_meta.switch_maintenance_gate()'))",
      "NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='einfo_meta.maintenance_gate'::regclass AND tgname='reject_probe_commit' AND tgenabled IN ('O','A') AND tgtype=17 AND tgdeferrable AND tginitdeferred AND tgfoid=to_regprocedure('einfo_meta.reject_probe_commit()'))"
    );
    for(const [table,column] of [["public.scenario_state","demo_started_at"],["public.unit_status","crew_standard"],["public.unit_status","origin"],["public.unit_status","clone_of"],["public.unit_status","retired_at"],["public.protocol_edit_locks","expires_at"],["public.unit_status","available"],["public.unit_status","unavailable_until"],["public.vehicle_positions","channel"],["public.vehicle_positions","incident_id"],["public.incidents","archived_at"],["public.incidents","section_color"],["public.incidents","closed_personnel"],["public.incidents","card_kind"],["public.incidents","area_card_id"],["public.incidents","manual_personnel"],["public.incidents","area_parent_kind"],["public.scenarios","details"],["public.tasks","sort_order"],["public.tasks","details"],["public.tasks","deleted_at"],["public.protocol_print_history","printed_revision"],["public.protocol_print_history","file_name"],["public.protocol_entries","request_key"],["public.protocol_entries","request_digest"],["public.protocol_actions","position"],["public.protocol_recipients","position"]])
      missing.push("NOT EXISTS(SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid=pg_catalog.to_regclass("+literal(table)+") AND attname="+literal(column)+" AND attnum>0 AND NOT attisdropped)");
  }
  if(role==="geo")missing.push("pg_catalog.to_regprocedure('einfo_local.write_ai_knowledge(uuid,text,uuid,text,text,jsonb,integer)') IS NULL");
  if(role==="geo")missing.push("pg_catalog.to_regprocedure('einfo_local.confirm_web_place(text,text,text,text,text,text,text,double precision,double precision,text,text,text,text)') IS NULL");
  const checks=missing.join(" OR ");
  const marker=`(SELECT count(*) FROM einfo_meta.database_identity)=1 AND EXISTS(
    SELECT 1 FROM einfo_meta.database_identity WHERE singleton=true AND logical_role=${literal(role)}
    AND installation_id=${literal(target.installationId)}::uuid AND architecture_version=${ARCHITECTURE_VERSION}
    AND schema_version=${versions.length})`;
  return `\nSET search_path=pg_catalog;
DO $einfo_validation$ BEGIN
  IF NOT (${marker}) OR (${checks}) OR
    EXISTS((SELECT version,description FROM einfo_meta.schema_versions EXCEPT VALUES ${expected})
      UNION ALL (VALUES ${expected} EXCEPT SELECT version,description FROM einfo_meta.schema_versions))
  THEN RAISE EXCEPTION 'Inkompatibler EINFO-Dump'; END IF;
END $einfo_validation$;
${databaseLoginNames(role).map(user=>`SET ROLE ${ident(user)}; SELECT logical_role FROM einfo_meta.database_identity WHERE singleton; RESET ROLE;`).join("\n")}
`;
}
