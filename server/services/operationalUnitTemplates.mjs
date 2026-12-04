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
export async function registerOperationalTemplatesInTransaction(client,scenarioId,templates,actor){
  if(!Array.isArray(templates)||templates.length>10000)throw fail("Einheitenstammdaten ungültig");
  const rows=templates.map(t=>({unit_id:text(t.id,"Einheiten-ID"),...normalizeOperationalUnit({label:t.label,organization:t.ort,crew:t.mannschaft,status:"available"})}));
  if(new Set(rows.map(r=>r.unit_id)).size!==rows.length)throw fail("Doppelte Einheiten-ID");
  const by=identity(actor);
  if(!rows.length)return [];
  await lockOperationalBoard(client,scenarioId);
  const ids=rows.map(r=>r.unit_id);
  if((await client.query("SELECT 1 FROM public.unit_status WHERE scenario_id=$1 AND unit_id=ANY($2::text[]) AND origin<>'template' LIMIT 1",[scenarioId,ids])).rowCount)
    throw fail("Stammdaten-ID bereits von operativer Einheit belegt",409);
  const changed=(await client.query(`INSERT INTO public.unit_status(scenario_id,unit_id,unit_label,organization_label,crew,status,origin)
    SELECT $1,r.unit_id,r.unit_label,r.organization_label,r.crew,r.status,'template' FROM jsonb_to_recordset($2::jsonb)
    AS r(unit_id text,unit_label text,organization_label text,crew integer,status text)
    ON CONFLICT(scenario_id,unit_id) DO UPDATE SET unit_label=EXCLUDED.unit_label,organization_label=EXCLUDED.organization_label,
      crew=EXCLUDED.crew,changed_at=clock_timestamp()
    WHERE (unit_status.unit_label,unit_status.organization_label,unit_status.crew)
      IS DISTINCT FROM (EXCLUDED.unit_label,EXCLUDED.organization_label,EXCLUDED.crew)
    RETURNING ${unitFields}`,[scenarioId,JSON.stringify(rows)])).rows;
  await appendOperationalAudit(client,scenarioId,"unit",by,changed.map(row=>({entity_id:row.unit_id,action:"template-sync",snapshot:row})));
  return changed;
}
