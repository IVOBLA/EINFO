import {operationalEtbAllowed} from "./operationalDemo.mjs";
import {syncOperationalEtbInTransaction} from "./operationalEtbRepository.mjs";
import {operationalActorId} from "../utils/operationalActorId.mjs";
// AP4 SQL persistence boundary for normalized, authorized incident commands.
// The existing board, simulation and all readers must be cut over together.
import {isDeepStrictEqual} from "node:util";
import {incidentColumns,incidentFields,columns,appendOperationalAudit,prepared} from "./operationalRepository.mjs";
import {clearAssignmentOverrides,resolveAssignmentGroups} from "./operationalResourceEffects.mjs";
import {retireReleasedClones} from "./operationalUnitLifecycle.mjs";
import {lockOperationalBoard} from "./operationalBoardLock.mjs";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
function text(value,label,{optional=false,max=1000,empty=false}={}){
  if(optional&&value==null)return null;
  if(typeof value!=="string"||value.includes("\0")||value.length>max||(!empty&&!value.trim()))throw fail(label+" ungültig");
  return value;
}
function json(value){
  if(value===null||typeof value==="boolean"||typeof value==="string"||typeof value==="number"&&Number.isFinite(value))return value;
  if(Array.isArray(value))return value.map(json);
  if(value&&Object.getPrototypeOf(value)===Object.prototype)return Object.fromEntries(Object.keys(value).sort().map(k=>[k,json(value[k])]));
  throw fail("Einsatzstellenmetadaten ungültig");
}
function normalize(input){
  if(!input||typeof input!=="object")throw fail("Einsatzstelle ungültig");
  const {latitude=null,longitude=null,sortOrder}=input;
  if((latitude===null)!==(longitude===null)||latitude!==null&&(!Number.isFinite(latitude)||!Number.isFinite(longitude)||Math.abs(latitude)>90||Math.abs(longitude)>180))throw fail("Koordinaten ungültig");
  if(!Number.isInteger(sortOrder)||sortOrder<0||sortOrder>2147483647)throw fail("Reihenfolge ungültig");
  const cardKind=input.cardKind??"incident", areaCardId=input.areaCardId??null, manualPersonnel=input.manualPersonnel??null;
  if(!["incident","section","area"].includes(cardKind))throw fail("Kartentyp ungültig");
  if(areaCardId!==null){checkId(areaCardId);if(cardKind==="section")throw fail("Abschnitte können nicht untergeordnet werden");}
  if(manualPersonnel!==null&&(!Number.isInteger(manualPersonnel)||manualPersonnel<0||manualPersonnel>2147483647))throw fail("Mannschaftsstärke ungültig");
  let sectionColor=null,independentAreaColor=null;
  if(cardKind==="section"||cardKind==="area"){
    const color=typeof input.areaColor==="string"?input.areaColor.trim().toLowerCase():"";
    const normalized=/^#[0-9a-f]{6}$/.test(color)?color:/^#[0-9a-f]{3}$/.test(color)?"#"+[...color.slice(1)].map(c=>c+c).join(""):"#2563eb";
    if(cardKind==="section")sectionColor=normalized;else independentAreaColor=normalized;
  }
  const columnId=text(input.columnId,"Spalte",{max:200});
  const details=json(input.details??{});
  if(!details||Array.isArray(details)||typeof details!=="object"||JSON.stringify(details).length>500000)throw fail("Einsatzstellenmetadaten ungültig");
  return {title:text(input.title,"Titel"),column_id:columnId,sort_order:sortOrder,
    incident_type:text(input.incidentType,"Einsatzart",{optional:true}),address:text(input.address,"Adresse",{optional:true,max:2000}),
    latitude,longitude,description:text(input.description??"","Beschreibung",{empty:true,max:128000}),
    notes:text(input.notes??"","Bemerkungen",{empty:true,max:128000}),details,card_kind:cardKind,area_card_id:areaCardId,manual_personnel:manualPersonnel,section_color:sectionColor,independent_area_color:independentAreaColor};
}
const values=d=>[d.title,d.column_id,d.sort_order,d.incident_type,d.address,d.latitude,d.longitude,d.description,d.notes,JSON.stringify(d.details),d.card_kind,d.area_card_id,d.manual_personnel,d.section_color,d.independent_area_color];
const identity=a=>[text(operationalActorId(a?.id),"Benutzer-ID",{max:200}),text(a?.label,"Benutzername",{max:200})];
const checkId=id=>{if(typeof id!=="string"||!uuid.test(id))throw fail("Einsatzstellen-ID ungültig");};
function rowValue(row){
  const result={...row,human_id:Number(row.human_id),revision:Number(row.revision)};
  if(result.closed_personnel!==null){
    result.closed_personnel=Number(result.closed_personnel);
    if(!Number.isSafeInteger(result.closed_personnel))throw fail("Ressourcensumme zu groß",503);
  }
  return result;
}
async function column(client,id){
  if(!(await client.query("SELECT 1 FROM public.board_columns WHERE id=$1",[id])).rowCount)throw fail("Spalte nicht vorhanden",400);
}
async function parent(client,scope,id,d,existingParent=null){
  if(d.area_card_id===null)return;
  if(d.area_card_id===id)throw fail("Eine Karte kann nicht sich selbst zugeordnet werden");
  if(!(await client.query("SELECT 1 FROM public.incidents WHERE scenario_id=$1 AND id=$2 AND card_kind='section' AND (archived_at IS NULL OR $3::boolean)",[scope.id,d.area_card_id,existingParent===d.area_card_id])).rowCount)
    throw fail("Abschnitt nicht vorhanden");
}
export async function recordIncidentHistoriesInTransaction(client,rows,actor,action){
  if(!rows.length)return;
  const scope=rows[0].scenario_id,ids=rows.map(row=>row.id);
  if(rows.some(row=>row.scenario_id!==scope))throw fail("Gemischte Einsatzstellenhistorie",503);
  // One read for the complete incident batch, including historical labels.
  const data=(await prepared(client,"core-incident-history-batch-v11",`WITH latest AS (
      SELECT DISTINCT ON(incident_id,unit_id) incident_id,unit_id,unit_label_snapshot,organization_snapshot
      FROM public.unit_assignments WHERE scenario_id=$1 AND incident_id=ANY($2::uuid[])
      ORDER BY incident_id,unit_id,assigned_at DESC,id DESC
    ), historical AS (
      SELECT incident_id,array_agg(unit_id ORDER BY unit_id) AS ever_unit_ids,
        jsonb_object_agg(unit_id,jsonb_build_object('label',unit_label_snapshot,'ort',organization_snapshot)) AS ever_unit_labels
      FROM latest GROUP BY incident_id
    ), assigned AS (
      SELECT incident_id,array_agg(unit_id ORDER BY unit_id) AS assigned_unit_ids
      FROM public.unit_assignments WHERE scenario_id=$1 AND incident_id=ANY($2::uuid[]) AND released_at IS NULL GROUP BY incident_id
    )
    SELECT i.id,COALESCE(a.assigned_unit_ids,ARRAY[]::text[]) AS assigned_unit_ids,
      COALESCE(h.ever_unit_ids,ARRAY[]::text[]) AS ever_unit_ids,COALESCE(h.ever_unit_labels,'{}'::jsonb) AS ever_unit_labels,
      CASE WHEN i.card_kind='area' THEN COALESCE(i.independent_area_color,'#2563eb') ELSE COALESCE(i.section_color,p.section_color) END AS area_color
    FROM public.incidents i LEFT JOIN assigned a ON a.incident_id=i.id LEFT JOIN historical h ON h.incident_id=i.id
    LEFT JOIN public.incidents p ON p.scenario_id=i.scenario_id AND p.id=i.area_card_id
    WHERE i.scenario_id=$1 AND i.id=ANY($2::uuid[])`,[scope,ids])).rows;
  const indexed=new Map(data.map(row=>[row.id,row]));
  const history=rows.map(row=>{
    const projection=indexed.get(row.id);
    if(!projection)throw fail("Einsatzstellenhistorie unvollständig",503);
    const {assigned_unit_ids,ever_unit_ids,ever_unit_labels,area_color}=projection;
    const snapshot={...rowValue(row),assigned_unit_ids,ever_unit_ids,ever_unit_labels,area_color,closed_direct_unit_ids:row.column_id==="erledigt"?ever_unit_ids:null};
    return {incident_id:row.id,revision:row.revision,snapshot};
  });
  await client.query(`INSERT INTO public.incident_history(incident_id,revision,action,actor_id,actor_label,snapshot)
    SELECT h.incident_id,h.revision,$2,$3,$4,h.snapshot FROM jsonb_to_recordset($1::jsonb)
    AS h(incident_id uuid,revision bigint,snapshot jsonb)`,[JSON.stringify(history),action,...actor]);
}
export const recordIncidentHistoryInTransaction=(client,row,actor,action)=>recordIncidentHistoriesInTransaction(client,[row],actor,action);
export function createOperationalIncidents({scenarios,transaction}){
  if(typeof scenarios?.withBoard!=="function"||typeof transaction!=="function")throw new TypeError("Core lifecycle/transaction required");
  async function create({scope,id,input,actor}){
    checkId(id);const d=normalize(input),by=identity(actor);
    const origin=input.origin??"manual";
    if(!["manual","import"].includes(origin))throw fail("Einsatzstellenherkunft ungültig");
    return scenarios.withBoard(scope,async({client,next})=>{
      await lockOperationalBoard(client,scope.id);
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,71360))",[id]);
      const old=(await client.query(`SELECT ${incidentFields} FROM public.incidents WHERE id=$1`,[id])).rows[0];
      if(old){
        if(old.scenario_id!==scope.id)throw fail("Einsatzstellen-ID bereits vergeben",409);
        const initial=(await client.query("SELECT actor_id,snapshot FROM public.incident_history WHERE incident_id=$1 AND revision=0",[id])).rows[0];
        if(!initial)throw fail("Einsatzstellenhistorie fehlt",503);
        if(initial.actor_id!==by[0])throw fail("Anfrage gehört anderem Benutzer",403);
        if(origin!==(initial.snapshot.origin??old.origin)||!Object.keys(d).every(k=>isDeepStrictEqual(d[k],k==="independent_area_color"?initial.snapshot[k]??null:initial.snapshot[k])))throw fail("Abweichende Einsatzstellendaten",409);
        return {incident:rowValue(old),replayed:true};
      }
      await column(client,d.column_id);
      await parent(client,scope,id,d);
      // Inserting at a UI index must actually place the new card there.
      // Re-rank the existing cards without changing their relative order.
      await client.query(`WITH ordered AS (SELECT id,row_number() OVER(ORDER BY sort_order,human_id)-1 AS position
        FROM public.incidents WHERE scenario_id=$1 AND column_id=$2 AND archived_at IS NULL)
        UPDATE public.incidents i SET sort_order=ordered.position+CASE WHEN ordered.position >= $3 THEN 1 ELSE 0 END
        FROM ordered WHERE i.id=ordered.id`,[scope.id,d.column_id,d.sort_order]);
      const humanId=await next("incident");
      const q=await client.query(`INSERT INTO public.incidents(id,scenario_id,human_id,title,column_id,sort_order,incident_type,address,latitude,longitude,description,notes,details,card_kind,area_card_id,manual_personnel,section_color,independent_area_color,origin,closed_personnel,closed_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,$17,$18,$19,CASE WHEN $5='erledigt' THEN COALESCE($16,0) ELSE NULL END,CASE WHEN $5='erledigt' THEN clock_timestamp() ELSE NULL END) RETURNING ${incidentFields}`,[id,scope.id,humanId,...values(d),origin]);
      const row=rowValue(q.rows[0]);await recordIncidentHistoryInTransaction(client,row,by,"create");
      return {incident:row,replayed:false};
    });
  }
  // Eigene Historienaktionen für Lagekarte-Verknüpfung und Verantwortliche: sie sind kein
  // Statuswechsel und erzeugen daher keine ETB-Regelereignisse.
  const REVISE_ACTIONS=new Set(["map-link","map-geometry","map-unlink","responsible"]);
  async function revise({scope,id,expectedRevision,input,actor,historyAction=null}){
    checkId(id); const d=normalize(input),by=identity(actor);
    if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0||expectedRevision>=Number.MAX_SAFE_INTEGER)throw fail("Einsatzstellenrevision ungültig");
    if(historyAction!==null&&!REVISE_ACTIONS.has(historyAction))throw fail("Historienaktion ungültig");
    return scenarios.withBoard(scope,async({client})=>{
      await lockOperationalBoard(client,scope.id);
      return reviseLocked(client,{scope,id,expectedRevision,d,by,historyAction});
    });
  }
  // Kachel zu einer Lagekarte-Verknüpfungs-ID (nur aktive Kacheln des Arbeitsbereichs).
  async function findByMapLink({scope,lid}){
    if(typeof lid!=="string"||!uuid.test(lid))throw fail("Verknüpfungs-ID ungültig");
    return scenarios.withBoard(scope,async({client})=>{
      await lockOperationalBoard(client,scope.id);
      const row=(await client.query(`SELECT ${incidentFields} FROM public.incidents WHERE scenario_id=$1 AND archived_at IS NULL
        AND details->'mapLink'->>'lid'=$2`,[scope.id,lid])).rows[0];
      return row?rowValue(row):null;
    });
  }
  async function reviseLocked(client,{scope,id,expectedRevision,d,by,historyAction=null}){
    await column(client,d.column_id);
    const old=(await client.query("SELECT revision,column_id,card_kind,archived_at,area_card_id FROM public.incidents WHERE scenario_id=$1 AND id=$2 FOR UPDATE",[scope.id,id])).rows[0];
    if(!old)throw fail("Einsatzstelle nicht gefunden",404);
    if(old.archived_at)throw fail("Einsatzstelle ist archiviert",409);
    if(Number(old.revision)!==expectedRevision)throw fail("Einsatzstelle wurde bereits geändert",409);
    await parent(client,scope,id,d,old.area_card_id);
    if(old.card_kind==="section"&&d.card_kind!=="section"){
      const children=(await client.query("SELECT id,revision FROM public.incidents WHERE scenario_id=$1 AND area_card_id=$2 ORDER BY id",[scope.id,id])).rows;
      if(children.some(c=>Number(c.revision)>=Number.MAX_SAFE_INTEGER))throw fail("Einsatzstellenrevision erschöpft",503);
      const detached=(await client.query(`UPDATE public.incidents SET area_card_id=NULL,revision=revision+1,changed_at=clock_timestamp()
        WHERE scenario_id=$1 AND id=ANY($2::uuid[]) RETURNING ${incidentFields}`,[scope.id,children.map(c=>c.id)])).rows;
      await recordIncidentHistoriesInTransaction(client,detached,by,"section-detach");
    }
    const result=await client.query(`UPDATE public.incidents SET title=$3,column_id=$4,sort_order=$5,incident_type=$6,address=$7,latitude=$8,longitude=$9,description=$10,notes=$11,details=$12::jsonb,card_kind=$13,area_card_id=$14,manual_personnel=$15,section_color=$16,independent_area_color=$17,
      closed_personnel=CASE WHEN $4<>'erledigt' THEN NULL WHEN column_id='erledigt' THEN closed_personnel
        ELSE COALESCE($15::integer,(SELECT sum(u.crew) FROM public.unit_assignments a JOIN public.unit_status u USING(scenario_id,unit_id)
          WHERE a.scenario_id=$1 AND a.incident_id=$2 AND a.released_at IS NULL),0) END,
      revision=revision+1,changed_at=clock_timestamp(),closed_at=CASE WHEN $4='erledigt' THEN COALESCE(closed_at,clock_timestamp()) ELSE NULL END
      WHERE scenario_id=$1 AND id=$2 RETURNING ${incidentFields}`,[scope.id,id,...values(d)]);
    if(d.column_id==="erledigt"&&old.column_id!=="erledigt"){
      const released=(await client.query("UPDATE public.unit_assignments SET released_at=clock_timestamp() WHERE scenario_id=$1 AND incident_id=$2 AND released_at IS NULL RETURNING unit_id",[scope.id,id])).rows;
      await clearAssignmentOverrides(client,scope.id,released.map(a=>a.unit_id),by);
      const groups=(await client.query("SELECT DISTINCT u.organization_label FROM public.unit_assignments a JOIN public.unit_status u USING(scenario_id,unit_id) WHERE a.scenario_id=$1 AND a.incident_id=$2",[scope.id,id])).rows.map(r=>r.organization_label);
      const alerted=typeof d.details.alerted==="string"?d.details.alerted.split(/[,;\r\n•◆●■◦▪◉]|\s+[/|·]\s+/).map(name=>name.trim()):[];
      await resolveAssignmentGroups(client,scope.id,[...groups,...alerted],by);
      await retireReleasedClones(client,scope.id,released.map(a=>a.unit_id),by);
    }
    const row=rowValue(result.rows[0]);await recordIncidentHistoryInTransaction(client,row,by,historyAction??(old.column_id===d.column_id?"update":"status"));
    return row;

  }
  // Drag-and-drop changes the target column and position without a second
  // independent revision. The same close/release rules as revise apply.
  async function move({scope,id,expectedRevision,fromColumnId,toColumnId,toIndex,actor}){
    checkId(id);const by=identity(actor);
    if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0||expectedRevision>=Number.MAX_SAFE_INTEGER||
      !Number.isSafeInteger(toIndex)||toIndex<0||toIndex>2147483647)throw fail("Einsatzstellenposition ungültig");
    text(fromColumnId,"Quellspalte",{max:200});text(toColumnId,"Zielspalte",{max:200});
    return scenarios.withBoard(scope,async({client})=>{
      await lockOperationalBoard(client,scope.id);
      await column(client,toColumnId);
      const old=(await client.query(`SELECT ${incidentFields} FROM public.incidents WHERE scenario_id=$1 AND id=$2 AND archived_at IS NULL FOR UPDATE`,[scope.id,id])).rows[0];
      if(!old)throw fail("Einsatzstelle nicht gefunden",404);
      if(Number(old.revision)!==expectedRevision||old.column_id!==fromColumnId)throw fail("Einsatzstelle wurde bereits geändert",409);
      const ids=(await client.query(`SELECT id FROM public.incidents WHERE scenario_id=$1 AND column_id=$2 AND archived_at IS NULL AND id<>$3
        ORDER BY sort_order,human_id`,[scope.id,toColumnId,id])).rows.map(row=>row.id);
      const position=Math.min(toIndex,ids.length);
      ids.splice(position,0,id);
      // Internal rank compaction does not modify the other cards' content
      // or logical ordering; the moved card owns the change history.
      await client.query(`UPDATE public.incidents i SET sort_order=ordered.position-1
        FROM unnest($2::uuid[]) WITH ORDINALITY AS ordered(id,position)
        WHERE i.scenario_id=$1 AND i.id=ordered.id AND i.id<>$3`,[scope.id,ids,id]);
      const d=normalize({title:old.title,columnId:toColumnId,sortOrder:position,incidentType:old.incident_type,address:old.address,
        latitude:old.latitude,longitude:old.longitude,description:old.description,notes:old.notes,details:old.details,
        cardKind:old.card_kind,areaCardId:old.area_card_id,manualPersonnel:old.manual_personnel,areaColor:old.section_color??old.independent_area_color});
      const row=await reviseLocked(client,{scope,id,expectedRevision,d,by,historyAction:old.column_id===toColumnId?"reorder":"status"});
      return row;
    });
  }
  async function archive({scope,actor,completedOnly=true}){
    if(typeof completedOnly!=="boolean")throw fail("Archivierungsumfang ungültig");
    const by=identity(actor);
    return scenarios.withBoard(scope,async({client})=>{
      await lockOperationalBoard(client,scope.id);
      const existing=(await client.query(`SELECT id,revision FROM public.incidents WHERE scenario_id=$1 AND archived_at IS NULL
        AND (NOT $2::boolean OR column_id='erledigt') ORDER BY id FOR UPDATE`,[scope.id,completedOnly])).rows;
      if(existing.some(row=>Number(row.revision)>=Number.MAX_SAFE_INTEGER))throw fail("Einsatzstellenrevision erschöpft",503);
      if(!existing.length)return {count:0,incidentIds:[]};
      const ids=existing.map(row=>row.id),action=completedOnly?"archive-completed":"archive-board";
      const archived=(await client.query(`UPDATE public.incidents SET archived_at=transaction_timestamp(),revision=revision+1,
          changed_at=clock_timestamp() WHERE scenario_id=$1 AND id=ANY($2::uuid[]) RETURNING ${incidentFields}`,[scope.id,ids])).rows;
      // Capture active assignments before releasing them, in one batched read.
      await recordIncidentHistoriesInTransaction(client,archived,by,action);
      const released=(await client.query(`UPDATE public.unit_assignments SET released_at=clock_timestamp()
        WHERE scenario_id=$1 AND incident_id=ANY($2::uuid[]) AND released_at IS NULL RETURNING unit_id,incident_id`,[scope.id,ids])).rows;
      await appendOperationalAudit(client,scope.id,"unit",by,released.map(a=>({entity_id:a.unit_id,action:"archive-release",snapshot:{from:a.incident_id,to:null}})));
      await clearAssignmentOverrides(client,scope.id,released.map(a=>a.unit_id),by);
      await retireReleasedClones(client,scope.id,released.map(a=>a.unit_id),by);
      return {count:ids.length,incidentIds:ids};
    });
  }
  // Board-Reset wie Neuinstallation (Vorgabe 06.12.2026): endgültiges Löschen über
  // die feste DB-Funktion (Laufzeitrolle hat kein DELETE auf Board-Tabellen).
  async function purge({scope,etbPolicy}){
    return scenarios.withBoard(scope,async({client,scenario})=>{
      await lockOperationalBoard(client,scope.id);
      if(operationalEtbAllowed(scenario)){
        if(!etbPolicy)throw fail("ETB-Regeln für Board-Reset fehlen",503);
        await syncOperationalEtbInTransaction(client,scenario,etbPolicy.rules,etbPolicy.version);
      }
      const counts=(await client.query("SELECT public.purge_operational_board($1,$2) AS counts",[scope.id,scope.generation])).rows[0].counts;
      return {counts};
    });
  }
  async function get({scope,id,includeArchived=false}){
    checkId(id);
    return scenarios.withBoard(scope,async({client})=>{
      await lockOperationalBoard(client,scope.id);
      const row=(await client.query(`SELECT ${incidentFields} FROM public.incidents WHERE scenario_id=$1 AND id=$2 AND (archived_at IS NULL OR $3::boolean)`,[scope.id,id,includeArchived])).rows[0];
      if(!row)throw fail("Einsatzstelle nicht gefunden",404);
      return rowValue(row);
    });
  }
  // In ESAS entfernte Flächen (Kennungen), auch von archivierten Kacheln: Eine erst später geöffnete Lagekarte
  // muss die alte Zeichnung noch herausnehmen können.
  async function removedMapLinks({scenarioId}){
    text(scenarioId,"Ereignis-ID",{max:200});
    return transaction(async client=>(await prepared(client,"core-removed-map-links-v1",`SELECT DISTINCT r.lid
      FROM public.incidents i CROSS JOIN LATERAL jsonb_array_elements_text(i.details->'removedMapLinks') AS r(lid)
      WHERE i.scenario_id=$1 AND jsonb_typeof(i.details->'removedMapLinks')='array' ORDER BY r.lid`,[scenarioId])).rows.map(row=>row.lid));
  }
  async function list({scenarioId,includeArchived=false,incidentId=null}){
    if(incidentId!==null)checkId(incidentId);
    if(typeof includeArchived!=="boolean")throw fail("Archivfilter ungültig");
    text(scenarioId,"Ereignis-ID",{max:200});
    // Current and closed projections are distinct. Completed sections sum each
    // card's frozen manpower and deduplicate historical vehicle IDs. Beide Summen werden je Abschnitt
    // einmal gebildet, nicht je Karte über das ganze Board (sonst wächst der Aufwand quadratisch).
    return transaction(async client=>(await prepared(client,"core-board-read-v21",`WITH selected AS (
      SELECT ${columns(incidentColumns,"i")} FROM public.incidents i
      WHERE i.scenario_id=$1 AND ($2::boolean OR i.archived_at IS NULL)
        AND ($3::uuid IS NULL OR i.id=$3 OR i.area_card_id=$3)
    ), active_assignments AS (
      SELECT a.incident_id,array_agg(u.unit_id ORDER BY u.unit_id) AS unit_ids,
        count(*) AS units,sum(u.crew) AS persons
      FROM selected i JOIN public.unit_assignments a ON a.scenario_id=i.scenario_id AND a.incident_id=i.id
      JOIN public.unit_status u ON u.scenario_id=a.scenario_id AND u.unit_id=a.unit_id
      WHERE a.released_at IS NULL GROUP BY a.incident_id
    ), latest_assignments AS (
      SELECT DISTINCT ON (a.incident_id,a.unit_id)
        a.incident_id,a.unit_id,a.unit_label_snapshot,a.organization_snapshot
      FROM selected i JOIN public.unit_assignments a ON a.scenario_id=i.scenario_id AND a.incident_id=i.id
      ORDER BY a.incident_id,a.unit_id,a.assigned_at DESC,a.id DESC
    ), assignment_history AS (
      SELECT incident_id,array_agg(unit_id ORDER BY unit_id) AS unit_ids,
        jsonb_object_agg(unit_id,jsonb_build_object('label',unit_label_snapshot,'ort',organization_snapshot)) AS labels
      FROM latest_assignments GROUP BY incident_id
    ), direct AS (
      SELECT ${columns(incidentColumns,"i")},initial.actor_label AS creator_label,CASE WHEN i.card_kind='area' THEN COALESCE(i.independent_area_color,'#2563eb') ELSE COALESCE(i.section_color,p.section_color) END AS area_color, COALESCE(a.unit_ids,ARRAY[]::text[]) AS assigned_unit_ids,
        CASE WHEN i.column_id<>'erledigt' THEN COALESCE(a.units,0) END AS active_direct_units,
        CASE WHEN i.column_id<>'erledigt' THEN COALESCE(i.manual_personnel,a.persons,0) END AS active_direct_personnel,
        COALESCE(h.unit_ids,ARRAY[]::text[]) AS ever_unit_ids, COALESCE(h.labels,'{}'::jsonb) AS ever_unit_labels,
        CASE WHEN i.column_id='erledigt' THEN COALESCE(h.unit_ids,ARRAY[]::text[]) END AS closed_direct_unit_ids,
        CASE WHEN i.column_id='erledigt' THEN COALESCE(cardinality(h.unit_ids),0) END AS closed_direct_units
      FROM selected i LEFT JOIN public.incidents p ON p.scenario_id=i.scenario_id AND p.id=i.area_card_id
      LEFT JOIN public.incident_history initial ON initial.incident_id=i.id AND initial.revision=0
      LEFT JOIN active_assignments a ON a.incident_id=i.id
      LEFT JOIN assignment_history h ON h.incident_id=i.id
    ), children AS (
      SELECT area_card_id,sum(active_direct_units) AS units,sum(active_direct_personnel) AS persons
      FROM direct WHERE area_card_id IS NOT NULL AND column_id<>'erledigt' GROUP BY area_card_id
    ), closed_members AS (
      SELECT id AS section_id,closed_personnel,closed_direct_unit_ids FROM direct
        WHERE column_id='erledigt' AND card_kind='section'
      UNION ALL
      SELECT area_card_id,closed_personnel,closed_direct_unit_ids FROM direct
        WHERE column_id='erledigt' AND area_card_id IS NOT NULL
    ), closed_persons AS (
      SELECT section_id,sum(closed_personnel) AS persons FROM closed_members GROUP BY section_id
    ), closed_units AS (
      SELECT m.section_id,count(DISTINCT ids.unit_id) AS units
      FROM closed_members m CROSS JOIN LATERAL unnest(m.closed_direct_unit_ids) AS ids(unit_id) GROUP BY m.section_id
    )
    SELECT ${columns(incidentColumns,"i")},i.creator_label,i.area_color,i.assigned_unit_ids,i.active_direct_units,i.active_direct_personnel,i.ever_unit_ids,i.ever_unit_labels,i.closed_direct_unit_ids,i.closed_direct_units,CASE WHEN i.card_kind='section' AND i.column_id<>'erledigt' THEN i.active_direct_units+COALESCE(ch.units,0) END AS active_section_units,
      CASE WHEN i.card_kind='section' AND i.column_id<>'erledigt' THEN i.active_direct_personnel+COALESCE(ch.persons,0) END AS active_section_personnel,
      CASE WHEN i.card_kind='section' AND i.column_id='erledigt' THEN COALESCE(cu.units,0) END AS closed_section_units,
      CASE WHEN i.card_kind='section' AND i.column_id='erledigt' THEN cp.persons END AS closed_section_personnel
    FROM direct i JOIN public.board_columns c ON c.id=i.column_id LEFT JOIN children ch ON ch.area_card_id=i.id
    LEFT JOIN closed_persons cp ON cp.section_id=i.id LEFT JOIN closed_units cu ON cu.section_id=i.id
    WHERE ($3::uuid IS NULL OR i.id=$3)
    ORDER BY c.sort_order,i.sort_order,i.human_id`,[scenarioId,includeArchived,incidentId])).rows.map(row=>{
      const result=rowValue(row);
      for(const field of ["active_direct_units","active_direct_personnel","active_section_units","active_section_personnel","closed_direct_units","closed_section_units","closed_section_personnel"]){
        if(result[field]!==null){
          result[field]=Number(result[field]);
          if(!Number.isSafeInteger(result[field]))throw fail("Ressourcensumme zu groß",503);
        }
      }
      return result;
    }));
  }
  async function history({scenarioId,id}){
    text(scenarioId,"Ereignis-ID",{max:200});checkId(id);
    return transaction(async client=>{
      const r=await client.query("SELECT h.incident_id,h.revision,h.action,h.recorded_at,h.actor_id,h.actor_label,h.snapshot FROM public.incident_history h JOIN public.incidents i ON i.id=h.incident_id WHERE i.scenario_id=$1 AND i.id=$2 ORDER BY h.revision",[scenarioId,id]);
      if(!r.rowCount)throw fail("Einsatzstellenhistorie nicht gefunden",404);
      return r.rows.map(row=>({...row,revision:Number(row.revision)}));
    });
  }
  return Object.freeze({create,get,revise,findByMapLink,move,list,removedMapLinks,history,archive,purge});
}
