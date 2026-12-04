// Assignment effects belong to the same board transaction as the transfer.
// Preserve GPS and immutable override history; a clear is a new event.
import {appendOperationalAudit} from "./operationalRepository.mjs";
export async function clearAssignmentOverrides(client,scope,unitIds,actor){
  if(!unitIds.length)return [];
  const rows=(await client.query(`WITH latest AS (
    SELECT DISTINCT ON(unit_id) unit_id,recorded_at,latitude FROM public.vehicle_positions
      WHERE scenario_id=$1 AND unit_id=ANY($2::text[]) AND channel='override'
      ORDER BY unit_id,recorded_at DESC)
    INSERT INTO public.vehicle_positions(scenario_id,unit_id,recorded_at,latitude,longitude,source,channel,incident_id)
    SELECT $1,unit_id,GREATEST(clock_timestamp(),recorded_at+interval '1 microsecond'),NULL,NULL,'assignment-clear','override',NULL
    FROM latest WHERE latitude IS NOT NULL
    RETURNING unit_id,recorded_at,source,channel,incident_id`,[scope,[...new Set(unitIds)]])).rows;
  await appendOperationalAudit(client,scope,"unit",actor,rows.map(row=>({entity_id:row.unit_id,action:"position-clear",snapshot:row})));
  return rows;
}
export async function resolveAssignmentGroups(client,scope,organizations,actor){
  const names=[...new Set(organizations.filter(name=>typeof name==="string"&&name.trim()))];
  if(!names.length)return [];
  const rows=(await client.query(`UPDATE public.group_status SET alerted=false,changed_at=clock_timestamp()
    WHERE scenario_id=$1 AND organization_label=ANY($2::text[]) AND alerted=true
    RETURNING organization_label,available,unavailable_until,alerted`,[scope,names])).rows;
  await appendOperationalAudit(client,scope,"group",actor,rows.map(row=>({entity_id:row.organization_label,action:"status",snapshot:row})));
  return rows;
}
