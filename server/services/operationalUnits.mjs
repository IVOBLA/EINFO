import {operationalActorId} from "../utils/operationalActorId.mjs";
// AP4 operative units and batch transfers. Core authority is unit_status
// plus unit_assignments; no secondary assignment write to incident_assignments.
// The caller resolves Config templates and authorizes the complete command.
import {isDeepStrictEqual} from "node:util";
import {lockOperationalBoard} from "./operationalBoardLock.mjs";
import {recordIncidentHistoryInTransaction} from "./operationalIncidents.mjs";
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
  return {unit_label:text(input.label,"Einheit",1000),organization_label:text(input.organization,"Organisation",1000),crew:input.crew??null,status:text(input.status,"Einheitenstatus")};
}
async function audit(client,scenarioId,unitId,action,actor,snapshot){
  await client.query(`INSERT INTO public.operational_audit(scenario_id,actor_id,actor_label,entity_type,entity_id,action,snapshot)
    VALUES($1,$2,$3,'unit',$4,$5,$6::jsonb)`,[scenarioId,...actor,unitId,action,JSON.stringify(snapshot)]);
}
export function createOperationalUnits({scenarios,transaction}){
  if(typeof scenarios?.withOperational!=="function"||typeof transaction!=="function")throw new TypeError("Core lifecycle/transaction required");
  async function register({scope,unitId,input,actor}){
    text(unitId,"Einheiten-ID");const d=normalize(input),by=identity(actor);
    return scenarios.withOperational(scope,async({client})=>{
      await lockOperationalBoard(client,scope.id);
      const existing=(await client.query("SELECT * FROM public.unit_status WHERE scenario_id=$1 AND unit_id=$2",[scope.id,unitId])).rows[0];
      if(existing){
        if(!Object.keys(d).every(k=>isDeepStrictEqual(existing[k],d[k])))throw fail("Einheiten-ID bereits vergeben",409);
        return {unit:existing,replayed:true};
      }
      const created=(await client.query("INSERT INTO public.unit_status(scenario_id,unit_id,unit_label,organization_label,crew,status) VALUES($1,$2,$3,$4,$5,$6) RETURNING *",
        [scope.id,unitId,d.unit_label,d.organization_label,d.crew,d.status])).rows[0];
      await audit(client,scope.id,unitId,"register",by,created);return {unit:created,replayed:false};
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
      // Verify the entire batch first. Any stale source rejects every unit.
      for(const unitId of ids){
        const unit=(await client.query(`SELECT u.*,
          ((u.available OR u.unavailable_until<=clock_timestamp()) IS TRUE AND
           (COALESCE(g.available,true) OR g.unavailable_until<=clock_timestamp()) IS TRUE) AS effective_available
          FROM public.unit_status u LEFT JOIN public.group_status g ON g.scenario_id=u.scenario_id AND g.organization_label=u.organization_label
          WHERE u.scenario_id=$1 AND u.unit_id=$2`,[scope.id,unitId])).rows[0];
        if(!unit)throw fail("Einheit nicht gefunden",404);
        const old=(await client.query("SELECT id,incident_id FROM public.unit_assignments WHERE scenario_id=$1 AND unit_id=$2 AND released_at IS NULL",[scope.id,unitId])).rows[0];
        const source=old?.incident_id??null;
        if(source!==sources.get(unitId))throw fail("Einheitenzuordnung wurde bereits geändert",409);
        if(targetId&&source!==targetId&&!unit.effective_available)throw fail("Einheit nicht verfügbar",409);
        if(source!==targetId)changes.push({unitId,unit,source,oldId:old?.id??null});
      }
      for(const change of changes){
        const {unitId,unit,source,oldId}=change;
        if(oldId){
          await client.query("UPDATE public.unit_assignments SET released_at=clock_timestamp() WHERE id=$1",[oldId]);
          affected.add(source);
        }
        if(targetId){
          await client.query("INSERT INTO public.unit_assignments(scenario_id,unit_id,incident_id) VALUES($1,$2,$3)",[scope.id,unitId,targetId]);
          affected.add(targetId);
        }
        await audit(client,scope.id,unitId,"transfer",by,{from:source,to:targetId,unit_label:unit.unit_label,organization_label:unit.organization_label,crew:unit.crew});
      }
      if(changes.length&&targetColumn==="neu"){
        // A first assignment moves the card to the top of In Bearbeitung.
        // Reindex existing cards without changing their relative order.
        await client.query(`WITH ordered AS (SELECT id,row_number() OVER(ORDER BY sort_order,human_id) AS position
          FROM public.incidents WHERE scenario_id=$1 AND column_id='in-bearbeitung' AND archived_at IS NULL)
          UPDATE public.incidents i SET sort_order=ordered.position FROM ordered WHERE i.id=ordered.id`,[scope.id]);
      }
      for(const id of [...affected].sort()){
        const row=(await client.query(`UPDATE public.incidents SET revision=revision+1,changed_at=clock_timestamp(),
          sort_order=CASE WHEN id=$2 AND $3 AND column_id='neu' THEN 0 ELSE sort_order END,
          column_id=CASE WHEN id=$2 AND $3 AND column_id='neu' THEN 'in-bearbeitung' ELSE column_id END
          WHERE scenario_id=$1 AND id=$2 AND revision < 9007199254740991 RETURNING *`,[scope.id,id,id===targetId])).rows[0];
        if(!row)throw fail("Einsatzstellenrevision fehlt oder erschöpft",503);
        await recordIncidentHistoryInTransaction(client,row,by,"unit-transfer");
      }
      return {changed:changes.map(x=>x.unitId),incidentIds:[...affected].sort()};
    });
  }
  async function list({scenarioId}){
    text(scenarioId,"Ereignis-ID");
    return transaction(async client=>(await client.query(`SELECT u.*,a.incident_id FROM public.unit_status u
      LEFT JOIN public.unit_assignments a ON a.scenario_id=u.scenario_id AND a.unit_id=u.unit_id AND a.released_at IS NULL
      WHERE u.scenario_id=$1 ORDER BY u.organization_label,u.unit_label,u.unit_id`,[scenarioId])).rows);
  }
  return Object.freeze({register,transfer,list});
}
