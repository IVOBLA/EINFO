// Called under the board lock after the release has been written. The row
// and its historical foreign keys remain intact until workspace archival.
import {appendOperationalAudit} from "./operationalRepository.mjs";
export async function retireReleasedClones(client,scope,unitIds,actor){
  const ids=[...new Set(unitIds)];
  if(!ids.length)return [];
  const retired=(await client.query(`UPDATE public.unit_status u SET retired_at=clock_timestamp(),changed_at=clock_timestamp()
    WHERE scenario_id=$1 AND unit_id=ANY($2::text[]) AND origin='clone' AND retired_at IS NULL
    AND NOT EXISTS(SELECT 1 FROM public.unit_assignments a WHERE a.scenario_id=u.scenario_id AND a.unit_id=u.unit_id AND a.released_at IS NULL)
    RETURNING unit_id,clone_of,retired_at`,[scope,ids])).rows;
  await appendOperationalAudit(client,scope,"unit",actor,retired.map(row=>({entity_id:row.unit_id,action:"retire-clone",snapshot:row})));
  return retired;
}
