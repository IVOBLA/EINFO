// Shared by workspace initialization and explicit Config-template synchronization.
import {operationalActorId} from "../utils/operationalActorId.mjs";
import {lockOperationalBoard} from "./operationalBoardLock.mjs";
import {unitFields,appendOperationalAudit} from "./operationalRepository.mjs";
const fail=(message,status=400)=>Object.assign(Error(message),{status});
function text(value,label,max=200){
  if(typeof value!=="string"||!value.trim()||value.length>max||value.includes("\0"))throw fail(label+" ungültig");
  return value;
}
function identity(actor){return [text(operationalActorId(actor?.id),"Benutzer-ID"),text(actor?.label,"Benutzername")];}
export function normalizeOperationalUnit(input){
  if(!input||typeof input!=="object"||input.crew!=null&&(!Number.isInteger(input.crew)||input.crew<0||input.crew>2147483647))throw fail("Mannschaftsstärke ungültig");
  const origin=input.origin??"template",cloneOf=input.cloneOf??null;
  if(!["template","extra","clone"].includes(origin)||(origin==="clone")!==(cloneOf!==null))throw fail("Einheitenherkunft ungültig");
  if(cloneOf!==null)text(cloneOf,"Ursprüngliche Einheit");
  return {unit_label:text(input.label,"Einheit",1000),organization_label:text(input.organization,"Organisation",1000),crew:input.crew??null,status:text(input.status,"Einheitenstatus"),origin,clone_of:cloneOf};
}
export async function registerOperationalTemplatesInTransaction(client,scenarioId,templates,actor,{prune=false}={}){
  if(!Array.isArray(templates)||templates.length>10000)throw fail("Einheitenstammdaten ungültig");
  const rows=templates.map(t=>({unit_id:text(t.id,"Einheiten-ID"),...normalizeOperationalUnit({label:t.label,organization:t.ort,crew:t.mannschaft,status:"available"})}));
  if(new Set(rows.map(r=>r.unit_id)).size!==rows.length)throw fail("Doppelte Einheiten-ID");
  const by=identity(actor);
  if(!rows.length&&!prune)return [];
  await lockOperationalBoard(client,scenarioId);
  const ids=rows.map(r=>r.unit_id);
  if((await client.query("SELECT 1 FROM public.unit_status WHERE scenario_id=$1 AND lower(unit_id)=ANY(ARRAY(SELECT lower(id) FROM unnest($2::text[]) id)) AND origin<>'template' LIMIT 1",[scenarioId,ids])).rowCount)
    throw fail("Stammdaten-ID bereits von operativer Einheit belegt",409);
  if(prune){
    const blocked=(await client.query(`SELECT u.unit_id FROM public.unit_status u
      WHERE u.scenario_id=$1 AND u.origin='template' AND u.retired_at IS NULL AND NOT(u.unit_id=ANY($2::text[]))
      AND (NOT u.available OR u.unavailable_until IS NOT NULL
        OR EXISTS(SELECT 1 FROM public.unit_assignments a WHERE a.scenario_id=u.scenario_id AND a.unit_id=u.unit_id)
        OR EXISTS(SELECT 1 FROM public.unit_status c WHERE c.scenario_id=u.scenario_id AND c.clone_of=u.unit_id)
        OR EXISTS(SELECT 1 FROM public.vehicle_positions p WHERE p.scenario_id=u.scenario_id AND p.unit_id=u.unit_id AND p.channel='override'
          AND p.recorded_at=(SELECT max(q.recorded_at) FROM public.vehicle_positions q WHERE q.scenario_id=p.scenario_id AND q.unit_id=p.unit_id AND q.channel=p.channel)
          AND p.latitude IS NOT NULL)
        OR lower(u.unit_id)=ANY(ARRAY(SELECT lower(id) FROM unnest($2::text[]) id)))
      LIMIT 1`,[scenarioId,ids])).rows[0];
    if(blocked)throw fail("Fahrzeug "+blocked.unit_id+" ist noch operativ verknüpft. Entfernung oder ID-Änderung nicht möglich.",409);
  }
  const changed=(await client.query(`INSERT INTO public.unit_status(scenario_id,unit_id,unit_label,organization_label,crew,status,origin)
    SELECT $1,r.unit_id,r.unit_label,r.organization_label,r.crew,r.status,'template' FROM jsonb_to_recordset($2::jsonb)
    AS r(unit_id text,unit_label text,organization_label text,crew integer,status text)
    ON CONFLICT(scenario_id,unit_id) DO UPDATE SET unit_label=EXCLUDED.unit_label,organization_label=EXCLUDED.organization_label,
      crew=CASE WHEN unit_status.crew_standard=EXCLUDED.crew AND unit_status.retired_at IS NULL THEN unit_status.crew ELSE EXCLUDED.crew END,
      crew_standard=CASE WHEN unit_status.crew_standard=EXCLUDED.crew AND unit_status.retired_at IS NULL THEN unit_status.crew_standard ELSE NULL END,retired_at=NULL,changed_at=clock_timestamp()
    WHERE unit_status.retired_at IS NOT NULL OR (unit_status.unit_label,unit_status.organization_label,COALESCE(unit_status.crew_standard,unit_status.crew))
      IS DISTINCT FROM (EXCLUDED.unit_label,EXCLUDED.organization_label,EXCLUDED.crew)
    RETURNING ${unitFields}`,[scenarioId,JSON.stringify(rows)])).rows;
  const retired=prune?(await client.query(`UPDATE public.unit_status SET retired_at=clock_timestamp(),changed_at=clock_timestamp()
    WHERE scenario_id=$1 AND origin='template' AND retired_at IS NULL AND NOT(unit_id=ANY($2::text[])) RETURNING ${unitFields}`,[scenarioId,ids])).rows:[];
  await appendOperationalAudit(client,scenarioId,"unit",by,[
    ...changed.map(row=>({entity_id:row.unit_id,action:"template-sync",snapshot:row})),
    ...retired.map(row=>({entity_id:row.unit_id,action:"template-retire",snapshot:row})),
  ]);
  return [...changed,...retired];
}
