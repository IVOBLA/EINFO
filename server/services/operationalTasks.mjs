import {operationalClosed} from "./operationalDemo.mjs";
import {operationalActorId} from "../utils/operationalActorId.mjs";
// AP4 normalized role-scoped task repository. HTTP authorization,
// ETB integration and the board adapter still
// require one atomic cutover. No writes to legacy files here.
import {columns,taskColumns,taskHistoryColumns} from "./operationalRepository.mjs";
import {isDeepStrictEqual} from "node:util";
import {completeProtocolActionsInTransaction} from "./operationalProtocol.mjs";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const statuses=new Set(["Neu","In Bearbeitung","Erledigt"]);
function text(value,label,{optional=false,empty=false,max=1000}={}){
  if(optional&&value==null)return null;
  if(typeof value!=="string"||value.includes("\0")||value.length>max||(!empty&&!value.trim()))throw fail(label+" ungültig");
  return value;
}
function id(value,optional=false){
  if(optional&&value==null)return null;
  if(typeof value!=="string"||!uuid.test(value))throw fail("Datensatz-ID ungültig");
  return value;
}
function json(value){
  if(value===null||typeof value==="boolean"||typeof value==="string"||typeof value==="number"&&Number.isFinite(value))return value;
  if(Array.isArray(value))return value.map(json);
  if(value&&Object.getPrototypeOf(value)===Object.prototype)return Object.fromEntries(Object.keys(value).sort().map(k=>[k,json(value[k])]));
  throw fail("Aufgabenmetadaten ungültig");
}
function normalize(input){
  if(!input||typeof input!=="object"||!statuses.has(input.status))throw fail("Aufgabenstatus ungültig");
  if(!Array.isArray(input.protocolIds)||input.protocolIds.length>500)throw fail("Meldungsbezüge ungültig");
  const protocolIds=[...new Set(input.protocolIds.map(v=>id(v)))].sort();
  let dueAt=null;
  if(input.dueAt!=null){
    if(typeof input.dueAt!=="string"||!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d\d:\d\d)$/.test(input.dueAt)||!Number.isFinite(Date.parse(input.dueAt)))throw fail("Frist ungültig");
    dueAt=new Date(input.dueAt).toISOString();
  }
  const details=json(input.details??{});
  if(!details||Array.isArray(details)||typeof details!=="object"||JSON.stringify(details).length>500000)throw fail("Aufgabenmetadaten ungültig");
  return {role_label:text(input.roleLabel,"Rollenbezeichnung"),title:text(input.title,"Titel"),
    description:text(input.description??"","Beschreibung",{empty:true,max:128000}),status:input.status,
    responsible_id:text(input.responsibleId,"Verantwortliche ID",{optional:true,max:200}),
    responsible_label:text(input.responsibleLabel,"Verantwortlich",{optional:true}),
    priority:text(input.priority,"Priorität",{optional:true,max:100}),due_at:dueAt,
    protocol_id:id(input.originProtocolId,true),incident_id:id(input.incidentId,true),details,protocol_ids:protocolIds};
}
const fields=d=>[d.role_label,d.title,d.description,d.status,d.responsible_id,d.responsible_label,d.priority,d.due_at,d.protocol_id,d.incident_id,JSON.stringify(d.details)];
const actorInfo=a=>[text(operationalActorId(a?.id),"Benutzer-ID",{max:200}),text(a?.label,"Benutzername",{max:200})];
function rowValue(row){
  const order=Number(row.sort_order);
  if(!Number.isSafeInteger(order))throw fail("Aufgabenposition ungültig",503);
  return {...row,sort_order:order,revision:Number(row.revision),due_at:row.due_at==null?null:new Date(row.due_at).toISOString()};
}
async function snapshot(client,scenarioId,roleId,taskId){
  const r=await client.query(`SELECT ${columns(taskColumns,"t")},ARRAY(SELECT l.protocol_id FROM public.task_protocol_links l
    WHERE l.scenario_id=t.scenario_id AND l.task_id=t.id ORDER BY l.protocol_id) AS protocol_ids
    FROM public.tasks t WHERE scenario_id=$1 AND role_id=$2 AND id=$3`,[scenarioId,roleId,taskId]);
  if(!r.rowCount)throw fail("Aufgabe nicht gefunden",404);
  return rowValue(r.rows[0]);
}
async function replaceLinks(client,scope,taskId,protocolIds){
  await client.query("DELETE FROM public.task_protocol_links WHERE scenario_id=$1 AND task_id=$2",[scope,taskId]);
  if(protocolIds.length)await client.query("INSERT INTO public.task_protocol_links(scenario_id,task_id,protocol_id) SELECT $1,$2,p FROM unnest($3::uuid[]) p",[scope,taskId,protocolIds]);
}
async function record(client,row,actor,action){
  await client.query(`INSERT INTO public.task_history(task_id,revision,action,actor_id,actor_label,snapshot)
    VALUES($1,$2,$3,$4,$5,$6::jsonb)`,[row.id,row.revision,action,...actor,JSON.stringify(row)]);
}
// Serialize all task mutations for one role board, including allocation
// of a position when a new task is inserted or moves between columns.
export async function lockOperationalTaskBoard(client,scope,role){
  await client.query("SELECT pg_advisory_xact_lock(71361,hashtext($1))",[JSON.stringify([scope,role])]);
}
export async function lockOperationalTaskBoards(client,scope,roles){
  if(!roles.length)return;
  // PostgreSQL evaluates this volatile lock expression in ordinal order.
  // Keys match the single-role path exactly, preserving the global order.
  await client.query(`SELECT pg_advisory_xact_lock(71361,hashtext(lock_key))
    FROM unnest($1::text[]) WITH ORDINALITY AS locks(lock_key,ordinal) ORDER BY ordinal`,
    [[...new Set(roles)].sort().map(role=>JSON.stringify([scope,role]))]);
}
async function edgePosition(client,scope,role,status,front){
  const expression=front?"COALESCE(MIN(sort_order),1)-1":"COALESCE(MAX(sort_order),-1)+1";
  const row=(await client.query(`SELECT ${expression} AS position FROM public.tasks
    WHERE scenario_id=$1 AND role_id=$2 AND status=$3 AND deleted_at IS NULL`,[scope,role,status])).rows[0];
  const position=Number(row.position);
  if(!Number.isSafeInteger(position))throw fail("Aufgabenposition erschöpft",503);
  return position;
}
export function createOperationalTasks({scenarios,transaction}){
  if(typeof scenarios?.withOperational!=="function"||typeof transaction!=="function")throw new TypeError("Core lifecycle/transaction required");
  // Vorgabe 07.12.2026: Aufgaben anlegen, bearbeiten, verschieben, löschen und
  // Anhänge pflegen ist immer möglich – auch nach Stabsende (Modus "board", wie
  // Einsatzboard). Nur die Übernahme aus Meldungen (ensureFromProtocol*,
  // linkFromProtocol) bleibt an das offene Geschäftsbuch gebunden ("operational").
  async function create({scope,taskId,roleId,input,actor}){
    id(taskId);text(roleId,"Rollen-ID",{max:200});
    const d=normalize(input),by=actorInfo(actor);
    if(d.details.meta&&Object.hasOwn(d.details.meta,"fixedProtocolNrs"))delete d.details.meta.fixedProtocolNrs;
    return scenarios.withBoard(scope,async({client,scenario})=>{
      await lockOperationalTaskBoard(client,scope.id,roleId);
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,71361))",[taskId]);
      const old=(await client.query("SELECT scenario_id,role_id FROM public.tasks WHERE id=$1",[taskId])).rows[0];
      if(old){
        if(old.scenario_id!==scope.id||old.role_id!==roleId)throw fail("Aufgaben-ID bereits vergeben",409);
        const initial=(await client.query("SELECT actor_id,snapshot FROM public.task_history WHERE task_id=$1 AND revision=0",[taskId])).rows[0];
        if(!initial)throw fail("Aufgabenhistorie fehlt",503);
        if(initial.actor_id!==by[0])throw fail("Anfrage gehört anderem Benutzer",403);
        if(!Object.keys(d).every(k=>isDeepStrictEqual(d[k],initial.snapshot[k])))throw fail("Abweichende Aufgabendaten",409);
        const task=await snapshot(client,scope.id,roleId,taskId);
        if(task.deleted_at)throw fail("Aufgabe wurde gelöscht",409);
        return {task,replayed:true};
      }
      return insertTask(client,{scope,taskId,roleId,d,by,actor,allowProtocol:!operationalClosed(scenario)});
    });
  }
  async function insertTask(client,{scope,taskId,roleId,d,by,actor,allowProtocol=true}){
    const position=await edgePosition(client,scope.id,roleId,d.status,true);
    await client.query(`INSERT INTO public.tasks(id,scenario_id,role_id,role_label,title,description,status,responsible_id,responsible_label,priority,due_at,protocol_id,incident_id,details,sort_order)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15)`,[taskId,scope.id,roleId,...fields(d),position]);
    await replaceLinks(client,scope.id,taskId,d.protocol_ids);
    if(allowProtocol&&d.status==="Erledigt")await completeProtocolActionsInTransaction(client,{scenarioId:scope.id,
      protocolIds:[d.protocol_id,...d.protocol_ids].filter(Boolean),responsibility:d.responsible_id,actor});
    const task=await snapshot(client,scope.id,roleId,taskId);await record(client,task,by,"create");return {task,replayed:false};
  }
  // Existing protocol side effects may be retried after an uncertain response
  // and may be triggered concurrently by multiple authorized actors. The
  // semantic idempotency key is (workspace, origin message, role), not the
  // generated task UUID. Manual independent task commands remain distinct.
  async function ensureFromProtocol({scope,taskId,roleId,input,actor}){
    id(taskId);text(roleId,"Rollen-ID",{max:200});
    const d=normalize(input),by=actorInfo(actor);
    if(d.details.meta&&Object.hasOwn(d.details.meta,"fixedProtocolNrs"))delete d.details.meta.fixedProtocolNrs;
    if(!d.protocol_id||d.responsible_id!==roleId)throw fail("Meldungsbezug und verantwortliche Rolle erforderlich");
    return scenarios.withOperational(scope,async({client})=>{
      await lockOperationalTaskBoard(client,scope.id,roleId);
      const existing=(await client.query(`SELECT id FROM public.tasks
        WHERE scenario_id=$1 AND role_id=$2 AND protocol_id=$3 AND responsible_id=$2 AND deleted_at IS NULL
        ORDER BY created_at,id LIMIT 1`,[scope.id,roleId,d.protocol_id])).rows[0];
      if(existing)return {task:await snapshot(client,scope.id,roleId,existing.id),replayed:true};
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,71361))",[taskId]);
      if((await client.query("SELECT 1 FROM public.tasks WHERE id=$1",[taskId])).rowCount)throw fail("Aufgaben-ID bereits vergeben",409);
      return insertTask(client,{scope,taskId,roleId,d,by,actor});
    });
  }
  // A single Meldestelle message may create tasks for several roles. This
  // batch preserves the semantic idempotency key and one history row per
  // new task, without one SELECT/INSERT/snapshot sequence per board.
  async function ensureFromProtocolBatch({scope,actor,tasks}){
    if(!Array.isArray(tasks)||tasks.length>100)throw fail("Aufgabenbatch ungültig");
    if(!tasks.length)return [];
    const by=actorInfo(actor),commands=tasks.map(({taskId,roleId,input})=>{
      id(taskId);text(roleId,"Rollen-ID",{max:200});
      const d=normalize(input);
      if(d.details.meta&&Object.hasOwn(d.details.meta,"fixedProtocolNrs"))delete d.details.meta.fixedProtocolNrs;
      if(!d.protocol_id||d.responsible_id!==roleId||d.status!=="Neu"||d.protocol_ids.length)throw fail("Meldungsaufgabenbatch ungültig");
      return {id:taskId,role_id:roleId,...d};
    });
    const roles=commands.map(c=>c.role_id).sort(),origin=commands[0].protocol_id;
    if(new Set(roles).size!==roles.length||new Set(commands.map(c=>c.id)).size!==commands.length||
      commands.some(c=>c.protocol_id!==origin))throw fail("Aufgabenbatch muss eindeutige Rollen und dieselbe Meldung haben");
    return scenarios.withOperational(scope,async({client})=>{
      // Same globally sorted role-board lock order as the atomic domain.
      await lockOperationalTaskBoards(client,scope.id,roles);
      const existing=(await client.query(`SELECT DISTINCT ON(role_id) role_id,id FROM public.tasks
        WHERE scenario_id=$1 AND role_id=ANY($2::text[]) AND protocol_id=$3 AND responsible_id=role_id AND deleted_at IS NULL
        ORDER BY role_id,created_at,id`,[scope.id,roles,origin])).rows;
      const byRole=new Map(existing.map(row=>[row.role_id,row.id]));
      const missing=commands.filter(c=>!byRole.has(c.role_id));
      if(missing.length){
        const ids=missing.map(c=>c.id).sort();
        // Advisory lock IDs exactly as the existing single-task path; take
        // every lock before checking collisions and inserting the set.
        await client.query(`SELECT pg_advisory_xact_lock(hashtextextended(lock_key,71361))
          FROM unnest($1::text[]) WITH ORDINALITY AS locks(lock_key,ordinal) ORDER BY ordinal`,[ids]);
        if((await client.query("SELECT id FROM public.tasks WHERE id=ANY($1::uuid[])",[ids])).rowCount)
          throw fail("Aufgaben-ID bereits vergeben",409);
        await client.query(`INSERT INTO public.tasks(id,scenario_id,role_id,role_label,title,description,status,responsible_id,responsible_label,priority,due_at,protocol_id,incident_id,details,sort_order)
          SELECT c.id,$1,c.role_id,c.role_label,c.title,c.description,c.status,c.responsible_id,c.responsible_label,c.priority,c.due_at,c.protocol_id,c.incident_id,c.details,COALESCE(positions.minimum,1)-1
          FROM jsonb_to_recordset($2::jsonb) AS c(id uuid,role_id text,role_label text,title text,description text,status text,responsible_id text,responsible_label text,priority text,due_at timestamptz,protocol_id uuid,incident_id uuid,details jsonb)
          LEFT JOIN (SELECT role_id,MIN(sort_order) AS minimum FROM public.tasks
            WHERE scenario_id=$1 AND role_id=ANY($3::text[]) AND status='Neu' AND deleted_at IS NULL GROUP BY role_id) positions USING(role_id)`,
          [scope.id,JSON.stringify(missing),missing.map(c=>c.role_id)]);
        for(const c of missing)byRole.set(c.role_id,c.id);
      }
      const result=(await client.query(`SELECT ${columns(taskColumns,"t")},ARRAY(SELECT l.protocol_id FROM public.task_protocol_links l
        WHERE l.scenario_id=t.scenario_id AND l.task_id=t.id ORDER BY l.protocol_id) AS protocol_ids
        FROM public.tasks t WHERE scenario_id=$1 AND id=ANY($2::uuid[])`,[scope.id,[...byRole.values()]])).rows.map(rowValue);
      const byId=new Map(result.map(row=>[row.id,row]));
      const created=new Set(missing.map(c=>c.id));
      if(result.length!==commands.length||commands.some(c=>byId.get(byRole.get(c.role_id))?.role_id!==c.role_id))throw fail("Aufgabenbatch unvollständig",503);
      if(created.size)await client.query(`INSERT INTO public.task_history(task_id,revision,action,actor_id,actor_label,snapshot)
        SELECT (snapshot->>'id')::uuid,(snapshot->>'revision')::bigint,'create',$1,$2,snapshot FROM jsonb_array_elements($3::jsonb) AS entries(snapshot)`,
        [...by,JSON.stringify(result.filter(row=>created.has(row.id)))]);
      return commands.map(c=>({task:byId.get(byRole.get(c.role_id)),replayed:!created.has(byRole.get(c.role_id))}));
    });
  }
  // Checklist commands use the same immutable clientId in initial task history.
  // Removed tasks are still receipts: a manual retry may never resurrect them.
  async function createChecklistBatch({scope,actor,tasks}){
    if(actor?.id!=="system:checklist"||!Array.isArray(tasks)||tasks.length>18000)throw fail("Checklistenbatch ungültig");
    if(!tasks.length)return 0;
    const by=actorInfo(actor),commands=tasks.map(({taskId,roleId,input},position)=>{
      id(taskId);text(roleId,"Rollen-ID",{max:200});const d=normalize(input);
      if(d.status!=="Neu"||d.responsible_id!==roleId||d.protocol_id||d.protocol_ids.length||!d.details.meta?.checklist||
        typeof d.details.clientId!=="string"||!d.details.clientId.startsWith("checklist:")||d.details.clientId.length>80)
        throw fail("Checklistenaufgabe ungültig");
      return {id:taskId,role_id:roleId,position,...d};
    });
    const keys=commands.map(c=>c.details.clientId);
    if(new Set(keys).size!==keys.length)throw fail("Doppelte Checklistenaufgabe");
    const roles=[...new Set(commands.map(c=>c.role_id))].sort();
    return scenarios.withActive(scope,async({client})=>{
      await lockOperationalTaskBoards(client,scope.id,roles);
      const existing=(await client.query(`SELECT h.snapshot->'details'->>'clientId' AS client_id,h.actor_id
        FROM public.tasks t JOIN public.task_history h ON h.task_id=t.id AND h.revision=0
        WHERE t.scenario_id=$1 AND t.role_id=ANY($2::text[]) AND h.snapshot->'details'->>'clientId'=ANY($3::text[])`,[scope.id,roles,keys])).rows;
      if(existing.some(row=>row.actor_id!==by[0]))throw fail("Checklisten-Auftrags-ID bereits belegt",409);
      const found=new Set(existing.map(row=>row.client_id));
      const missing=commands.filter(c=>!found.has(c.details.clientId));
      if(!missing.length)return 0;
      const ids=missing.map(c=>c.id).sort();
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended(lock_key,71361))
        FROM unnest($1::text[]) WITH ORDINALITY AS locks(lock_key,ordinal) ORDER BY ordinal`,[ids]);
      await client.query(`INSERT INTO public.tasks(id,scenario_id,role_id,role_label,title,description,status,responsible_id,responsible_label,priority,due_at,protocol_id,incident_id,details,sort_order)
        SELECT c.id,$1,c.role_id,c.role_label,c.title,c.description,c.status,c.responsible_id,c.responsible_label,c.priority,c.due_at,c.protocol_id,c.incident_id,c.details,
          COALESCE(positions.minimum,1)-COUNT(*) OVER(PARTITION BY c.role_id)+ROW_NUMBER() OVER(PARTITION BY c.role_id ORDER BY c.position)-1
        FROM jsonb_to_recordset($2::jsonb) AS c(id uuid,role_id text,role_label text,title text,description text,status text,responsible_id text,responsible_label text,priority text,due_at timestamptz,protocol_id uuid,incident_id uuid,details jsonb,position integer)
        LEFT JOIN (SELECT role_id,MIN(sort_order) AS minimum FROM public.tasks
          WHERE scenario_id=$1 AND role_id=ANY($3::text[]) AND status='Neu' AND deleted_at IS NULL GROUP BY role_id) positions USING(role_id)`,
        [scope.id,JSON.stringify(missing),roles]);
      const rows=(await client.query(`SELECT ${columns(taskColumns,"t")},ARRAY[]::uuid[] AS protocol_ids
        FROM public.tasks t WHERE scenario_id=$1 AND id=ANY($2::uuid[])`,[scope.id,ids])).rows.map(rowValue);
      if(rows.length!==missing.length)throw fail("Checklistenbatch unvollständig",503);
      await client.query(`INSERT INTO public.task_history(task_id,revision,action,actor_id,actor_label,snapshot)
        SELECT (snapshot->>'id')::uuid,(snapshot->>'revision')::bigint,'create',$1,$2,snapshot FROM jsonb_array_elements($3::jsonb) AS entries(snapshot)`,
        [...by,JSON.stringify(rows)]);
      return rows.length;
    });
  }
  async function exists({scope,taskId,roleId}){
    id(taskId);text(roleId,"Rollen-ID",{max:200});
    return scenarios.withBoard(scope,async({client,scenario})=>{
      await lockOperationalTaskBoard(client,scope.id,roleId);
      return (await client.query("SELECT 1 FROM public.tasks WHERE scenario_id=$1 AND role_id=$2 AND id=$3 AND deleted_at IS NULL",[scope.id,roleId,taskId])).rowCount>0;
    });
  }
  async function get({scope,taskId,roleId}){
    id(taskId);text(roleId,"Rollen-ID",{max:200});
    return scenarios.withBoard(scope,async({client,scenario})=>{
      await lockOperationalTaskBoard(client,scope.id,roleId);
      const row=await snapshot(client,scope.id,roleId,taskId);
      if(row.deleted_at)throw fail("Aufgabe nicht gefunden",404);
      return row;
    });
  }
  async function linkFromProtocol({scope,taskId,roleId,protocolId,actor}){
    id(taskId);id(protocolId);text(roleId,"Rollen-ID",{max:200});const by=actorInfo(actor);
    return scenarios.withOperational(scope,async({client})=>{
      await lockOperationalTaskBoard(client,scope.id,roleId);
      const row=await snapshot(client,scope.id,roleId,taskId);
      if(row.deleted_at)throw fail("Aufgabe nicht gefunden",404);
      const protocol=(await client.query("SELECT gz FROM public.protocol_entries WHERE scenario_id=$1 AND id=$2",[scope.id,protocolId])).rows[0];
      if(!protocol)throw fail("Meldung nicht gefunden",404);
      const nr=String(protocol.gz);
      const oldFixed=Array.isArray(row.details?.meta?.fixedProtocolNrs)?row.details.meta.fixedProtocolNrs.map(String):[];
      const fixed=[...new Set([...oldFixed,nr])];
      if(row.protocol_ids.includes(protocolId)&&oldFixed.includes(nr))return row;
      if(row.revision>=Number.MAX_SAFE_INTEGER)throw fail("Aufgabenrevision erschöpft",503);
      await client.query("INSERT INTO public.task_protocol_links(scenario_id,task_id,protocol_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",[scope.id,taskId,protocolId]);
      const details={...row.details,meta:{...row.details?.meta,fixedProtocolNrs:fixed}};
      await client.query("UPDATE public.tasks SET details=$4::jsonb,revision=revision+1,changed_at=clock_timestamp() WHERE scenario_id=$1 AND role_id=$2 AND id=$3",[scope.id,roleId,taskId,JSON.stringify(details)]);
      const updated=await snapshot(client,scope.id,roleId,taskId);
      await record(client,updated,by,"link-protocol");
      return updated;
    });
  }
  async function change({scope,taskId,roleId,expectedRevision,input,actor},remove=false){
    id(taskId);text(roleId,"Rollen-ID",{max:200});
    if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0||expectedRevision>=Number.MAX_SAFE_INTEGER)throw fail("Aufgabenrevision ungültig");
    const d=remove?null:normalize(input),by=actorInfo(actor);
    return scenarios.withBoard(scope,async({client,scenario})=>{
      await lockOperationalTaskBoard(client,scope.id,roleId);
      const old=(await client.query("SELECT revision,status,sort_order,protocol_id,details FROM public.tasks WHERE scenario_id=$1 AND role_id=$2 AND id=$3 AND deleted_at IS NULL FOR UPDATE",[scope.id,roleId,taskId])).rows[0];
      if(!old)throw fail("Aufgabe nicht gefunden",404);
      if(Number(old.revision)!==expectedRevision)throw fail("Aufgabe wurde bereits geändert",409);
      if(remove)await client.query("UPDATE public.tasks SET deleted_at=clock_timestamp(),changed_at=clock_timestamp(),revision=revision+1 WHERE scenario_id=$1 AND role_id=$2 AND id=$3",[scope.id,roleId,taskId]);
      else{
        // Origin and system-fixed links must survive even a complete
        // replacement of the editable link list or metadata. Resolve the
        // protected GZs inside the same role-board transaction.
        d.protocol_id=old.protocol_id;
        const fixed=Array.isArray(old.details?.meta?.fixedProtocolNrs)?old.details.meta.fixedProtocolNrs.map(String):[];
        const meta={...d.details.meta};
        delete meta.fixedProtocolNrs;
        if(fixed.length){
          const locked=(await client.query("SELECT id FROM public.protocol_entries WHERE scenario_id=$1 AND gz=ANY($2::bigint[])",[scope.id,fixed])).rows;
          if(locked.length!==new Set(fixed).size)throw fail("Fester Meldungsbezug fehlt",503);
          d.protocol_ids=[...new Set([...d.protocol_ids,...locked.map(p=>p.id)])].sort();
          meta.fixedProtocolNrs=fixed;
        }
        if(Object.hasOwn(d.details,"meta")||fixed.length)d.details={...d.details,meta};
        const position=old.status===d.status?old.sort_order:await edgePosition(client,scope.id,roleId,d.status,false);
        await client.query(`UPDATE public.tasks SET role_label=$4,title=$5,description=$6,status=$7,responsible_id=$8,responsible_label=$9,priority=$10,due_at=$11,protocol_id=$12,incident_id=$13,details=$14::jsonb,sort_order=$15,changed_at=clock_timestamp(),revision=revision+1
          WHERE scenario_id=$1 AND role_id=$2 AND id=$3`,[scope.id,roleId,taskId,...fields(d),position]);
        await replaceLinks(client,scope.id,taskId,d.protocol_ids);
        if(!operationalClosed(scenario)&&d.status==="Erledigt")await completeProtocolActionsInTransaction(client,{scenarioId:scope.id,
          protocolIds:[d.protocol_id,...d.protocol_ids].filter(Boolean),responsibility:d.responsible_id,actor});
      }
      const task=await snapshot(client,scope.id,roleId,taskId);
      await record(client,task,by,remove?"delete":old.status===d.status?"update":"status");
      return task;
    });
  }
  async function reorder({scope,taskId,roleId,expectedRevision,toStatus,beforeId=null,actor}){
    id(taskId);id(beforeId,true);text(roleId,"Rollen-ID",{max:200});
    if(!statuses.has(toStatus)||beforeId===taskId||!Number.isSafeInteger(expectedRevision)||expectedRevision<0||expectedRevision>=Number.MAX_SAFE_INTEGER)
      throw fail("Aufgabenreihenfolge ungültig");
    const by=actorInfo(actor);
    return scenarios.withBoard(scope,async({client,scenario})=>{
      await lockOperationalTaskBoard(client,scope.id,roleId);
      const old=(await client.query("SELECT revision FROM public.tasks WHERE scenario_id=$1 AND role_id=$2 AND id=$3 AND deleted_at IS NULL FOR UPDATE",[scope.id,roleId,taskId])).rows[0];
      if(!old)throw fail("Aufgabe nicht gefunden",404);
      if(Number(old.revision)!==expectedRevision)throw fail("Aufgabe wurde bereits geändert",409);
      const ids=(await client.query(`SELECT id FROM public.tasks WHERE scenario_id=$1 AND role_id=$2 AND status=$3 AND deleted_at IS NULL AND id<>$4
        ORDER BY sort_order,id`,[scope.id,roleId,toStatus,taskId])).rows.map(row=>row.id);
      const at=beforeId===null?ids.length:ids.indexOf(beforeId);
      if(at<0)throw fail("Zielposition wurde bereits geändert",409);
      ids.splice(at,0,taskId);
      // Write the moved card and only the other cards whose positions changed.
      // Other cards retain their revisions and timestamps.
      await client.query(`UPDATE public.tasks t
        SET sort_order=ordered.position-1,
            status=CASE WHEN t.id=$4 THEN $5 ELSE t.status END,
            revision=CASE WHEN t.id=$4 THEN t.revision+1 ELSE t.revision END,
            changed_at=CASE WHEN t.id=$4 THEN clock_timestamp() ELSE t.changed_at END
        FROM unnest($3::uuid[]) WITH ORDINALITY AS ordered(id,position)
        WHERE t.scenario_id=$1 AND t.role_id=$2 AND t.id=ordered.id
          AND (t.id=$4 OR t.sort_order IS DISTINCT FROM ordered.position-1)`,[scope.id,roleId,ids,taskId,toStatus]);
      const task=await snapshot(client,scope.id,roleId,taskId);
      if(!operationalClosed(scenario)&&toStatus==="Erledigt")await completeProtocolActionsInTransaction(client,{scenarioId:scope.id,protocolIds:[task.protocol_id,...task.protocol_ids].filter(Boolean),responsibility:task.responsible_id,actor});
      await record(client,{...task,before_id:beforeId},by,"reorder");
      return task;
    });
  }
  async function listByRoles({scenarioId,roleIds,taskId=null}){
    id(taskId,true);
    text(scenarioId,"Ereignis-ID",{max:200});
    if(!Array.isArray(roleIds)||roleIds.length>200)throw fail("Rollen-IDs ungültig");
    const roles=[...new Set(roleIds.map(role=>text(role,"Rollen-ID",{max:200})))].sort();
    if(!roles.length)return [];
    return transaction(async client=>(await client.query(`SELECT ${columns(taskColumns,"t")},i.title AS incident_title,
      origin.gz AS origin_gz,creator.actor_label AS creator_label,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id',p.id,'gz',p.gz,'title',p.details->>'betreff',
        'information',p.content,'infoTyp',p.message_type,'eventAt',p.event_at,'anvon',p.sender) ORDER BY p.gz)
        FROM public.task_protocol_links l JOIN public.protocol_entries p ON p.scenario_id=l.scenario_id AND p.id=l.protocol_id
        WHERE l.scenario_id=t.scenario_id AND l.task_id=t.id),'[]') AS linked_protocols
      FROM public.tasks t
      LEFT JOIN public.incidents i ON i.scenario_id=t.scenario_id AND i.id=t.incident_id
      LEFT JOIN public.protocol_entries origin ON origin.scenario_id=t.scenario_id AND origin.id=t.protocol_id
      LEFT JOIN public.task_history creator ON creator.task_id=t.id AND creator.revision=0
      WHERE t.scenario_id=$1 AND t.role_id=ANY($2::text[]) AND t.deleted_at IS NULL AND ($3::uuid IS NULL OR t.id=$3)
      ORDER BY t.role_id,CASE t.status WHEN 'Neu' THEN 0 WHEN 'In Bearbeitung' THEN 1 WHEN 'Erledigt' THEN 2 ELSE 3 END,t.sort_order,t.id`,[scenarioId,roles,taskId])).rows.map(row=>rowValue({...row,protocol_ids:row.linked_protocols.map(p=>p.id).sort()})));
  }
  async function list({scenarioId,roleId}){
    return listByRoles({scenarioId,roleIds:[roleId]});
  }
  async function findByClientId({scope,roleId,clientId,actor}){
    text(roleId,"Rollen-ID",{max:200});text(clientId,"Client-ID",{max:80});
    const by=actorInfo(actor);
    return scenarios.withBoard(scope,async({client,scenario})=>{
      await lockOperationalTaskBoard(client,scope.id,roleId);
      const row=(await client.query(`SELECT t.id,t.deleted_at,h.actor_id FROM public.tasks t
        JOIN public.task_history h ON h.task_id=t.id AND h.revision=0
        WHERE t.scenario_id=$1 AND t.role_id=$2 AND h.snapshot->'details'->>'clientId'=$3
        ORDER BY t.created_at,t.id LIMIT 1`,[scope.id,roleId,clientId])).rows[0];
      if(!row)return null;
      if(row.actor_id!==by[0])throw fail("Anfrage gehört anderem Benutzer",403);
      if(row.deleted_at)throw fail("Aufgabe wurde gelöscht",409);
      return row.id;
    });
  }
  async function history({scenarioId,roleId,taskId}){
    text(scenarioId,"Ereignis-ID",{max:200});text(roleId,"Rollen-ID",{max:200});id(taskId);
    return transaction(async client=>{
      const r=await client.query(`SELECT ${columns(taskHistoryColumns,"h")} FROM public.task_history h JOIN public.tasks t ON t.id=h.task_id WHERE t.scenario_id=$1 AND t.role_id=$2 AND t.id=$3 ORDER BY h.revision`,[scenarioId,roleId,taskId]);
      if(!r.rowCount)throw fail("Aufgabenhistorie nicht gefunden",404);
      return r.rows.map(row=>({...row,revision:Number(row.revision)}));
    });
  }
  return Object.freeze({create,ensureFromProtocol,ensureFromProtocolBatch,createChecklistBatch,get,exists,findByClientId,linkFromProtocol,revise:args=>change(args),remove:args=>change(args,true),list,listByRoles,history,reorder});
}
