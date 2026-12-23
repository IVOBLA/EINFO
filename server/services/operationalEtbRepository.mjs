import {operationalEtbAllowed,operationalEtbStart} from "./operationalDemo.mjs";
// Shared write boundary for ETB source batches. Caller holds the lifecycle
// lock and has verified the active generation inside the same transaction.
import {randomUUID} from "node:crypto";
import {collectCoreEtbEvents} from "./operationalEtbSources.mjs";
import {etbSourceSender,validateRules} from "../utils/etbAutomation.mjs";

export const etbFields="id,scenario_id,nr,registered_at,event_time,direction,address,information,notes,gz,gz_id,correction_of,stab,event,actor_id,actor_name,actor_roles,request_id,request_payload,incident_id,incident_label,lifecycle_key,source_key,source_mode,sender,revision,revision_history";

// Lesen in einer bereits offenen Core-Transaktion (Einsatztagebuch, Lage-Chat).
export async function listEtbRows(db,scenarioId){
  return (await db.query(`SELECT ${etbFields} FROM public.einfo_etb WHERE scenario_id=$1 ORDER BY nr`,[scenarioId])).rows;
}
export async function publishEtbSourceBatch(db,context,events,policy,window,version){
  if(!events.length)return 0;
  const unique=new Map();
  for(const source of events){
    if(unique.has(source.key))continue;
    const payload={...source,ruleVersion:version,generation:window.generation};
    const mode=policy[source.rule];
    if(!["auto","proposal","off"].includes(mode))throw Error("ETB-Regel unbekannt");
    unique.set(source.key,{source_key:source.key,payload,status:mode==="auto"?"automatic":mode==="proposal"?"pending":"ignored"});
  }
  // Only check keys relevant to this replay. Avoid one round trip per event,
  // and do not repeatedly send the complete already-processed history.
  const seen=new Set((await db.query("SELECT source_key FROM public.einfo_etb_candidates WHERE scenario_id=$1 AND source_key=ANY($2::text[])",
    [context.scenarioId,[...unique.keys()]])).rows.map(row=>row.source_key));
  const pending=[...unique.values()].filter(row=>!seen.has(row.source_key));
  if(!pending.length)return 0;
  const inserted=(await db.query(`INSERT INTO public.einfo_etb_candidates(scenario_id,source_key,payload,status)
    SELECT $1,p.source_key,p.payload,p.status
    FROM jsonb_to_recordset($2::jsonb) AS p(source_key text,payload jsonb,status text)
    ON CONFLICT DO NOTHING RETURNING source_key`,[context.scenarioId,JSON.stringify(pending)])).rows;
  const accepted=new Set(inserted.map(row=>row.source_key));
  const automatic=pending.filter(row=>accepted.has(row.source_key)&&row.status==="automatic").map(({payload},position)=>({
    id:randomUUID(),request_id:randomUUID(),position,source_key:payload.key,payload,sender:etbSourceSender(payload),
  }));
  if(automatic.length){
    // Reserve chronological ETB numbers in this single statement. The same
    // ETB advisory transaction lock protects manual, automatic and lifecycle
    // writers; rollback leaves neither orphan entries nor consumed numbers.
    const entries=(await db.query(`INSERT INTO public.einfo_etb
      (id,scenario_id,nr,event_time,direction,address,information,notes,gz,gz_id,stab,event,actor_id,actor_name,actor_roles,request_id,request_payload,incident_id,incident_label,source_key,source_mode,sender)
      SELECT p.id,$1,(base.nr+row_number() OVER(ORDER BY p.position))::int,
        (p.payload->>'eventTime')::timestamptz,p.payload->>'direction',
        CASE WHEN p.payload->>'direction'='intern' THEN p.sender ELSE p.payload->>'address' END,
        p.payload->>'information','',(p.payload->>'gz')::int,p.payload->>'gzId',$3,$4,
        'ETB-AUTOMATION','ETB-Automatik',ARRAY[]::text[],p.request_id,p.payload,
        p.payload->>'incidentId',p.payload->>'incidentLabel',p.source_key,'auto',p.sender
      FROM jsonb_to_recordset($2::jsonb) AS p(id uuid,request_id uuid,position int,source_key text,payload jsonb,sender text)
      CROSS JOIN (SELECT COALESCE(MAX(nr),0) AS nr FROM public.einfo_etb WHERE scenario_id=$1) base
      ORDER BY p.position RETURNING source_key,nr`,[context.scenarioId,JSON.stringify(automatic),context.stab??"",context.einsatztitel??""])).rows;
    if(entries.length!==automatic.length)throw Error("ETB-Quellbatch unvollständig");
    const result=await db.query(`UPDATE public.einfo_etb_candidates c SET etb_nr=p.nr,
      decided_at=clock_timestamp(),decided_by='ETB-AUTOMATION'
      FROM jsonb_to_recordset($2::jsonb) AS p(source_key text,nr int)
      WHERE c.scenario_id=$1 AND c.source_key=p.source_key AND c.status='automatic'`,
      [context.scenarioId,JSON.stringify(entries)]);
    if(result.rowCount!==entries.length)throw Error("ETB-Quellzuordnung unvollständig");
  }
  return inserted.length;
}

