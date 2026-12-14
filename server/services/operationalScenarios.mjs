import {demoModeActive,operationalEtbAllowed,operationalClosed} from "./operationalDemo.mjs";
import {operationalActorId} from "../utils/operationalActorId.mjs";
// AP4 authoritative SQL boundary. Caller must use verified Core transactions;
// do not combine these writes with legacy file writes.
import {isDeepStrictEqual} from "node:util";
import {registerOperationalTemplatesInTransaction} from "./operationalUnitTemplates.mjs";
import {discardUnconfirmedRegionalEtb,syncOperationalEtbInTransaction} from "./operationalEtbRepository.mjs";
import {randomUUID} from "node:crypto";
import {etbActorLabel} from "../utils/etbAutomation.mjs";
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
function required(value,label,max=200){
  if(typeof value!=="string"||!value.trim()||value.length>max||value.includes("\0"))throw fail(label+" ungültig");
  return value;
}
function generationId(value){
  if(typeof value!=="string"||!uuidPattern.test(value))throw fail("Startgeneration ungültig");
  return value;
}
function actorIdentity(actor){
  return [required(operationalActorId(actor?.id),"Benutzer-ID"),required(actor?.label,"Benutzername")];
}
function rolesOf(actor){
  if(!Array.isArray(actor?.roles)||actor.roles.length===0||actor.roles.length>32)throw fail("Stabsrolle fehlt");
  return [...new Set(actor.roles.map(role=>required(role,"Stabsrolle",200)))];
}
async function lifecycleEtb(client,{id,generation,kind,at,stab,title,eventType,actor,roles}){
  // Same advisory lock as the existing ETB writer. Lock order is state
  // before ETB; the ETB service follows the same order.
  await client.query("SELECT pg_advisory_xact_lock(71356, 31)");
  const history=(await client.query("SELECT id,lifecycle_key FROM public.einfo_etb WHERE scenario_id=$1 AND lifecycle_key IN ('start','end')",[id])).rows;
  if(kind==="start"&&history.length||kind==="end"&&(history.length!==1||history[0].lifecycle_key!=="start"||history[0].id!==generation))throw fail("Inkonsistenter ETB-Lebenszyklus",409);
  const nr=(await client.query("SELECT COALESCE(MAX(nr),0)+1 AS nr FROM public.einfo_etb WHERE scenario_id=$1",[id])).rows[0].nr;
  const sender=etbActorLabel(actor[1],roles,actor[0]);
  const payload=kind==="start"?{kind,lifecycleStartedAt:new Date(at).toISOString()}:{kind};
  await client.query(`INSERT INTO public.einfo_etb
    (id,scenario_id,nr,direction,address,information,notes,stab,event,actor_id,actor_name,actor_roles,request_id,request_payload,lifecycle_key,sender,event_time)
    VALUES($1,$2,$3,'intern',$13,$4,'',$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14)`,
    [kind==="start"?generation:randomUUID(),id,nr,kind==="start"?`Stabsarbeit aufgenommen${eventType?" – Katastrophenkategorie: "+eventType:""}`:"Stabsarbeit beendet",
      stab,title,...actor,roles,randomUUID(),JSON.stringify(payload),kind,sender,kind==="start"?at:null]);
}
async function state(client,lock=" FOR SHARE"){
  // Lock first, then read the referenced row in a new statement. Under
  // READ COMMITTED a concurrent start may change the pointer while we wait;
  // a single joined SELECT would still have the old join snapshot.
  const {rows}=await client.query("SELECT active,scenario_id,generation,changed_at,demo_started_at FROM public.scenario_state WHERE singleton=true"+lock);
  if(rows.length!==1)throw fail("Stabsstatus fehlt",503);
  const row=rows[0];
  const result=row.scenario_id===null?null:(await client.query("SELECT status,started_at,ended_at,title,stab,exercise,event_type,initial_situation,weather,details FROM public.scenarios WHERE id=$1",[row.scenario_id])).rows[0];
  if((row.scenario_id!==null&&!result)||(row.active && (result?.status!=="active"||!row.generation||!result.started_at||result.ended_at))||
      (!row.active&&result?.status==="active")||(!row.active&&result?.status==="planned"&&(row.generation||result.started_at||result.ended_at)))throw fail("Inkonsistenter Stabsstatus",503);
  return {...row,status:result?.status??null,started_at:result?.started_at??null,ended_at:result?.ended_at??null,title:result?.title??null,stab:result?.stab??null,exercise:result?.exercise??false,event_type:result?.event_type??null,initial_situation:result?.initial_situation??null,weather:result?.weather??null,details:result?.details??{}};
}
async function audit(client,id,actor,action,generation,snapshot){
  await client.query(`INSERT INTO public.operational_audit
    (scenario_id,actor_id,actor_label,entity_type,entity_id,action,correlation_id,snapshot)
    VALUES($1,$2,$3,'scenario',$1,$4,$5,$6::jsonb)`,[id,...actor,action,generation,JSON.stringify(snapshot)]);
}
// Shared by ordinary scenario start and the AP6 archive-and-start transaction.
export function normalizeOperationalStart({id,generation,title,stab,exercise,eventType=null,initialSituation=null,weather=null,details={},actor}){
  required(id,"Ereignis-ID");generationId(generation);required(title,"Einsatztitel",1000);required(stab,"Dienststelle");
  if(typeof exercise!=="boolean")throw fail("Übungsstatus ungültig");
  const identity=actorIdentity(actor),roles=rolesOf(actor);
  if(!details||Array.isArray(details)||Object.getPrototypeOf(details)!==Object.prototype)throw fail("Szenariometadaten ungültig");
  const serializedDetails=JSON.stringify(details);
  if(serializedDetails.length>500000)throw fail("Szenariometadaten zu groß");
  const data={title,stab,exercise,event_type:eventType,initial_situation:initialSituation,weather,details};
  return {id,generation,title,stab,exercise,eventType,initialSituation,weather,serializedDetails,data,identity,roles};
}
// The caller owns the singleton lifecycle lock and validates the current scope.
export async function insertOperationalStart(client,command,{prepared=false}={}){
  const {id,generation,title,stab,exercise,eventType,initialSituation,weather,serializedDetails,data,identity,roles}=command;
  const created=prepared?await client.query(`UPDATE public.scenarios SET title=$2,stab=$3,exercise=$4,event_type=$5,initial_situation=$6,weather=$7::jsonb,details=$8::jsonb,status='active',started_at=clock_timestamp()
    WHERE id=$1 AND status='planned' RETURNING started_at`,[id,title,stab,exercise,eventType,initialSituation,weather===null?null:JSON.stringify(weather),serializedDetails]):
    await client.query(`INSERT INTO public.scenarios(id,title,stab,exercise,event_type,initial_situation,weather,details,status,started_at)
    VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,'active',clock_timestamp()) RETURNING started_at`,
    [id,title,stab,exercise,eventType,initialSituation,weather===null?null:JSON.stringify(weather),serializedDetails]);
  if(created.rowCount!==1)throw fail("Vorbereiteter Arbeitsbereich fehlt",409);
  if(!prepared)await client.query("INSERT INTO public.scenario_sequences(scenario_id) VALUES($1)",[id]);
  await client.query("UPDATE public.scenario_state SET scenario_id=$1,active=true,generation=$2,changed_at=clock_timestamp() WHERE singleton",[id,generation]);
  await lifecycleEtb(client,{id,generation,kind:"start",at:created.rows[0].started_at,stab,title,eventType,actor:identity,roles});
  await audit(client,id,identity,"start",generation,{...data,actorRoles:roles});
  return state(client);
}
export function createOperationalScenarios({transaction}){
  if(typeof transaction!=="function")throw new TypeError("Core transaction required");
  async function read({lock=true}={}){return transaction(client=>state(client,lock?" FOR SHARE":""));}
  // An explicit normal-operation workspace is not a Stabsstart. Initialsetup
  // will call this only after the requested archive/reset has completed.
  // It has no ETB boundary or generation; never synthesize a scenario from
  // a timestamp or turn a normal-operation request into an active Stab.
  async function prepareNormal({id,title,stab,actor,templates=[]}){
    required(id,"Arbeitsbereich-ID");required(title,"Arbeitsbereichstitel",1000);required(stab,"Dienststelle");
    const identity=actorIdentity(actor);
    return transaction(async client=>{
      const current=await state(client," FOR UPDATE");
      if(current.active)throw fail("Stab bereits aktiv",409);
      if(current.status==="planned"){
        if(current.scenario_id!==id||current.title!==title||current.stab!==stab)throw fail("Normalbetrieb bereits vorbereitet",409);
        return current;
      }
      if((await client.query("SELECT 1 FROM public.scenarios WHERE id=$1 UNION ALL SELECT 1 FROM public.initialsetup_history WHERE previous_scenario_id=$1 OR new_scenario_id=$1 UNION ALL SELECT 1 FROM public.archived_scope_ids WHERE kind='scenario' AND value=$1",[id])).rowCount)throw fail("Arbeitsbereich-ID bereits vergeben",409);
      await client.query("INSERT INTO public.scenarios(id,title,stab,exercise,status) VALUES($1,$2,$3,false,'planned')",[id,title,stab]);
      await client.query("INSERT INTO public.scenario_sequences(scenario_id) VALUES($1)",[id]);
      await client.query("UPDATE public.scenario_state SET scenario_id=$1,active=false,generation=NULL,changed_at=clock_timestamp() WHERE singleton",[id]);
      await audit(client,id,identity,"prepare-normal",null,{title,stab});
      await registerOperationalTemplatesInTransaction(client,id,templates,actor);
      return state(client);
    });
  }
  async function start(input){
    const command=normalizeOperationalStart(input);
    const {id,generation}=command;
    return transaction(async client=>{
      const current=await state(client," FOR UPDATE");
      if(current.active){
        if(current.scenario_id!==id||current.generation!==generation)throw fail("Stab bereits aktiv",409);
        const original=(await client.query("SELECT snapshot FROM public.operational_audit WHERE scenario_id=$1 AND entity_type='scenario' AND action='start' AND correlation_id=$2",[id,generation])).rows[0]?.snapshot;
        const keys=Object.keys(command.data);
        if(!original||!keys.every(key=>isDeepStrictEqual(command.data[key],original[key])))throw fail("Abweichender Startauftrag",409);
        return current;
      }
      const existing=await client.query("SELECT 1 FROM public.scenarios WHERE id=$1 UNION ALL SELECT 1 FROM public.initialsetup_history WHERE previous_scenario_id=$1 OR new_scenario_id=$1 UNION ALL SELECT 1 FROM public.archived_scope_ids WHERE kind='scenario' AND value=$1",[id]);
      if(existing.rowCount)throw fail("Ereignis-ID bereits vergeben",409);
      const oldGeneration=await client.query("SELECT 1 FROM public.operational_audit WHERE entity_type='scenario' AND action='start' AND correlation_id=$1 UNION ALL SELECT 1 FROM public.initialsetup_history WHERE previous_generation=$1 OR new_generation=$1 UNION ALL SELECT 1 FROM public.archived_scope_ids WHERE kind='generation' AND value=$1::uuid::text",[generation]);
      if(oldGeneration.rowCount)throw fail("Startgeneration bereits vergeben",409);
      return insertOperationalStart(client,command);
    });
  }
  async function end({id,generation,actor,etbPolicy=null}){
    required(id,"Ereignis-ID");generationId(generation);const identity=actorIdentity(actor),roles=rolesOf(actor);
    return transaction(async client=>{
      const current=await state(client," FOR UPDATE");
      if(current.scenario_id!==id||current.generation!==generation)throw fail("Veralteter Stabsstatus",409);
      if(!current.active){
        if(current.status==="ended")return current;
        throw fail("Stab nicht aktiv",409);
      }
      if(etbPolicy)await syncOperationalEtbInTransaction(client,current,etbPolicy.rules,etbPolicy.version);
      await client.query("UPDATE public.scenarios SET status='ended',ended_at=clock_timestamp() WHERE id=$1",[id]);
      await client.query("UPDATE public.scenario_state SET active=false,changed_at=clock_timestamp() WHERE singleton");
      await lifecycleEtb(client,{id,generation,kind:"end",stab:current.stab,title:current.title,actor:identity,roles});
      await discardUnconfirmedRegionalEtb(client,id);
      await audit(client,id,identity,"end",generation,{status:"ended",title:current.title,stab:current.stab,actorRoles:roles});
      return state(client);
    });
  }
  async function setDemoMode({scope,actor,enabled,etbPolicy}){
    if(typeof enabled!=="boolean")throw fail("Demomodus ungültig");
    const identity=actorIdentity(actor);
    return transaction(async client=>{
      const current=await state(client," FOR UPDATE");
      if(scope?.id!==current.scenario_id||scope?.generation!==current.generation)
        throw fail("Arbeitsbereich oder Startgeneration veraltet",409);
      if(demoModeActive(current)===enabled)return {...current,demoChanged:false};
      if(current.scenario_id&&!enabled&&!current.active&&etbPolicy)
        await syncOperationalEtbInTransaction(client,current,etbPolicy.rules,etbPolicy.version);
      await client.query("UPDATE public.scenario_state SET demo_started_at=CASE WHEN $1::boolean THEN clock_timestamp() ELSE NULL END WHERE singleton",[enabled]);
      // Without a workspace there is no Core audit foreign key; the technical Config audit still records the switch.
      if(current.scenario_id)await audit(client,current.scenario_id,identity,enabled?"demo.enable":"demo.disable",current.generation,{demoMode:enabled,actorRoles:rolesOf(actor)});
      return {...await state(client),demoChanged:true};
    });
  }
  async function updateSettings({scope,actor,patch}){
    const identity=actorIdentity(actor);
    if(!patch||Array.isArray(patch)||Object.getPrototypeOf(patch)!==Object.prototype)throw fail("Szenariometadaten ungültig");
    const allowed=["einsatztitel","ausgangslage","artDesEreignisses","geografischerBereich","zeit","wetter","infrastruktur","bbox"];
    if(Object.keys(patch).some(key=>!allowed.includes(key)))throw fail("Unbekanntes Szenariofeld");
    const input=structuredClone(patch);
    if(JSON.stringify(input).length>500000)throw fail("Szenariometadaten zu groß");
    if(Object.hasOwn(input,"bbox")&&input.bbox!==null){
      const b=input.bbox;
      if(!Array.isArray(b)||b.length!==4||!b.every(Number.isFinite)||b[0]>=b[2]||b[1]>=b[3])throw fail("Ungültige BBox");
    }
    if(Object.hasOwn(input,"einsatztitel"))required(input.einsatztitel,"Einsatztitel",1000);
    for(const key of ["ausgangslage","artDesEreignisses"]){
      if(Object.hasOwn(input,key)&&input[key]!==null&&(typeof input[key]!=="string"||input[key].includes("\0")||input[key].length>100000))throw fail("Szenariometadaten ungültig");
    }
    return transaction(async client=>{
      const current=await state(client," FOR UPDATE");
      if(!scope||!current.scenario_id||scope.id!==current.scenario_id||scope.generation!==current.generation||operationalClosed(current))throw fail("Arbeitsbereich oder Startgeneration veraltet",409);
      const next={title:current.title,initial_situation:current.initial_situation,event_type:current.event_type,weather:current.weather,details:{...current.details}};
      const columns={einsatztitel:"title",ausgangslage:"initial_situation",artDesEreignisses:"event_type",wetter:"weather"};
      for(const [key,value] of Object.entries(input)){
        if(Object.hasOwn(columns,key))next[columns[key]]=value;
        else next.details[key]=value;
      }
      if(Object.keys(next).every(key=>isDeepStrictEqual(next[key],current[key])))return current;
      await client.query("UPDATE public.scenarios SET title=$2,initial_situation=$3,event_type=$4,weather=$5::jsonb,details=$6::jsonb WHERE id=$1",
        [current.scenario_id,next.title,next.initial_situation,next.event_type,next.weather===null?null:JSON.stringify(next.weather),JSON.stringify(next.details)]);
      await audit(client,current.scenario_id,identity,"settings",current.generation,next);
      return state(client);
    });
  }
  // Hold the state lock until the caller's domain insert/history commits. No
  // sequence reservations in independent transactions; failures roll back GZ.
  // All writers take the scenario_state lock *before* entity/sequence locks.
  // mode: "active" = nur laufender Stab (ETB), "operational" = Stab oder Normalbetrieb
  // (Geschäftsbuch, Aufgaben), "board" = zusätzlich beendeter Stab (Einsatzboard,
  // Einheiten, Ressourcen/GPS, Fetcher). Vorgabe 06.12.2026: Einsatzboard und
  // Lagekarte laufen unabhängig vom Stab weiter; ETB und Geschäftsbuch bleiben zu.
  async function withScope({id,generation},fn,mode){
    if(!["active","operational","board"].includes(mode))throw new TypeError("Lifecycle mode required");
    required(id,"Ereignis-ID");
    if(generation!==null)generationId(generation);
    if(typeof fn!=="function")throw new TypeError("Domain transaction callback required");
    return transaction(async client=>{
      const current=await state(client," FOR SHARE");
      // Preserve the established invalid-generation response outside demo mode.
      if(mode==="active"&&generation===null&&!demoModeActive(current))generationId(generation);
      const active=operationalEtbAllowed(current)&&current.generation===generation;
      const normal=mode!=="active"&&!current.active&&current.status==="planned"&&generation===null&&current.generation===null;
      const ended=current.scenario_id===id&&current.status==="ended"&&!current.active&&current.generation===generation;
      if(ended&&mode!=="board"&&operationalClosed(current))
        throw Object.assign(fail("Stab beendet: Einsatztagebuch, Geschäftsbuch und Aufgaben sind abgeschlossen. Einsatzboard und Lagekarte laufen weiter.",409),{code:"EINFO_WORKSPACE_ENDED"});
      if(current.scenario_id!==id||(!active&&!normal&&!ended))throw fail("Arbeitsbereich oder Startgeneration veraltet",409);
      const next=async kind=>{
        const column=kind==="gz"?"next_gz":kind==="incident"?"next_incident":null;
        if(!column)throw fail("Nummernkreis ungültig");
        const result=await client.query(`UPDATE public.scenario_sequences SET ${column}=${column}+1
          WHERE scenario_id=$1 AND ${column} < 9007199254740991 RETURNING ${column}-1 AS value`,[id]);
        if(result.rowCount!==1)throw fail("Nummernkreis fehlt oder erschöpft",503);
        return Number(result.rows[0].value);
      };
      return fn({client,next,scenario:current});
    });
  }
  const withActive=(scope,fn)=>withScope(scope,fn,"active");
  const withOperational=(scope,fn)=>withScope(scope,fn,"operational");
  const withBoard=(scope,fn)=>withScope(scope,fn,"board");
  return Object.freeze({read,prepareNormal,start,end,setDemoMode,updateSettings,withActive,withOperational,withBoard});
}
