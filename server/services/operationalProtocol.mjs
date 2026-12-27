import {lockProtocolEntry} from "./operationalProtocolLocks.mjs";
import {operationalActorId} from "../utils/operationalActorId.mjs";
// AP4 persistence boundary for normalized, authorized protocol commands.
// Existing HTTP contracts, duplicate confirmation, role checks, task effects,
// print and mail integration must all be migrated before wiring these methods.
// Core is the only storage backend here; CSV will be a projection of history.
import {columns,protocolPrintColumns,prepared} from "./operationalRepository.mjs";
import {createHash,randomUUID} from "node:crypto";
import {sanitizeClientRequestId,normalizeText,normalizeAnvonForCompare,getDuplicateWindowMinutes} from "../utils/protocolDuplicates.mjs";
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function str(value,label,{optional=false,max=128000}={}){
  if(optional&&value==null)return null;
  if(typeof value!=="string"||value.length>max||value.includes("\0")||(!optional&&!value.trim()))throw fail(label+" ungültig");
  return value;
}
function date(value,label,optional=false){
  if(optional&&value==null)return null;
  if(!(value instanceof Date)&&!(typeof value==="string"&&/^\d{4}-\d{2}-\d{2}T/.test(value)&&/(?:Z|[+-]\d{2}:\d{2})$/.test(value)))throw fail(label+" ungültig");
  const d=new Date(value);if(!Number.isFinite(d.getTime()))throw fail(label+" ungültig");return d.toISOString();
}
function actorValues(actor){return [str(operationalActorId(actor?.id),"Benutzer-ID",{max:200}),str(actor?.label,"Benutzername",{max:200})];}
function json(value){
  // Normalized plain JSON only; stable across request property ordering.
  if(value===null||typeof value==="boolean"||typeof value==="string"||typeof value==="number"&&Number.isFinite(value))return value;
  if(Array.isArray(value))return value.map(json);
  if(value&&Object.getPrototypeOf(value)===Object.prototype){
    return Object.fromEntries(Object.keys(value).sort().map(k=>[k,json(value[k])]));
  }
  throw fail("Ungültige JSON-Metadaten");
}
function normalize(input){
  if(!input||typeof input!=="object")throw fail("Meldung ungültig");
  if(!["ein","aus","intern","both"].includes(input.direction))throw fail("Meldungsrichtung ungültig");
  if(input.incidentId!=null&&!uuid.test(input.incidentId))throw fail("Einsatz-ID ungültig");
  if(!Array.isArray(input.actions)||input.actions.length>200||!Array.isArray(input.recipients)||input.recipients.length>200)throw fail("Maßnahmen oder Empfänger ungültig");
  const details=json(input.details??{});
  if(!details||Array.isArray(details)||typeof details!=="object"||JSON.stringify(details).length>500000)throw fail("Meldungsmetadaten ungültig");
  const recipients=input.recipients.map(r=>({
    id:str(r?.id,"Empfänger-ID",{max:200}),label:str(r?.label,"Empfänger",{max:200}),
    acknowledgedAt:date(r?.acknowledgedAt,"Empfangszeit",true),
  }));
  if(new Set(recipients.map(r=>r.id)).size!==recipients.length)throw fail("Doppelte Empfänger");
  const actions=input.actions.map(a=>({
    action:str(a?.action,"Maßnahme",{optional:true,max:8000})??"",
    responsibility:str(a?.responsibility,"Verantwortung",{optional:true,max:200}),
    status:str(a?.status,"Maßnahmenstatus",{optional:true,max:200}),
  }));
  return {eventAt:date(input.eventAt,"Meldungszeit"),direction:input.direction,
    channel:str(input.channel,"Kanal",{optional:true,max:200}),messageType:str(input.messageType,"Meldungstyp",{optional:true,max:200}),
    sender:str(input.sender,"Absender",{max:500,optional:input.direction==="intern"})??"",content:str(input.content,"Information"),
    responsibility:str(input.responsibility,"Verantwortung",{optional:true,max:200}),status:str(input.status,"Status",{max:200}),
    acknowledgedAt:date(input.acknowledgedAt,"Empfangszeit",true),completedAt:date(input.completedAt,"Erledigungszeit",true),
    incidentId:input.incidentId??null,details,actions,recipients};
}
const contentFingerprint=d=>JSON.stringify([
  d.direction,normalizeAnvonForCompare(d.sender),normalizeText(d.messageType),normalizeText(d.content)
]);
const fields=d=>[d.eventAt,d.direction,d.channel,d.messageType,d.sender,d.content,d.responsibility,d.status,d.acknowledgedAt,d.completedAt,d.incidentId,JSON.stringify(d.details)];
async function insertChildren(client,id,d){
  if(d.actions.length)await client.query(
    `INSERT INTO public.protocol_actions(entry_id,position,action,responsibility,status)
     SELECT $1,(a.ordinality-1)::int,a.value->>'action',a.value->>'responsibility',a.value->>'status'
     FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS a(value,ordinality)`,[id,JSON.stringify(d.actions)]);
  if(d.recipients.length)await client.query(
    `INSERT INTO public.protocol_recipients(entry_id,position,recipient_id,recipient_label,acknowledged_at)
     SELECT $1,(r.ordinality-1)::int,r.value->>'id',r.value->>'label',(r.value->>'acknowledgedAt')::timestamptz
     FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS r(value,ordinality)`,[id,JSON.stringify(d.recipients)]);
}
async function snapshots(client,scenarioId,ids=null,numbers=null){
  // Single SQL statement gives the parent and children from one snapshot.
  const r=await client.query(`SELECT e.id,e.scenario_id,e.gz,e.event_at,e.created_at,e.direction,e.channel,e.message_type,
      e.sender,e.content,e.responsibility,e.status,e.created_by,e.created_by_label,e.acknowledged_at,e.completed_at,e.incident_id,e.revision,e.details,
      EXISTS(SELECT 1 FROM public.protocol_print_history p WHERE p.entry_id=e.id AND p.success AND p.print_mode='bundle') AS has_print,
      COALESCE((SELECT sum(p.page_count) FROM public.protocol_print_history p WHERE p.entry_id=e.id
        AND p.success AND p.print_mode='bundle'),0) AS print_count,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('action',a.action,'responsibility',a.responsibility,'status',a.status) ORDER BY a.position,a.id)
        FROM public.protocol_actions a WHERE a.entry_id=e.id),'[]') AS actions,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id',r.recipient_id,'label',r.recipient_label,'acknowledgedAt',r.acknowledged_at) ORDER BY r.position,r.recipient_id)
        FROM public.protocol_recipients r WHERE r.entry_id=e.id),'[]') AS recipients
    FROM public.protocol_entries e WHERE scenario_id=$1 AND ($2::uuid[] IS NULL OR e.id=ANY($2::uuid[]))
      AND ($3::bigint[] IS NULL OR e.gz=ANY($3::bigint[])) ORDER BY e.gz`,[scenarioId,ids,numbers]);
  return r.rows.map(row=>{
    const printCount=Number(row.print_count);
    if(!Number.isSafeInteger(printCount))throw fail("Druckanzahl zu groß",503);
    return {...row,gz:Number(row.gz),revision:Number(row.revision),print_count:printCount};
  });
}
async function snapshot(client,scenarioId,id){
  const [row]=await snapshots(client,scenarioId,[id]);
  if(!row)throw fail("Meldung nicht gefunden",404);
  return row;
}
async function auditHistory(client,row,actor,action){
  await client.query(`INSERT INTO public.protocol_history(entry_id,revision,action,actor_id,actor_label,snapshot)
    VALUES($1,$2,$3,$4,$5,$6::jsonb)`,[row.id,row.revision,action,...actor,JSON.stringify(Object.fromEntries(Object.entries(row).filter(([key])=>key!=="print_count"&&key!=="has_print")))]);
}
// Task completion must update its linked message measures and the protocol
// history in the same Core transaction. Caller holds the scenario state
// lock, and locks task first, then message IDs in a stable sorted order.
export async function completeProtocolActionsInTransaction(client,{scenarioId,protocolIds,responsibility,actor}){
  if(!responsibility||!protocolIds.length)return;
  const by=actorValues(actor);
  const ids=[...new Set(protocolIds)].sort();
  // Lock all referenced parents in a deterministic order before touching
  // their actions, so overlapping task completions cannot invert lock order.
  const found=await client.query(`SELECT id,revision,details ? 'discarded' AS discarded FROM public.protocol_entries
    WHERE scenario_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR NO KEY UPDATE`,[scenarioId,ids]);
  if(found.rowCount!==ids.length)throw fail("Verknüpfte Meldung nicht gefunden",409);
  // Verworfene Meldungen sind vollständig gesperrt: Die Aufgabe wird erledigt, die Meldung bleibt unverändert.
  const open=found.rows.filter(row=>!row.discarded).map(row=>row.id);
  if(!open.length)return;
  const changed=await client.query(`UPDATE public.protocol_actions SET status='done'
    WHERE entry_id=ANY($1::uuid[]) AND responsibility=$2 AND status IS DISTINCT FROM 'done'
    RETURNING entry_id`,[open,responsibility]);
  const changedIds=[...new Set(changed.rows.map(row=>row.entry_id))];
  if(!changedIds.length)return;
  const changedSet=new Set(changedIds);
  if(found.rows.some(row=>changedSet.has(row.id)&&Number(row.revision)>=Number.MAX_SAFE_INTEGER))
    throw fail("Meldungsrevision erschöpft",503);
  await client.query(`UPDATE public.protocol_entries SET revision=revision+1
    WHERE scenario_id=$1 AND id=ANY($2::uuid[])`,[scenarioId,changedIds]);
  const rows=await snapshots(client,scenarioId,changedIds);
  const history=rows.map(({print_count,has_print,...row})=>row);
  await client.query(`INSERT INTO public.protocol_history(entry_id,revision,action,actor_id,actor_label,snapshot)
    SELECT (h.value->>'id')::uuid,(h.value->>'revision')::bigint,'task-completed',$1,$2,h.value
    FROM jsonb_array_elements($3::jsonb) AS h(value)`,[...by,JSON.stringify(history)]);
}
export function createOperationalProtocol({scenarios,transaction}){
  if(typeof scenarios?.withOperational!=="function"||typeof transaction!=="function")throw new TypeError("Core lifecycle/transaction required");
  function requestIdentity(actor,requestKey,input){
    if(!requestKey||sanitizeClientRequestId(requestKey)!==requestKey)throw fail("Meldungsanfrage-ID ungültig");
    return {identity:actorValues(actor),digest:createHash("sha256").update(JSON.stringify(normalize(input))).digest("hex")};
  }
  async function lockReplay(client,scope,requestKey,identity,digest){
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,71359))",[JSON.stringify([scope.id,requestKey])]);
    const old=(await client.query("SELECT id,created_by,request_digest FROM public.protocol_entries WHERE scenario_id=$1 AND request_key=$2",[scope.id,requestKey])).rows[0];
    if(!old)return null;
    if(old.created_by!==identity[0])throw fail("Anfrage gehört anderem Benutzer",403);
    if(old.request_digest!==digest)throw fail("Anfrage enthält abweichende Meldungsdaten",409);
    return {entry:await snapshot(client,scope.id,old.id),replayed:true};
  }
  async function findIntakeReplay({scope,actor,requestKey,requestInput}){
    const {identity,digest}=requestIdentity(actor,requestKey,requestInput);
    return scenarios.withOperational(scope,({client})=>lockReplay(client,scope,requestKey,identity,digest));
  }
  async function create({scope,actor,requestKey,input,requestInput},duplicatePolicy=null){
    const d=normalize(input),{identity,digest}=requestIdentity(actor,requestKey,duplicatePolicy&&requestInput?requestInput:input);
    return scenarios.withOperational(scope,async({client,next,scenario})=>{
      const replay=await lockReplay(client,scope,requestKey,identity,digest);
      if(replay)return replay;
      if(duplicatePolicy?.windowMinutes>0){
        // The request key serializes retries; the content fingerprint
        // serializes even different request IDs submitted concurrently.
        const fingerprint=contentFingerprint(d);
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,71363))",[JSON.stringify([scope.id,createHash("sha256").update(fingerprint).digest("hex")])]);
        if(!duplicatePolicy.confirmed){
          const recent=(await prepared(client,"core-protocol-recent-duplicates-v20",`SELECT id,gz,created_at,event_at,direction,sender,message_type,content
            FROM public.protocol_entries WHERE scenario_id=$1 AND direction=$3 AND created_at>=clock_timestamp()-($2::double precision * interval '1 minute')
            ORDER BY gz DESC`,[scope.id,duplicatePolicy.windowMinutes,d.direction])).rows;
          const duplicate=recent.find(row=>contentFingerprint({direction:row.direction,sender:row.sender,messageType:row.message_type,content:row.content})===fingerprint);
          if(duplicate)throw Object.assign(fail("DUPLICATE_SUSPECT",409),{existingNr:Number(duplicate.gz),existingId:duplicate.id,existingEventAt:new Date(duplicate.event_at).toISOString()});
        }
      }
      d.details.businessContext={scenarioId:scenario.scenario_id,einsatztitel:scenario.title,stab:scenario.stab};
      const gz=await next("gz"),id=randomUUID();
      await client.query(`INSERT INTO public.protocol_entries
        (id,scenario_id,gz,request_key,request_digest,created_by,created_by_label,event_at,direction,channel,message_type,sender,
         content,responsibility,status,acknowledged_at,completed_at,incident_id,details)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb)`,
        [id,scope.id,gz,requestKey,digest,...identity,...fields(d)]);
      await insertChildren(client,id,d);
      const row=await snapshot(client,scope.id,id);await auditHistory(client,row,identity,"create");
      return {entry:row,replayed:false};
    });
  }
  // Intake uses the same normalized content semantics as the legacy
  // duplicate guard. Explicit confirmation is required for similar entries.
  // System-generated internal commands may intentionally use create().
  async function createIntake({confirmDuplicate=false,duplicateWindowMinutes=getDuplicateWindowMinutes(),...command}){
    if(typeof confirmDuplicate!=="boolean"||typeof duplicateWindowMinutes!=="number"||!Number.isFinite(duplicateWindowMinutes)||duplicateWindowMinutes<0)
      throw fail("Dublettenprüfung ungültig");
    return create(command,{confirmed:confirmDuplicate,windowMinutes:duplicateWindowMinutes});
  }
  async function getLocked({scope,nr}){
    return scenarios.withOperational(scope,async({client})=>{
      const id=await lockProtocolEntry(client,scope.id,nr);
      return snapshot(client,scope.id,id);
    });
  }
  async function revise({scope,id,expectedRevision,actor,input,action="edit"}){
    if(!uuid.test(id)||!Number.isSafeInteger(expectedRevision)||expectedRevision<0||expectedRevision>=Number.MAX_SAFE_INTEGER)throw fail("Meldungsrevision ungültig");
    const identity=actorValues(actor),d=normalize(input);
    str(action,"Aktion",{max:100});
    if(action==="create")throw fail("Bearbeitung darf keine zweite Anlage erzeugen");
    return scenarios.withOperational(scope,async({client})=>{
      const r=await client.query("SELECT revision,details FROM public.protocol_entries WHERE scenario_id=$1 AND id=$2 FOR NO KEY UPDATE",[scope.id,id]);
      if(!r.rowCount)throw fail("Meldung nicht gefunden",404);
      if(Number(r.rows[0].revision)!==expectedRevision)throw fail("Meldung wurde bereits geändert",409);
      // Letzte Sperre für alle Schreibwege (Bearbeiten, Erledigt, Scan, Simulation).
      if(r.rows[0].details?.discarded)throw fail("DISCARDED",409);
      delete d.details.businessContext;
      if(r.rows[0].details?.businessContext)d.details.businessContext=r.rows[0].details.businessContext;
      await client.query(`UPDATE public.protocol_entries SET event_at=$3,direction=$4,channel=$5,message_type=$6,sender=$7,content=$8,
        responsibility=$9,status=$10,acknowledged_at=$11,completed_at=$12,incident_id=$13,details=$14::jsonb,revision=revision+1
        WHERE scenario_id=$1 AND id=$2`,[scope.id,id,...fields(d)]);
      await client.query("DELETE FROM public.protocol_actions WHERE entry_id=$1",[id]);
      await client.query("DELETE FROM public.protocol_recipients WHERE entry_id=$1",[id]);
      await insertChildren(client,id,d);
      const row=await snapshot(client,scope.id,id);await auditHistory(client,row,identity,action);
      return row;
    });
  }
  async function history({scenarioId,id}){
    if(!uuid.test(id))throw fail("Meldungs-ID ungültig");
    str(scenarioId,"Ereignis-ID",{max:200});
    return transaction(async client=>{
      const r=await client.query(`SELECT h.revision,h.recorded_at,h.action,h.actor_id,h.actor_label,h.snapshot
        FROM public.protocol_history h JOIN public.protocol_entries e ON e.id=h.entry_id WHERE e.scenario_id=$1 AND e.id=$2 ORDER BY h.revision`,[scenarioId,id]);
      if(!r.rowCount)throw fail("Meldungshistorie nicht gefunden",404);
      return r.rows.map(row=>({...row,revision:Number(row.revision)}));
    });
  }
  async function list({scenarioId}){
    str(scenarioId,"Ereignis-ID",{max:200});
    return transaction(client=>snapshots(client,scenarioId));
  }
  function validatedGz(scenarioId,numbers){
    str(scenarioId,"Ereignis-ID",{max:200});
    if(!Array.isArray(numbers)||numbers.length>500||numbers.some(n=>!Number.isSafeInteger(n)||n<=0))throw fail("Geschäftszahlen ungültig");
    return [...new Set(numbers)];
  }
  async function resolveGzRows(client,scenarioId,gz){
    return (await prepared(client,"core-protocol-resolve-gz-v12","SELECT id,gz FROM public.protocol_entries WHERE scenario_id=$1 AND gz=ANY($2::bigint[]) ORDER BY gz",[scenarioId,gz])).rows;
  }
  async function resolveGz({scenarioId,numbers}){
    const gz=validatedGz(scenarioId,numbers);
    if(!gz.length)return [];
    return transaction(async client=>(await resolveGzRows(client,scenarioId,gz)).map(row=>({...row,gz:Number(row.gz)})));
  }
  async function completeActions({scope,numbers,roleId,actor}){
    const gz=validatedGz(scope.id,numbers);
    str(roleId,"Rollen-ID",{max:200});
    return scenarios.withOperational(scope,async({client})=>{
      if(!gz.length)return {ok:true};
      const ids=(await resolveGzRows(client,scope.id,gz)).map(row=>row.id);
      if(ids.length!==gz.length)throw fail("Meldungsbezug nicht gefunden",404);
      await completeProtocolActionsInTransaction(client,{scenarioId:scope.id,protocolIds:ids,responsibility:roleId,actor});
      return {ok:true};
    });
  }
  async function listByGz({scenarioId,numbers}){
    const gz=validatedGz(scenarioId,numbers);
    if(!gz.length)return [];
    return transaction(client=>snapshots(client,scenarioId,null,gz));
  }
  async function journal({scenarioId}){
    str(scenarioId,"Ereignis-ID",{max:200});
    return transaction(async client=>{
      // Immutable history for the complete chronological export, including
      // the exact snapshots of completed linked tasks.
      const result=await client.query(`SELECT h.revision,h.recorded_at,h.action,h.actor_id,h.actor_label,h.snapshot
        FROM public.protocol_history h JOIN public.protocol_entries e ON e.id=h.entry_id
        WHERE e.scenario_id=$1 ORDER BY h.recorded_at,e.gz,h.revision`,[scenarioId]);
      return result.rows.map(row=>({...row,revision:Number(row.revision)}));
    });
  }
  async function printJournal({scenarioId}){
    str(scenarioId,"Ereignis-ID",{max:200});
    return transaction(async client=>(await client.query(`SELECT ${columns(protocolPrintColumns,"p")}
      FROM public.protocol_print_history p JOIN public.protocol_entries e ON e.id=p.entry_id
      WHERE e.scenario_id=$1 ORDER BY p.printed_at,p.id`,[scenarioId])).rows.map(row=>({...row,printed_revision:Number(row.printed_revision)})));
  }
  async function printHistory({scenarioId,id}){
    str(scenarioId,"Ereignis-ID",{max:200});
    if(!uuid.test(id))throw fail("Meldungs-ID ungültig");
    return transaction(async client=>{
      if(!(await client.query("SELECT 1 FROM public.protocol_entries WHERE scenario_id=$1 AND id=$2",[scenarioId,id])).rowCount)
        throw fail("Meldung nicht gefunden",404);
      const result=await client.query(`SELECT ${columns(protocolPrintColumns,"p")} FROM public.protocol_print_history p JOIN public.protocol_entries e ON e.id=p.entry_id
        WHERE e.scenario_id=$1 AND p.entry_id=$2 ORDER BY p.printed_at,p.id`,[scenarioId,id]);
      return result.rows.map(row=>({...row,printed_revision:Number(row.printed_revision)}));
    });
  }
  async function recordPrint({scope,id,revision,attemptId,actor,printer=null,success,pageCount,mode="bundle",recipients=[],fileName=null}){
    if(!uuid.test(id)||!uuid.test(attemptId)||!Number.isSafeInteger(revision)||revision<0||typeof success!=="boolean"||
       !Number.isInteger(pageCount)||pageCount>2147483647||(success?pageCount<1:pageCount!==0)||
       !["bundle","single","auto","line"].includes(mode)||!Array.isArray(recipients)||recipients.length>200)
      throw fail("Drucknachweis ungültig");
    const identity=actorValues(actor);
    const targets=recipients.map(r=>str(r,"Druckempfänger",{optional:true,max:500})??"");
    str(printer,"Drucker",{optional:true,max:500});
    if(fileName!==null&&(typeof fileName!=="string"||!fileName.trim()||fileName.length>500||(fileName.includes("/")||fileName.includes(String.fromCharCode(92)))||fileName.includes("\0")))
      throw fail("Druckdateiname ungültig");
    return scenarios.withOperational(scope,async({client})=>{
      // Serialize a successful print acknowledgement with guarded edits.
      if(!(await client.query("SELECT 1 FROM public.protocol_entries WHERE scenario_id=$1 AND id=$2 FOR NO KEY UPDATE",[scope.id,id])).rowCount)
        throw fail("Meldung nicht gefunden",404);
      const exists=await client.query(`SELECT 1 FROM public.protocol_history h JOIN public.protocol_entries e ON e.id=h.entry_id
        WHERE e.scenario_id=$1 AND h.entry_id=$2 AND h.revision=$3`,[scope.id,id,revision]);
      if(!exists.rowCount)throw fail("Meldungsrevision nicht gefunden",404);
      const r=await client.query(`INSERT INTO public.protocol_print_history(id,entry_id,printed_revision,actor_id,printer,success,page_count,print_mode,recipients,actor_label,file_name)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(id) DO NOTHING RETURNING ${columns(protocolPrintColumns)}`,
        [attemptId,id,revision,identity[0],printer,success,pageCount,mode,targets,identity[1],fileName]);
      const row=r.rows[0]??(await client.query(`SELECT ${columns(protocolPrintColumns)} FROM public.protocol_print_history WHERE id=$1`,[attemptId])).rows[0];
      if(row.entry_id!==id||Number(row.printed_revision)!==revision||row.actor_id!==identity[0]||
         row.printer!==printer||row.success!==success||row.page_count!==pageCount||row.print_mode!==mode||
         row.file_name!==fileName||JSON.stringify(row.recipients)!==JSON.stringify(targets))
        throw fail("Abweichender Drucknachweis",409);
      return {...row,printed_revision:Number(row.printed_revision)};
    });
  }
  async function printCursor({scope,mode}){
    if(!["auto","line"].includes(mode))throw fail("Drucklauf ungültig");
    return scenarios.withOperational(scope,async({client})=>{
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,71364))",[JSON.stringify([scope.id,mode])]);
      return (await client.query(`SELECT snapshot FROM public.operational_audit
        WHERE scenario_id=$1 AND entity_type='print_delivery' AND entity_id=$2 AND action='cursor'
        ORDER BY recorded_at DESC,id DESC LIMIT 1`,[scope.id,mode])).rows[0]?.snapshot??null;
    });
  }
  async function advancePrintCursor({scope,mode,lastNr,lastRunAt,actor}){
    if(!["auto","line"].includes(mode)||!Number.isSafeInteger(lastNr)||lastNr<0||
      !Number.isSafeInteger(lastRunAt)||lastRunAt<0)throw fail("Drucklaufposition ungültig");
    const identity=actorValues(actor);
    return scenarios.withOperational(scope,async({client})=>{
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,71364))",[JSON.stringify([scope.id,mode])]);
      await client.query(`INSERT INTO public.operational_audit(scenario_id,actor_id,actor_label,entity_type,entity_id,action,correlation_id,snapshot)
        VALUES($1,$2,$3,'print_delivery',$4,'cursor',$5,$6::jsonb)`,[scope.id,...identity,mode,scope.generation,JSON.stringify({lastNr,lastRunAt})]);
      return {lastNr,lastRunAt};
    });
  }
  return Object.freeze({create,createIntake,findIntakeReplay,getLocked,revise,completeActions,history,list,listByGz,resolveGz,journal,printHistory,printJournal,recordPrint,printCursor,advancePrintCursor});
}
