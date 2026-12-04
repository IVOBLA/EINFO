import {operationalActorId} from "../utils/operationalActorId.mjs";
// AP4 operative units and batch transfers. Core authority is unit_status
// plus unit_assignments; no secondary assignment write to incident_assignments.
// The caller resolves Config templates and authorizes the complete command.
import {isDeepStrictEqual} from "node:util";
import {retireReleasedClones} from "./operationalUnitLifecycle.mjs";
import {lockOperationalBoard} from "./operationalBoardLock.mjs";
import {recordIncidentHistoriesInTransaction} from "./operationalIncidents.mjs";
import {unitColumns,unitFields,incidentFields,columns,appendOperationalAudit,prepared} from "./operationalRepository.mjs";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
function text(value,label,max=200){
  if(typeof value!=="string"||!value.trim()||value.length>max||value.includes("\0"))throw fail(label+" ungültig");
  return value;
}
function incident(value){
  if(value===null)return null;
  if(typeof value!=="string"||!uuid.test(value))throw fail("Einsatzstellen-ID ungültig");
  return value;
}
function identity(actor){return [text(operationalActorId(actor?.id),"Benutzer-ID"),text(actor?.label,"Benutzername")];}
function normalize(input){
  if(!input||typeof input!=="object"||input.crew!=null&&(!Number.isInteger(input.crew)||input.crew<0||input.crew>2147483647))throw fail("Mannschaftsstärke ungültig");
  const origin=input.origin??"template",cloneOf=input.cloneOf??null;
  if(!["template","extra","clone"].includes(origin)||(origin==="clone")!==(cloneOf!==null))throw fail("Einheitenherkunft ungültig");
  if(cloneOf!==null)text(cloneOf,"Ursprüngliche Einheit");
  return {unit_label:text(input.label,"Einheit",1000),organization_label:text(input.organization,"Organisation",1000),crew:input.crew??null,status:text(input.status,"Einheitenstatus"),origin,clone_of:cloneOf};
}
const audit=(client,scenarioId,unitId,action,actor,snapshot)=>appendOperationalAudit(client,scenarioId,"unit",actor,[{entity_id:unitId,action,snapshot}]);
export function createOperationalUnits({scenarios,transaction}){
  if(typeof scenarios?.withOperational!=="function"||typeof transaction!=="function")throw new TypeError("Core lifecycle/transaction required");
  async function register({scope,unitId,input,actor}){
    text(unitId,"Einheiten-ID");const d=normalize(input),by=identity(actor);
    return scenarios.withOperational(scope,async({client})=>{
      await lockOperationalBoard(client,scope.id);
      const existing=(await client.query(`SELECT ${unitFields} FROM public.unit_status WHERE scenario_id=$1 AND unit_id=$2`,[scope.id,unitId])).rows[0];
      if(existing){
        if(existing.retired_at)throw fail("Einheit wurde bereits aufgelöst",409);
        if(!Object.keys(d).every(k=>isDeepStrictEqual(existing[k],d[k])))throw fail("Einheiten-ID bereits vergeben",409);
        return {unit:existing,replayed:true};
      }
      if(d.clone_of!==null){
        if(d.clone_of===unitId||!(await client.query("SELECT 1 FROM public.unit_status WHERE scenario_id=$1 AND unit_id=$2 AND retired_at IS NULL",[scope.id,d.clone_of])).rowCount)
          throw fail("Ursprüngliche Einheit nicht gefunden",409);
      }else if(d.origin==="extra"&&(await client.query("SELECT 1 FROM public.unit_status WHERE scenario_id=$1 AND organization_label=$2 AND unit_label=$3 AND origin<>'clone' AND retired_at IS NULL",[scope.id,d.organization_label,d.unit_label])).rowCount)
        throw fail("Einheit existiert bereits",409);
      const created=(await client.query(`INSERT INTO public.unit_status(scenario_id,unit_id,unit_label,organization_label,crew,status,origin,clone_of) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${unitFields}`,
        [scope.id,unitId,d.unit_label,d.organization_label,d.crew,d.status,d.origin,d.clone_of])).rows[0];
      await audit(client,scope.id,unitId,"register",by,created);return {unit:created,replayed:false};
    });
  }
  async function registerTemplates({scope,templates,actor}){
    if(!Array.isArray(templates)||templates.length>10000)throw fail("Einheitenstammdaten ungültig");
    const rows=templates.map(t=>({unit_id:text(t.id,"Einheiten-ID"),...normalize({label:t.label,organization:t.ort,crew:t.mannschaft,status:"available"})}));
    if(new Set(rows.map(r=>r.unit_id)).size!==rows.length)throw fail("Doppelte Einheiten-ID");
    const by=identity(actor);
    return scenarios.withOperational(scope,async({client})=>{
      await lockOperationalBoard(client,scope.id);
      if(!rows.length)return [];
      const ids=rows.map(r=>r.unit_id);
      if((await client.query("SELECT 1 FROM public.unit_status WHERE scenario_id=$1 AND unit_id=ANY($2::text[]) AND origin<>'template' LIMIT 1",[scope.id,ids])).rowCount)
        throw fail("Stammdaten-ID bereits von operativer Einheit belegt",409);
      const changed=(await client.query(`INSERT INTO public.unit_status(scenario_id,unit_id,unit_label,organization_label,crew,status,origin)
        SELECT $1,r.unit_id,r.unit_label,r.organization_label,r.crew,r.status,'template' FROM jsonb_to_recordset($2::jsonb)
        AS r(unit_id text,unit_label text,organization_label text,crew integer,status text)
        ON CONFLICT(scenario_id,unit_id) DO UPDATE SET unit_label=EXCLUDED.unit_label,organization_label=EXCLUDED.organization_label,
          crew=EXCLUDED.crew,changed_at=clock_timestamp()
        WHERE (unit_status.unit_label,unit_status.organization_label,unit_status.crew)
          IS DISTINCT FROM (EXCLUDED.unit_label,EXCLUDED.organization_label,EXCLUDED.crew)
        RETURNING ${unitFields}`,[scope.id,JSON.stringify(rows)])).rows;
      await appendOperationalAudit(client,scope.id,"unit",by,changed.map(row=>({entity_id:row.unit_id,action:"template-sync",snapshot:row})));
      return changed;
    });
  }
  async function transfer({scope,unitIds,targetId,expectedSources,actor}){
    incident(targetId);
    if(!Array.isArray(unitIds)||unitIds.length<1||unitIds.length>500||!expectedSources||Object.getPrototypeOf(expectedSources)!==Object.prototype)throw fail("Einheitenzuweisung ungültig");
    const ids=[...new Set(unitIds.map(id=>text(id,"Einheiten-ID")))].sort(),by=identity(actor);
    if(ids.some(id=>!Object.hasOwn(expectedSources,id)))throw fail("Quellzuordnung fehlt");
    const sources=new Map(ids.map(id=>[id,incident(expectedSources[id])]));
    return scenarios.withOperational(scope,async({client})=>{
      await lockOperationalBoard(client,scope.id);
      let targetColumn=null;
      if(targetId){
        const row=(await client.query("SELECT column_id,archived_at FROM public.incidents WHERE scenario_id=$1 AND id=$2",[scope.id,targetId])).rows[0];
        if(!row)throw fail("Zieleinsatzstelle nicht gefunden",404);
        if(row.archived_at)throw fail("Zieleinsatzstelle ist archiviert",409);
        if(row.column_id==="erledigt")throw fail("Zieleinsatzstelle bereits erledigt",409);
        targetColumn=row.column_id;
      }
      const changes=[],affected=new Set();
      // Resolve every unit and current assignment with one indexed,
      // parameterized query. Validate the complete batch before any mutation.
      const current=(await prepared(client,"core-unit-assignment-batch-v11",`SELECT ${columns(unitColumns,"u")},a.id AS assignment_id,a.incident_id,
          ((u.available OR u.unavailable_until<=clock_timestamp()) IS TRUE AND
           (COALESCE(g.available,true) OR g.unavailable_until<=clock_timestamp()) IS TRUE) AS effective_available
          FROM public.unit_status u LEFT JOIN public.group_status g ON g.scenario_id=u.scenario_id AND g.organization_label=u.organization_label
          LEFT JOIN public.unit_assignments a ON a.scenario_id=u.scenario_id AND a.unit_id=u.unit_id AND a.released_at IS NULL
          WHERE u.scenario_id=$1 AND u.unit_id=ANY($2::text[]) AND u.retired_at IS NULL`,[scope.id,ids])).rows;
      const index=new Map(current.map(unit=>[unit.unit_id,unit]));
      for(const unitId of ids){
        const unit=index.get(unitId);
        if(!unit)throw fail("Einheit nicht gefunden",404);
        const source=unit.incident_id??null;
        if(source!==sources.get(unitId))throw fail("Einheitenzuordnung wurde bereits geändert",409);
        if(targetId&&source!==targetId&&!unit.effective_available)throw fail("Einheit nicht verfügbar",409);
        if(source!==targetId)changes.push({unitId,unit,source,oldId:unit.assignment_id});
      }
      const releases=changes.filter(c=>c.oldId);
      if(releases.length)await client.query("UPDATE public.unit_assignments SET released_at=clock_timestamp() WHERE id=ANY($1::uuid[])",[releases.map(c=>c.oldId)]);
      if(!targetId)await retireReleasedClones(client,scope.id,releases.filter(c=>c.unit.origin==="clone").map(c=>c.unitId),by);
      if(targetId&&changes.length)await client.query(`INSERT INTO public.unit_assignments(scenario_id,unit_id,incident_id)
        SELECT $1,u.unit_id,$3 FROM unnest($2::text[]) AS u(unit_id)`,[scope.id,changes.map(c=>c.unitId),targetId]);
      for(const {source} of changes){if(source)affected.add(source);if(targetId)affected.add(targetId);}
      await appendOperationalAudit(client,scope.id,"unit",by,changes.map(({unitId,unit,source})=>({entity_id:unitId,action:"transfer",
        snapshot:{from:source,to:targetId,unit_label:unit.unit_label,organization_label:unit.organization_label,crew:unit.crew}})));
      if(changes.length&&targetColumn==="neu"){
        // A first assignment moves the card to the top of In Bearbeitung.
        // Reindex existing cards without changing their relative order.
        await client.query(`WITH ordered AS (SELECT id,row_number() OVER(ORDER BY sort_order,human_id) AS position
          FROM public.incidents WHERE scenario_id=$1 AND column_id='in-bearbeitung' AND archived_at IS NULL)
          UPDATE public.incidents i SET sort_order=ordered.position FROM ordered WHERE i.id=ordered.id`,[scope.id]);
      }
      const affectedIds=[...affected].sort();
      if(affectedIds.length){
        const updated=(await client.query(`UPDATE public.incidents SET revision=revision+1,changed_at=clock_timestamp(),
          sort_order=CASE WHEN id=$3 AND column_id='neu' THEN 0 ELSE sort_order END,
          column_id=CASE WHEN id=$3 AND column_id='neu' THEN 'in-bearbeitung' ELSE column_id END
          WHERE scenario_id=$1 AND id=ANY($2::uuid[]) AND revision < 9007199254740991 RETURNING ${incidentFields}`,
          [scope.id,affectedIds,targetId])).rows;
        if(updated.length!==affectedIds.length)throw fail("Einsatzstellenrevision fehlt oder erschöpft",503);
        await recordIncidentHistoriesInTransaction(client,updated,by,"unit-transfer");
      }
      return {changed:changes.map(x=>x.unitId),incidentIds:[...affected].sort()};
    });
  }
  async function list({scenarioId}){
    text(scenarioId,"Ereignis-ID");
    return transaction(async client=>(await client.query(`SELECT ${columns(unitColumns,"u")},a.incident_id FROM public.unit_status u
      LEFT JOIN public.unit_assignments a ON a.scenario_id=u.scenario_id AND a.unit_id=u.unit_id AND a.released_at IS NULL
      WHERE u.scenario_id=$1 AND u.retired_at IS NULL ORDER BY u.organization_label,u.unit_label,u.unit_id`,[scenarioId])).rows);
  }
  return Object.freeze({register,registerTemplates,transfer,list});
}
