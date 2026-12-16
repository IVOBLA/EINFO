// Shared explicit SQL projections for Core repositories. Keep column names
// independent from caller input and reusable in reads and RETURNING clauses.
export const incidentColumns=["id","scenario_id","human_id","title","column_id","sort_order","incident_type","address","latitude","longitude","description","notes","created_at","changed_at","closed_at","revision","details","card_kind","area_card_id","manual_personnel","area_parent_kind","closed_personnel","section_color","archived_at","origin","status_since","independent_area_color"];
export const unitColumns=["scenario_id","unit_id","unit_label","organization_label","crew","crew_standard","status","alerted_at","changed_at","available","unavailable_until","unavailable_reason","origin","clone_of","retired_at"];
export const columns=(fields,alias="")=>fields.map(field=>alias?alias+"."+field:field).join(",");
export const prepared=(client,name,text,values)=>client.query({name,text,values});
export const incidentFields=columns(incidentColumns);
export const unitFields=columns(unitColumns);
export async function appendOperationalAudit(client,scope,entity,actor,entries){
  if(!entries.length)return;
  await client.query(`INSERT INTO public.operational_audit(scenario_id,entity_type,entity_id,action,actor_id,actor_label,snapshot)
    SELECT $1,$2,e.entity_id,e.action,$3,$4,e.snapshot
    FROM jsonb_to_recordset($5::jsonb) AS e(entity_id text,action text,snapshot jsonb)`,
    [scope,entity,...actor,JSON.stringify(entries)]);
}

export const taskColumns=["id","scenario_id","role_id","role_label","title","description","status","responsible_id","responsible_label","priority","due_at","protocol_id","incident_id","created_at","changed_at","revision","details","deleted_at","sort_order"];
export const taskHistoryColumns=["task_id","revision","action","recorded_at","actor_id","actor_label","snapshot"];
export const protocolPrintColumns=["id","entry_id","printed_at","actor_id","printer","success","printed_revision","page_count","print_mode","recipients","actor_label","file_name"];

// Attachment and archive receipts retain their existing API shape without
// accidentally exposing future schema fields through wildcard projections.
export const attachmentColumns=["id","scenario_id","storage_key","version","sha256","byte_count","original_name","state","protocol_id","incident_id","task_id","mailbox_message_id","created_at"];
export const initialSetupHistoryColumns=["request_id","previous_scenario_id","previous_generation","new_scenario_id","actor_id","actor_label","archive_name","archive_sha256","archive_bytes","row_counts","request_digest","completed_at","new_generation"];
