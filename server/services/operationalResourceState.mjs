import {randomUUID} from "node:crypto";
import {planBrigadeCrew} from "../utils/brigadeCrew.mjs";
import {deploymentDuration} from "../utils/deploymentDuration.mjs";
import {operationalActorId} from "../utils/operationalActorId.mjs";
// AP4 domain boundary; the API and workers must use this boundary together
// at cutover. No JSON mirrors and no new Core runtime grants in this step.
import {isDeepStrictEqual} from "node:util";
import {unitColumns,unitFields,columns,appendOperationalAudit} from "./operationalRepository.mjs";
import {lockOperationalBoard} from "./operationalBoardLock.mjs";
import {normalizeAvailabilityReason} from "../utils/availabilityReason.mjs";
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function text(value,label,max=200){
  if(typeof value!=="string"||!value.trim()||value.includes("\0")||value.length>max)throw fail(label+" ungültig");
  return value;
}
function identity(actor){return [text(operationalActorId(actor?.id),"Benutzer-ID"),text(actor?.label,"Benutzername")];}
function timestamp(value){
  if(typeof value!=="string"&&typeof value!=="number"&&!(value instanceof Date))throw fail("Zeitpunkt ungültig");
  const ms=new Date(value).getTime();
  if(!Number.isFinite(ms))throw fail("Zeitpunkt ungültig");
  return new Date(ms);
}
function availability(available,until,reason){
  if(typeof available!=="boolean"||available&&until!=null)throw fail("Verfügbarkeit ungültig");
  return {available,unavailable_reason:normalizeAvailabilityReason(available,reason),unavailable_until:until==null?null:timestamp(until)};
}
const audit=(client,scope,entity,id,action,actor,snapshot)=>appendOperationalAudit(client,scope.id,entity,actor,[{entity_id:id,action,snapshot}]);
async function requireUnit(client,scope,id){
  const unit=(await client.query(`SELECT ${unitFields} FROM public.unit_status WHERE scenario_id=$1 AND unit_id=$2 AND retired_at IS NULL`,[scope,id])).rows[0];
  if(!unit)throw fail("Einheit nicht gefunden",404);
  return unit;
}
export function createOperationalResourceState({scenarios,transaction}){
  if(typeof scenarios?.withBoard!=="function"||typeof transaction!=="function")throw new TypeError("Core lifecycle/transaction required");
  async function setBrigadeCrew({scope,organization,total,expectedTotal,actor}){
    text(organization,"Organisation",1000);const by=identity(actor);
    return scenarios.withBoard(scope,async({client})=>{
      await lockOperationalBoard(client,scope.id);
      const units=(await client.query(`SELECT ${columns(unitColumns,"u")},a.incident_id FROM public.unit_status u
        LEFT JOIN public.unit_assignments a ON a.scenario_id=u.scenario_id AND a.unit_id=u.unit_id AND a.released_at IS NULL
        WHERE u.scenario_id=$1 AND u.organization_label=$2 AND u.retired_at IS NULL`,[scope.id,organization])).rows;
      const plan=planBrigadeCrew(units,total,expectedTotal);
      const changed=plan.changes.length?(await client.query(`UPDATE public.unit_status u SET crew=r.crew,crew_standard=r.crew_standard,changed_at=clock_timestamp()
        FROM jsonb_to_recordset($2::jsonb) AS r(unit_id text,crew integer,crew_standard integer)
        WHERE u.scenario_id=$1 AND u.unit_id=r.unit_id RETURNING u.unit_id,u.crew,u.crew_standard`,[scope.id,JSON.stringify(plan.changes)])).rows:[];
      if(plan.create){
        const row=(await client.query(`INSERT INTO public.unit_status(scenario_id,unit_id,unit_label,organization_label,crew,status,origin)
          VALUES($1,$2,'Mannschaft',$3,$4,'available','extra') RETURNING unit_id,crew,crew_standard`,[scope.id,"X"+randomUUID(),organization,plan.create])).rows[0];
        changed.push(row);
      }
      await appendOperationalAudit(client,scope.id,"unit",by,changed.map(row=>({entity_id:row.unit_id,action:"crew-adjustment",snapshot:{...row,organization,total}})));
      return {ok:true,total};
    });
  }
  async function setUnitAvailability({scope,unitId,available,until=null,reason,actor}){
    text(unitId,"Einheiten-ID");const next=availability(available,until,reason),by=identity(actor);
    return scenarios.withBoard(scope,async({client})=>{
      await lockOperationalBoard(client,scope.id);
      const old=await requireUnit(client,scope.id,unitId);
      if(old.available===next.available&&isDeepStrictEqual(old.unavailable_until,next.unavailable_until)&&old.unavailable_reason===next.unavailable_reason)return old;
      const row=(await client.query(`UPDATE public.unit_status SET available=$3,unavailable_until=$4,unavailable_reason=$5,
        changed_at=clock_timestamp() WHERE scenario_id=$1 AND unit_id=$2 RETURNING ${unitFields}`,[scope.id,unitId,next.available,next.unavailable_until,next.unavailable_reason])).rows[0];
      await audit(client,scope,"unit",unitId,"availability",by,{available:row.available,unavailable_until:row.unavailable_until,unavailable_reason:row.unavailable_reason});
      return row;
    });
  }
  async function setGroupStatus({scope,organization,available,until,reason,alerted,actor}){
    text(organization,"Organisation",1000);const by=identity(actor);
    if(available===undefined&&until!==undefined||alerted!==undefined&&typeof alerted!=="boolean"||available===undefined&&alerted===undefined)throw fail("Gruppenstatus ungültig");
    const next=available===undefined?null:availability(available,until??null,reason);
    return scenarios.withBoard(scope,async({client})=>{
      await lockOperationalBoard(client,scope.id);
      if(!(await client.query("SELECT 1 FROM public.unit_status WHERE scenario_id=$1 AND organization_label=$2 AND retired_at IS NULL LIMIT 1",[scope.id,organization])).rowCount)throw fail("Organisation nicht gefunden",404);
      const old=(await client.query("SELECT scenario_id,organization_label,available,unavailable_until,unavailable_reason,alerted,changed_at FROM public.group_status WHERE scenario_id=$1 AND organization_label=$2",[scope.id,organization])).rows[0]??{available:true,unavailable_until:null,unavailable_reason:null,alerted:false};
      const merged={available:next?.available??old.available,unavailable_until:next?next.unavailable_until:old.unavailable_until,unavailable_reason:next?next.unavailable_reason:old.unavailable_reason,alerted:alerted??old.alerted};
      const groupChanged=!Object.keys(merged).every(k=>isDeepStrictEqual(merged[k],old[k]));
      // The existing group command explicitly sets every member's availability,
      // even when the group flag itself is unchanged. An alert-only command
      // must never alter a member's independent availability.
      if(next){
        const members=(await client.query(`UPDATE public.unit_status SET available=$3,unavailable_until=$4,unavailable_reason=$5,changed_at=clock_timestamp()
          WHERE scenario_id=$1 AND organization_label=$2 AND retired_at IS NULL
          AND (available IS DISTINCT FROM $3 OR unavailable_until IS DISTINCT FROM $4 OR unavailable_reason IS DISTINCT FROM $5)
          RETURNING unit_id,available,unavailable_until,unavailable_reason`,[scope.id,organization,next.available,next.unavailable_until,next.unavailable_reason])).rows;
        await appendOperationalAudit(client,scope.id,"unit",by,members.map(member=>({entity_id:member.unit_id,action:"group-availability",
          snapshot:{organization,available:member.available,unavailable_until:member.unavailable_until,unavailable_reason:member.unavailable_reason}})));
      }
      if(!groupChanged)return old;
      const row=(await client.query(`INSERT INTO public.group_status(scenario_id,organization_label,available,unavailable_until,unavailable_reason,alerted)
        VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(scenario_id,organization_label) DO UPDATE SET available=EXCLUDED.available,
        unavailable_until=EXCLUDED.unavailable_until,unavailable_reason=EXCLUDED.unavailable_reason,alerted=EXCLUDED.alerted,changed_at=clock_timestamp() RETURNING scenario_id,organization_label,available,unavailable_until,unavailable_reason,alerted,changed_at`,
        [scope.id,organization,merged.available,merged.unavailable_until,merged.unavailable_reason,merged.alerted])).rows[0];
      await audit(client,scope,"group",organization,"status",by,merged);
      return row;
    });
  }
  // The incident feed can change many groups at once. Alert-only batches
  // preserve raw group and independent member availability, and audit only
  // actual transitions under the same board lock as the single command.
  async function setGroupAlerts({scope,changes,actor}){
    if(!Array.isArray(changes))throw fail("Gruppenstatus ungültig");
    const by=identity(actor),seen=new Set();
    const desired=changes.map(c=>{
      const organization=text(c?.organization,"Organisation",1000);
      if(typeof c.alerted!=="boolean"||seen.has(organization))throw fail("Gruppenstatus ungültig");
      seen.add(organization);
      return {organization_label:organization,alerted:c.alerted};
    });
    if(!desired.length)return [];
    return scenarios.withBoard(scope,async({client})=>{
      await lockOperationalBoard(client,scope.id);
      const names=(await client.query(`SELECT DISTINCT organization_label FROM public.unit_status
        WHERE scenario_id=$1 AND organization_label=ANY($2::text[]) AND retired_at IS NULL`,
        [scope.id,[...seen]])).rows;
      if(names.length!==desired.length)throw fail("Organisation nicht gefunden",404);
      const rows=(await client.query(`INSERT INTO public.group_status(scenario_id,organization_label,available,unavailable_until,alerted)
        SELECT $1,d.organization_label,COALESCE(g.available,true),g.unavailable_until,d.alerted
        FROM jsonb_to_recordset($2::jsonb) AS d(organization_label text,alerted boolean)
        LEFT JOIN public.group_status g ON g.scenario_id=$1 AND g.organization_label=d.organization_label
        WHERE COALESCE(g.alerted,false) IS DISTINCT FROM d.alerted
        ON CONFLICT(scenario_id,organization_label) DO UPDATE SET alerted=EXCLUDED.alerted,changed_at=clock_timestamp()
        RETURNING organization_label,available,unavailable_until,alerted`,[scope.id,JSON.stringify(desired)])).rows;
      await appendOperationalAudit(client,scope.id,"group",by,rows.map(({organization_label,...snapshot})=>({
        entity_id:organization_label,action:"status",snapshot
      })));
      return rows;
    });
  }
  async function recordPosition({scope,unitId,channel,source,recordedAt,lat=null,lon=null,incidentId=null,actor}){
    text(unitId,"Einheiten-ID");text(source,"Positionsquelle");
    if(!["gps","override"].includes(channel))throw fail("Positionskanal ungültig");
    if((lat===null)!==(lon===null)||lat!==null&&(!Number.isFinite(lat)||!Number.isFinite(lon)||lat< -90||lat>90||lon< -180||lon>180))throw fail("Koordinaten ungültig");
    if(incidentId!==null&&(typeof incidentId!=="string"||!uuid.test(incidentId)))throw fail("Einsatzstellen-ID ungültig");
    const at=timestamp(recordedAt),by=identity(actor);
    return scenarios.withBoard(scope,async({client})=>{
      await lockOperationalBoard(client,scope.id);
      await requireUnit(client,scope.id,unitId);
      if(incidentId!==null&&!(await client.query("SELECT 1 FROM public.incidents WHERE scenario_id=$1 AND id=$2 AND archived_at IS NULL",[scope.id,incidentId])).rowCount)throw fail("Einsatzstelle nicht gefunden",404);
      const result=await client.query(`INSERT INTO public.vehicle_positions(scenario_id,unit_id,channel,recorded_at,latitude,longitude,source,incident_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(scenario_id,unit_id,channel,recorded_at) DO NOTHING RETURNING scenario_id,unit_id,recorded_at,latitude,longitude,source,channel,incident_id`,[scope.id,unitId,channel,at,lat,lon,source,incidentId]);
      if(!result.rowCount){
        const old=(await client.query("SELECT scenario_id,unit_id,recorded_at,latitude,longitude,source,channel,incident_id FROM public.vehicle_positions WHERE scenario_id=$1 AND unit_id=$2 AND channel=$3 AND recorded_at=$4",[scope.id,unitId,channel,at])).rows[0];
        if(!old||old.latitude!==lat||old.longitude!==lon||old.source!==source||old.incident_id!==incidentId)throw fail("Abweichendes Positionsereignis",409);
        return {position:old,replayed:true};
      }
      const row=result.rows[0];
      await audit(client,scope,"unit",unitId,lat===null?"position-clear":"position",by,row);
      return {position:row,replayed:false};
    });
  }
  async function acceptFeedSnapshot({scope,kind,recordedAt,actor}){
    return scenarios.withBoard(scope,async({client})=>acceptFeed(client,{scope,kind,recordedAt,actor}));
  }
  async function acceptFeed(client,{scope,kind,recordedAt,actor}){
    if(!["gps","incidents"].includes(kind))throw fail("Feed-Typ ungültig");
    const at=timestamp(recordedAt),by=identity(actor);
    await lockOperationalBoard(client,scope.id);
    const action=kind+"-snapshot";
    const last=(await client.query(`SELECT (snapshot->>'recordedAt')::timestamptz AS at
      FROM public.operational_audit WHERE scenario_id=$1 AND entity_type='fetcher' AND action=$2 ORDER BY recorded_at DESC,id DESC LIMIT 1`,[scope.id,action])).rows[0]?.at;
    if(last&&new Date(last)>=at)return false;
    await audit(client,scope,"fetcher",kind,action,by,{recordedAt:at.toISOString()});
    return true;
  }
  // A feed snapshot is one timestamped batch. Unreported GPS positions
  // are cleared without touching the independent override channel.
  async function recordGpsBatch({scope,positions,recordedAt,actor}){
    if(!Array.isArray(positions)||positions.length>10000)throw fail("GPS-Daten ungültig");
    const at=timestamp(recordedAt),by=identity(actor),ids=new Set();
    for(const p of positions){
      text(p.unitId,"Einheiten-ID");
      if(ids.has(p.unitId)||!Number.isFinite(p.lat)||Math.abs(p.lat)>90||!Number.isFinite(p.lon)||Math.abs(p.lon)>180)throw fail("GPS-Position ungültig");
      ids.add(p.unitId);
    }
    return scenarios.withBoard(scope,async({client})=>{
      await lockOperationalBoard(client,scope.id);
      if(!await acceptFeed(client,{scope,kind:"gps",recordedAt:at,actor}))return {updated:0,stale:true};
      const current=(await client.query(`SELECT u.unit_id,p.latitude,p.longitude,p.recorded_at
        FROM public.unit_status u LEFT JOIN LATERAL(SELECT latitude,longitude,recorded_at FROM public.vehicle_positions p
          WHERE p.scenario_id=u.scenario_id AND p.unit_id=u.unit_id AND p.channel='gps' ORDER BY recorded_at DESC LIMIT 1)p ON true
        WHERE u.scenario_id=$1 AND u.retired_at IS NULL`,[scope.id])).rows;
      const input=new Map(positions.map(p=>[p.unitId,p]));
      const known=new Set(current.map(row=>row.unit_id));
      if([...ids].some(id=>!known.has(id)))throw fail("GPS-Einheit fehlt",409);
      const change=current.flatMap(row=>{
        // An older poll that completes later cannot overwrite a newer poll.
        if(row.recorded_at&&new Date(row.recorded_at)>=at)return [];
        const next=input.get(row.unit_id);
        const lat=next?.lat??null,lon=next?.lon??null;
        return row.latitude===lat&&row.longitude===lon?[]:[{unit_id:row.unit_id,latitude:lat,longitude:lon}];
      });
      if(!change.length)return {updated:0};
      const rows=(await client.query(`INSERT INTO public.vehicle_positions(scenario_id,unit_id,channel,recorded_at,latitude,longitude,source,incident_id)
        SELECT $1,p.unit_id,'gps',$2,p.latitude,p.longitude,CASE WHEN p.latitude IS NULL THEN 'clear' ELSE 'gps' END,NULL
        FROM jsonb_to_recordset($3::jsonb) AS p(unit_id text,latitude double precision,longitude double precision)
        RETURNING scenario_id,unit_id,recorded_at,latitude,longitude,source,channel,incident_id`,[scope.id,at,JSON.stringify(change)])).rows;
      await appendOperationalAudit(client,scope.id,"unit",by,rows.map(row=>({entity_id:row.unit_id,action:row.latitude===null?"position-clear":"position",snapshot:row})));
      return {updated:rows.length};
    });
  }
  async function list({scenarioId,at=new Date(),includeDeployment=false}){
    text(scenarioId,"Ereignis-ID");const time=timestamp(at);
    return transaction(async client=>{const units=(await client.query(`SELECT ${columns(unitColumns,"u")},
      (u.available OR u.unavailable_until <= $2) IS TRUE AS unit_available,
      (COALESCE(g.available,true) OR g.unavailable_until <= $2) IS TRUE AS group_available,
      COALESCE(g.alerted,false) AS group_alerted,
      g.unavailable_until AS group_unavailable_until,g.unavailable_reason AS group_unavailable_reason,
      CASE WHEN gps.latitude IS NOT NULL THEN gps.latitude ELSE ov.latitude END AS latitude,
      CASE WHEN gps.longitude IS NOT NULL THEN gps.longitude ELSE ov.longitude END AS longitude,
      CASE WHEN gps.latitude IS NOT NULL THEN gps.source WHEN ov.latitude IS NOT NULL THEN ov.source END AS position_source,
      CASE WHEN gps.latitude IS NOT NULL THEN 'gps' WHEN ov.latitude IS NOT NULL THEN 'override' END AS position_channel
      FROM public.unit_status u LEFT JOIN public.group_status g ON g.scenario_id=u.scenario_id AND g.organization_label=u.organization_label
      LEFT JOIN LATERAL (SELECT latitude,longitude,source FROM public.vehicle_positions p
        WHERE p.scenario_id=u.scenario_id AND p.unit_id=u.unit_id AND p.channel='gps' AND recorded_at <= $2
        ORDER BY recorded_at DESC LIMIT 1) gps ON true
      LEFT JOIN LATERAL (SELECT latitude,longitude,source FROM public.vehicle_positions p
        WHERE p.scenario_id=u.scenario_id AND p.unit_id=u.unit_id AND p.channel='override' AND recorded_at <= $2
        ORDER BY recorded_at DESC LIMIT 1) ov ON true
      WHERE u.scenario_id=$1 AND u.retired_at IS NULL ORDER BY u.organization_label,u.unit_label,u.unit_id`,[scenarioId,time])).rows.map(row=>({...row,effective_available:row.unit_available&&row.group_available}));
      if(!includeDeployment)return units;
      const snapshot=(await client.query(`WITH boundary AS (SELECT clock_timestamp() AS db_now),
        history AS (
          SELECT a.unit_id,a.incident_id,a.assigned_at,a.released_at,i.title,i.card_kind,i.column_id,i.archived_at
          FROM public.unit_assignments a JOIN public.incidents i ON i.scenario_id=a.scenario_id AND i.id=a.incident_id
          CROSS JOIN boundary b WHERE a.scenario_id=$1 AND (a.released_at IS NULL OR a.released_at>=b.db_now-interval '7 days')
        ), events AS (
          SELECT entity_id,recorded_at,action,snapshot FROM public.operational_audit CROSS JOIN boundary b
          WHERE scenario_id=$1 AND entity_type='unit' AND action IN ('transfer','availability','group-availability')
            AND recorded_at>=b.db_now-interval '7 days'
          UNION ALL
          SELECT prior.entity_id,prior.recorded_at,prior.action,prior.snapshot
          FROM (SELECT DISTINCT unit_id FROM history) h CROSS JOIN boundary b
          JOIN LATERAL (
            SELECT entity_id,recorded_at,action,snapshot FROM public.operational_audit
            WHERE scenario_id=$1 AND entity_type='unit' AND entity_id=h.unit_id
              AND action IN ('availability','group-availability')
              AND recorded_at<b.db_now-interval '7 days'
            ORDER BY recorded_at DESC,id DESC LIMIT 1
          ) prior ON true
        )
        SELECT db_now,COALESCE((SELECT jsonb_agg(to_jsonb(h)) FROM history h),'[]'::jsonb) AS history,
          COALESCE((SELECT jsonb_agg(to_jsonb(e)) FROM events e),'[]'::jsonb) AS events FROM boundary`,[scenarioId])).rows[0];
      const byUnit=new Map();
      for(const event of snapshot.events){if(!byUnit.has(event.entity_id))byUnit.set(event.entity_id,[]);byUnit.get(event.entity_id).push(event);}
      for(const row of snapshot.history){
        const events=byUnit.get(row.unit_id)??[];
        const assigned=Date.parse(row.assigned_at);
        row.direct_from=events.filter(e=>e.action==="transfer"&&e.snapshot.to===row.incident_id&&Date.parse(e.recorded_at)>=assigned&&Date.parse(e.recorded_at)<=assigned+60000)
          .sort((a,b)=>Date.parse(a.recorded_at)-Date.parse(b.recorded_at))[0]?.snapshot.from??null;
        row.availability_events=events.filter(e=>e.action!=="transfer");
      }
      const durations=deploymentDuration(snapshot.history,snapshot.db_now);
      return units.map(unit=>({...unit,deployedSince:null,deployedSinceTruncated:false,...(unit.effective_available?durations.get(unit.unit_id):null)}));
    });
  }
  async function groups({scenarioId,at=new Date()}){
    text(scenarioId,"Ereignis-ID");const time=timestamp(at);
    return transaction(async client=>(await client.query(`SELECT names.organization_label,
      (COALESCE(g.available,true) OR g.unavailable_until <= $2) IS TRUE AS available,
      CASE WHEN NOT g.available AND (g.unavailable_until IS NULL OR g.unavailable_until > $2)
        THEN g.unavailable_until END AS unavailable_until,g.unavailable_reason,
      COALESCE(g.alerted,false) AS alerted
      FROM (SELECT organization_label FROM public.unit_status WHERE scenario_id=$1 AND retired_at IS NULL
        UNION SELECT organization_label FROM public.group_status WHERE scenario_id=$1) names
      LEFT JOIN public.group_status g ON g.scenario_id=$1 AND g.organization_label=names.organization_label
      ORDER BY names.organization_label`,[scenarioId,time])).rows);
  }
  async function positionHistory({scenarioId,unitId,limit=500}){
    text(scenarioId,"Ereignis-ID");text(unitId,"Einheiten-ID");
    if(!Number.isInteger(limit)||limit<1||limit>5000)throw fail("Limit ungültig");
    return transaction(async client=>(await client.query("SELECT scenario_id,unit_id,recorded_at,latitude,longitude,source,channel,incident_id FROM public.vehicle_positions WHERE scenario_id=$1 AND unit_id=$2 ORDER BY recorded_at DESC,channel LIMIT $3",[scenarioId,unitId,limit])).rows);
  }
  return Object.freeze({setBrigadeCrew,setUnitAvailability,setGroupStatus,setGroupAlerts,recordPosition,recordGpsBatch,acceptFeedSnapshot,list,groups,positionHistory});
}