// Also used under the exclusive end lock: all earlier writers have committed,
 // and no writer can add a source after this final collection.
export async function syncOperationalEtbInTransaction(client,scenario,policy,version){
  if(!Number.isSafeInteger(version)||version<1)throw Object.assign(Error("ETB-Regelversion ungültig"),{status:400});
  const rules=validateRules(policy);
  if(!operationalEtbAllowed(scenario))throw Object.assign(Error("Stab nicht aktiv"),{status:409});
  await client.query("SELECT pg_advisory_xact_lock(71356,31)");
  const start=new Date(operationalEtbStart(scenario));
  if(!Number.isFinite(start.getTime()))throw Object.assign(Error("Stabsbeginn ungültig"),{status:503});
  const scope={id:scenario.scenario_id,generation:scenario.generation};
  const events=await collectCoreEtbEvents(client,scope,start.toISOString());
  return publishEtbSourceBatch(client,{scenarioId:scope.id,stab:scenario.stab,einsatztitel:scenario.title},events,rules,{generation:scope.generation},version);
}

// SQL lifecycle entry point for the unified Core runtime. Unlike a legacy
// journal replay this cannot rely on a file-based generation or supplied
// context: the authoritative state row is locked before the ETB lock.
export function createOperationalEtbPublisher({scenarios}){
  if(typeof scenarios?.withActive!=="function")throw new TypeError("Core lifecycle required");
  async function publish({scope,events,policy,version}){
    if(!Array.isArray(events)||!Number.isSafeInteger(version)||version<1)
      throw Object.assign(Error("ETB-Quellbatch ungültig"),{status:400});
    const rules=validateRules(policy);
    // Copy inputs before waiting for the database, not after its scope lock.
    const sources=structuredClone(events);
    const expected={id:scope?.id,generation:scope?.generation};
    return scenarios.withActive(expected,async({client,scenario})=>{
      const start=operationalEtbStart(scenario);
      if(!Number.isFinite(start))throw Object.assign(Error("Stabsbeginn ungültig"),{status:503});
      await client.query("SELECT pg_advisory_xact_lock(71356,31)");
      const now=Date.now();
      // SQL timestamps carry full precision. Do not round the activation
      // boundary to the seconds of legacy CSV journal timestamps.
      const valid=sources.filter(event=>event?.scenarioId===expected.id&&event.generation===expected.generation&&
        typeof event.key==="string"&&event.key.startsWith("core:")&&
        Number.isFinite(Date.parse(event.eventTime))&&Date.parse(event.eventTime)>=start&&Date.parse(event.eventTime)<=now);
      if(valid.length!==sources.length)throw Object.assign(Error("ETB-Quelle gehört nicht zum aktiven Stabszeitraum"),{status:409});
      const context={scenarioId:expected.id,stab:scenario.stab,einsatztitel:scenario.title};
      return publishEtbSourceBatch(client,context,valid,rules,{generation:expected.generation},version);
    });
  }
  async function publishRegional(scope,events){
    const sources=structuredClone(events);
    return scenarios.withActive(scope,async({client,scenario})=>{
      const start=operationalEtbStart(scenario);
      const now=Date.now();
      if(!Number.isFinite(start)||sources.some(event=>{
        const at=Date.parse(event.eventTime);
        return event.scenarioId!==scope.id||event.generation!==scope.generation||
          !event.key.startsWith("regional:")||!event.regional||!Number.isFinite(at)||at<start||at>now;
      }))
        throw Object.assign(Error("Ungültige Wetter- oder Pegelquelle"),{status:409});
      await client.query("SELECT pg_advisory_xact_lock(71356,31)");
      const policy=Object.fromEntries(sources.map(event=>[event.rule,"proposal"]));
      return publishEtbSourceBatch(client,{scenarioId:scope.id,stab:scenario.stab,einsatztitel:scenario.title},
        sources,policy,{generation:scope.generation},1);
    });
  }
  async function sync({scope,policy,version}){
    return scenarios.withActive(scope,({client,scenario})=>syncOperationalEtbInTransaction(client,scenario,policy,version));
  }
  return Object.freeze({publish,publishRegional,sync});
}


export async function discardUnconfirmedRegionalEtb(client,scenarioId){
  await client.query(`UPDATE public.einfo_etb_candidates
    SET status='ignored',payload=payload-'regional'-'information'
    WHERE scenario_id=$1 AND status='pending' AND payload ? 'regional'`,[scenarioId]);
}


export async function findRegionalEtbEntry(client,scenarioId,sourceKey){
  return (await client.query(`SELECT ${etbFields} FROM public.einfo_etb
    WHERE scenario_id=$1 AND source_key=$2`,[scenarioId,sourceKey])).rows[0];
}
