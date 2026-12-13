import {demoModeActive,operationalEtbAllowed,operationalEtbStart} from "../services/operationalDemo.mjs";
import {regionalDescription} from "../services/regionalEtbEvaluation.mjs";
import {AsyncLocalStorage} from "node:async_hooks";
import {createOperationalScenarios} from "../services/operationalScenarios.mjs";
import {createOperationalIncidents} from "../services/operationalIncidents.mjs";
import {createOperationalProtocol} from "../services/operationalProtocol.mjs";
import {projectOperationalCard} from "../services/operationalBoardProjection.mjs";
import {etbFields,findRegionalEtbEntry,syncOperationalEtbInTransaction} from "../services/operationalEtbRepository.mjs";
import { ETB_RULES, validateRules, eventInActiveWindow, etbActorLabel, etbSourceSender } from "./etbAutomation.mjs";
import { randomUUID } from "node:crypto";

export const ETB_COLUMNS = ["LFD. NR.","DATUM","UHRZEIT","EIN","AUS","ABSENDER / EMPFÄNGER DER INFORMATION","INFORMATION","ANMERKUNGEN","DIENSTSTELLE","EREIGNIS"];
const dateFormat = new Intl.DateTimeFormat("de-AT",{timeZone:"Europe/Vienna",day:"2-digit",month:"2-digit",year:"numeric"});
const timeFormat = new Intl.DateTimeFormat("de-AT",{timeZone:"Europe/Vienna",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
function csvCell(value) {
  let s=String(value??"").replace(/\r\n|\r|\n/g,"\r\n");
  if (/^[\x00-\x20]*[=+\-@]/.test(s) || /^[\t\r\n]/.test(s)) s="'"+s;
  return /[;"\r\n]/.test(s)?'"'+s.replaceAll('"','""')+'"':s;
}
// Preserve the recorded source for historic entries without mutating their original rows.
export function etbSender(row) {
  if(String(row.sender??"").trim())return String(row.sender).trim();
  if(row.direction==="ein"&&String(row.address??"").trim())return String(row.address).trim();
  if(row.source_mode&&row.request_payload?.rule)return etbSourceSender(row.request_payload);
  if(row.direction==="intern"&&String(row.address??"").trim())return String(row.address).trim();
  return etbActorLabel(row.actor_name,row.actor_roles,row.actor_id);
}
function withSender(row) {
  const sender=etbSender(row);
  return {...row,sender,address:row.direction==="intern"?sender:row.address};
}
export function etbActorSender(user) {
  return etbActorLabel(user?.displayName||user?.username,[user?.role,...(Array.isArray(user?.roles)?user.roles:[])],user?.id);
}
// Older source entries embedded technical provenance in the notes column. It
// remains in the immutable source payload; only the user's remarks are displayed.
export function etbDisplayNotes(row) {
  const notes=String(row.notes??"");
  const source=String(row.request_payload?.notes??"");
  if(!row.source_mode||!source||(row.revision??0)>0)return notes;
  if(notes===source)return "";
  return notes.startsWith(source+"; ")?notes.slice(source.length+2):notes;
}
// The synchronization boundary is technical lifecycle metadata, not the
// editable Ereigniszeit shown in the journal. For rows created before this
// change, the first revision records the original event_time (including null).
function lifecycleStartBoundary(row) {
  const start = Date.parse(row?.request_payload?.lifecycleStartedAt);
  return Number.isFinite(start) ? start : null;
}
function publicEntry(row) {
  const {request_payload,...entry}=withSender(row);
  return {...entry,notes:etbDisplayNotes(row),
    ...(request_payload?.regional?{regional:request_payload.regional,regionalDescription:regionalDescription(request_payload.regional)}:{})};
}
export function etbCsv(rows) {
  // Fail closed if a caller supplies business-book records rather than ETB entries.
  if (!Array.isArray(rows) || rows.some((r,i)=>!Number.isSafeInteger(r?.nr)||r.nr<=0||(i>0&&r.nr<=rows[i-1].nr)||
    r.registered_at==null||!Number.isFinite(new Date(r.registered_at).getTime())||!["ein","aus","intern"].includes(r.direction)||
    typeof r.information!=="string"||!r.information.trim())) throw new Error("Ungültige Einsatztagebuch-Einträge");
  return "\uFEFF"+[ETB_COLUMNS,...rows.map(r=>{
    const time = new Date(r.registered_at);
    const notes=[r.gz!=null?"siehe Ablage GZ "+r.gz:"",r.event_time?"Ereigniszeit: "+dateFormat.format(new Date(r.event_time))+" "+timeFormat.format(new Date(r.event_time)):"",
      r.source_mode==="auto"?"Automatischer ETB-Eintrag":"",r.incident_id?"Einsatzstelle "+(r.incident_label||r.incident_id):"",r.correction_of?"Korrektur zu ETB "+r.correction_of:"",(r.regionalDescription|| (r.request_payload?.regional?regionalDescription(r.request_payload.regional):"")),etbDisplayNotes(r)].filter(Boolean).join("; ");
    return [r.nr,dateFormat.format(time),timeFormat.format(time),r.direction==="ein"?"x":"",r.direction==="aus"?"x":"",
      r.direction==="aus"?etbSender(r)+" → "+(r.address||"Empfänger nicht erfasst"):etbSender(r),r.information,notes,r.stab,r.event];
  })].map(row=>row.map(csvCell).join(";")).join("\r\n")+"\r\n";
}
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
function positive(value,label) {
  if(value==null||value==="")return null;
  const n=Number(value);
  if(!Number.isSafeInteger(n)||n<=0||n>2147483647)throw fail(label+" ungültig");
  return n;
}
const str=(value,max,label)=>{
  if(value!=null&&typeof value!=="string")throw fail(label+" ungültig");
  const s=(value??"").trim();
  if(s.length>max)throw fail(label+" zu lang");
  return s;
};
export function validateEtbInput(body={}) {
  const direction=String(body.direction??"intern");
  if(!["ein","aus","intern"].includes(direction))throw fail("Richtung ungültig");
  const address=str(body.address,1000,"Absender/Empfänger");
  if(direction!=="intern"&&!address)throw fail("Absender/Empfänger erforderlich");
  const information=str(body.information,10000,"Information");
  const gz=positive(body.gz,"GZ");
  if(!information)throw fail("Eigenständige ETB-Information erforderlich; GZ ist nur ein Verweis");
  let eventTime=null;
  if(body.eventTime){
    if(typeof body.eventTime!=="string"||!/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(body.eventTime)||!Number.isFinite(Date.parse(body.eventTime)))throw fail("Ereigniszeit ungültig");
    eventTime=new Date(body.eventTime).toISOString();
  }
  const requestId=str(body.requestId,100,"Vorgangs-ID");
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId))throw fail("Vorgangs-ID erforderlich");
  return {direction,address:direction==="intern"?"":address,information,notes:str(body.notes,10000,"Anmerkungen"),
    gz,eventTime,correctionOf:positive(body.correctionOf,"ETB-Nummer"),requestId,
    scenarioId:str(body.scenarioId,200,"Ereignis-ID")||null,gzId:str(body.gzId,200,"Meldungs-ID")||null,incidentId:str(body.incidentId,200,"Einsatzstellen-ID")||null};
}

export function createEtbService({withConfigClient,withTransaction}) {
  if(typeof withTransaction!=="function")throw TypeError("Core transaction required");
  const runtimeScope=new AsyncLocalStorage();
  // The SQL path owns the lifecycle lock before taking the ETB advisory
  // lock and keeps both until all source/entry operations have completed.
  const scoped=(work,{scope,write=false}={})=>{
    const expected=scope&&Object.freeze({id:scope.id,generation:scope.generation});
    return withTransaction(async db=>{
      const scenarios=createOperationalScenarios({transaction:fn=>fn(db)});
      const state=await scenarios.read();
      if(write&&(!expected||!operationalEtbAllowed(state)||expected.id!==state.scenario_id||expected.generation!==state.generation))
        throw fail("Arbeitsbereich oder Startgeneration veraltet oder Stab nicht aktiv",409);
      return runtimeScope.run({db,state,scenarios},work);
    });
  };
  const currentContext=()=>{
    const state=runtimeScope.getStore()?.state;
    if(!state)throw Error("ETB ohne Core-Lebenszykluskontext");
    return {scenarioId:state.scenario_id,einsatztitel:state.title,stab:state.stab};
  };
  const transaction=async fn=>{
    const db=runtimeScope.getStore()?.db;
    if(!db)throw Error("ETB ohne Core-Transaktionskontext");
    await db.query("SELECT pg_advisory_xact_lock(71356, 31)");
    return fn(db);
  };

  async function lifecycleWindow(context) {
    if (!context.scenarioId) return {status:"no-scenario"};
    const state=runtimeScope.getStore()?.state;
    if(!state)throw Error("ETB ohne Core-Lebenszykluskontext");
    if(!state.active&&demoModeActive(state)){
      const start=operationalEtbStart(state);
      if(!Number.isFinite(start)||start>Date.now())throw fail("Inkonsistenter Demomodus",503);
      return {status:"active",start,generation:state.generation,demo:true};
    }
    if(!state.active)return {status:state.status==="ended"?"ended":"inactive"};
    const start=new Date(state.started_at).getTime();
    if(state.scenario_id!==context.scenarioId||!state.generation||!Number.isFinite(start)||start>Date.now())
      throw fail("Inkonsistenter Stabsstatus",503);
    return {status:"active",start,generation:state.generation};
  }
  async function activeWindow(db, context) {
    const state=await lifecycleWindow(context);
    if(state.status!=="active"||state.demo)return state;
    const rows=(await db.query("SELECT id,lifecycle_key,request_payload FROM public.einfo_etb WHERE scenario_id=$1 AND lifecycle_key IN ('start','end')",[context.scenarioId])).rows;
    if(rows.some(row=>row.lifecycle_key==="end"))return {status:"ended"};
    const start=rows.find(row=>row.lifecycle_key==="start");
    const boundary=lifecycleStartBoundary(start);
    if (!start||String(start.id)!==state.generation||boundary===null||boundary>state.start) return {status:"inactive"};
    return state;
  }
  async function requireActive(db, context) {
    const window=await activeWindow(db,context);
    if(window.status!=="active")throw fail("Stab ist nicht hochgefahren",409);
    return window;
  }
  async function writableLocked(context) {
    if((await lifecycleWindow(context)).status!=="active")return false;
    return transaction(async db=>(await activeWindow(db,context)).status==="active");
  }
  async function list() { return scoped(listLocked); }
  async function listLocked() {
    const context=await currentContext();
    const state=runtimeScope.getStore()?.state;
    const scope={scope:{id:state.scenario_id,generation:state.generation}};
    if(!context.scenarioId)return {context,entries:[],writable:false,...scope};
    const entries=await transaction(async db=>(await db.query(
      `SELECT ${etbFields} FROM public.einfo_etb WHERE scenario_id=$1 ORDER BY nr`,[context.scenarioId])).rows);
    return {context,entries:entries.map(publicEntry),writable:await writableLocked(context),...scope};
  }
  async function withAttachmentEntry(id,scenarioId,fn,{write=false,scope}={}) {
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)||!scenarioId||typeof scenarioId!=="string")throw fail("Ungültiger ETB-Anhangsbezug");
    return scoped(async()=>{
      const context=await currentContext();
      if(context.scenarioId!==scenarioId)throw fail("Einsatz wurde gewechselt",409);
      const row=await transaction(async db=>{
        if(write)await requireActive(db,context);
        return (await db.query("SELECT id,scenario_id,nr FROM public.einfo_etb WHERE scenario_id=$1 AND id=$2",[scenarioId,id])).rows[0];
      });
      if(!row)throw fail("ETB-Eintrag nicht gefunden",404);
      return fn(row);
    },{scope,write});
  }
  async function add(body,user,scope) {
    const input=validateEtbInput(body);
    return scoped(()=>addLocked(input,user),{scope,write:true});
  }
  async function addLocked(input,user) {
    const context=await currentContext();
    if(!context.scenarioId)throw fail("Zuerst einen Einsatz eröffnen",409);
    if(!input.scenarioId||input.scenarioId!==context.scenarioId)throw fail("Einsatz wurde gewechselt. Fenster neu öffnen.",409);
    if((await lifecycleWindow(context)).status!=="active")throw fail("Stab ist nicht hochgefahren",409);
    const actorId=String(user?.id??"");
    if(!actorId)throw fail("Nicht angemeldet",401);
    const roleId=r=>typeof r==="string"?r:r?.id;
    const roles=[...new Set([user.role,...(Array.isArray(user.roles)?user.roles:[])].map(roleId).filter(Boolean))];
    // The Core lifecycle lock also protects stable incident and GZ references.
    const incident=input.incidentId?await (async()=>{
      const {db,scenarios}=runtimeScope.getStore();
      const incidents=createOperationalIncidents({scenarios,transaction:fn=>fn(db)});
      const rows=await incidents.list({scenarioId:context.scenarioId,incidentId:input.incidentId,includeArchived:true});
      const row=rows.find(candidate=>candidate.id===input.incidentId);
      if(!row)return null;
      const card=projectOperationalCard(row);
      return {id:card.id,label:card.humanId};
    })():null;
    return transaction(async db=>{
      if((await currentContext()).scenarioId!==context.scenarioId)throw fail("Einsatz wurde gewechselt",409);
      await requireActive(db,context);
      const replay=(await db.query(`SELECT ${etbFields} FROM public.einfo_etb WHERE scenario_id=$1 AND actor_id=$2 AND request_id=$3`,
        [context.scenarioId,actorId,input.requestId])).rows[0];
      if(replay){
        // jsonb field comparison is structural in SQL (not dependent on object key order).
        const same=(await db.query("SELECT jsonb_strip_nulls(request_payload)=jsonb_strip_nulls($2::jsonb) AS same FROM public.einfo_etb WHERE id=$1",[replay.id,JSON.stringify(input)])).rows[0]?.same;
        if(!same)throw fail("Vorgangs-ID bereits verwendet",409);
        return {entry:withSender(replay),replay:true};
      }
      if(input.incidentId&&!incident)throw fail("Einsatzstelle nicht gefunden",404);
      let source=null;
      if(input.gz!==null){
        const {scenarios}=runtimeScope.getStore();
        const protocol=createOperationalProtocol({scenarios,transaction:fn=>fn(db)});
        [source]=await protocol.listByGz({scenarioId:context.scenarioId,numbers:[input.gz]});
        if(!source||!source.id||(input.gzId&&source.id!==input.gzId)||(source.businessContext?.scenarioId&&source.businessContext.scenarioId!==context.scenarioId))
          throw fail("Geschäftszahl gehört nicht zum aktuellen Einsatz",404);
      }
      if(input.correctionOf!==null){
        const r=await db.query("SELECT 1 FROM public.einfo_etb WHERE scenario_id=$1 AND nr=$2",[context.scenarioId,input.correctionOf]);
        if(!r.rowCount)throw fail("ETB-Eintrag für Korrektur nicht gefunden",404);
      }
      const information=input.information;
      const sender=input.direction==="ein"?input.address:etbActorSender(user);
      const nr=(await db.query("SELECT COALESCE(MAX(nr),0)+1 AS nr FROM public.einfo_etb WHERE scenario_id=$1",[context.scenarioId])).rows[0].nr;
      const result=await db.query(`INSERT INTO public.einfo_etb
        (id,scenario_id,nr,event_time,direction,address,information,notes,gz,gz_id,correction_of,stab,event,actor_id,actor_name,actor_roles,request_id,request_payload,incident_id,incident_label,sender)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb,$19,$20,$21) RETURNING ${etbFields}`,
        [randomUUID(),context.scenarioId,nr,input.eventTime,input.direction,input.direction==="intern"?sender:input.address,information,input.notes,input.gz,source?.id??null,input.correctionOf,
          context.stab??"",context.einsatztitel??"",actorId,String(user.displayName||user.username||actorId),roles,input.requestId,JSON.stringify(input),incident?.id??null,incident?.label??null,sender]);
      return {entry:result.rows[0],replay:false};
    });
  }
  async function edit(id,body,user,scope) {
    if(!user?.id)throw fail("Nicht angemeldet",401);
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))throw fail("Ungültige ETB-ID");
    if(!Number.isSafeInteger(body?.revision)||body.revision<0)throw fail("Ungültige Revision");
    const input=validateEtbInput({...body,requestId:randomUUID(),gz:null,gzId:null,incidentId:null,correctionOf:null});
    if(!input.scenarioId)throw fail("Ereignis-ID erforderlich");
    const sender=str(body.sender,1000,"Absender");
    if(!sender)throw fail("Absender erforderlich");
    if(input.direction==="ein"&&input.address!==sender)throw fail("Absender stimmt nicht überein");
    const next={direction:input.direction,sender,address:input.direction==="aus"?input.address:sender,
      information:input.information,notes:input.notes,event_time:input.eventTime};
    return scoped(async()=>{
      const context=await currentContext();
      if(context.scenarioId!==input.scenarioId)throw fail("Einsatz wurde gewechselt",409);
      return transaction(async db=>{
        await requireActive(db,context);
        const row=(await db.query(`SELECT ${etbFields} FROM public.einfo_etb WHERE scenario_id=$1 AND id=$2 FOR UPDATE`,[input.scenarioId,id])).rows[0];
        if(!row)throw fail("ETB-Eintrag nicht gefunden",404);
        if(row.revision!==body.revision)throw fail("ETB-Eintrag wurde bereits bearbeitet. Bitte aktualisieren.",409);
        const previous=withSender(row);
        const before={direction:row.direction,sender:previous.sender,address:previous.address,information:row.information,
          notes:etbDisplayNotes(row),event_time:row.event_time?new Date(row.event_time).toISOString():null};
        if(Object.keys(next).every(key=>next[key]===before[key]))return {entry:publicEntry(row)};
        // Preserve registration, source, request payload and references; save the
        // complete editable before/after snapshots and editor atomically.
        const revision={revision:row.revision+1,at:new Date().toISOString(),actor_id:String(user.id),actor_name:actorName(user),actor_roles:actorRoles(user),before,after:next,original_notes:row.notes};
        const updated=(await db.query(`UPDATE public.einfo_etb
          SET direction=$3,sender=$4,address=$5,information=$6,notes=$7,event_time=$8,
              revision=revision+1,revision_history=revision_history || $9::jsonb
          WHERE scenario_id=$1 AND id=$2 RETURNING ${etbFields}`,
          [input.scenarioId,id,next.direction,next.sender,next.address,next.information,next.notes,next.event_time,JSON.stringify([revision])])).rows[0];
        return {entry:publicEntry(updated)};
      });
    },{scope,write:true});
  }
  const actorName=user=>String(user?.displayName||user?.username||user?.id||"");
  const actorRoles=user=>[...new Set([user?.role,...(Array.isArray(user?.roles)?user.roles:[])].map(r=>typeof r==="string"?r:r?.id).filter(Boolean))];
  async function readRuleSet() {
    return withConfigClient(async db=>{
      const row=(await db.query("SELECT rules,version FROM public.einfo_etb_rules WHERE singleton=TRUE")).rows[0];
      if(!row||!Number.isSafeInteger(row.version)||row.version<1)throw new Error("ETB-Regelwerk fehlt");
      return {rules:validateRules(row.rules),version:row.version};
    });
  }
  async function rules() { return {...await readRuleSet(),labels:ETB_RULES}; }
  async function saveRules(value,user) {
    const next=validateRules(value);
    return scoped(async()=>{
      // Finish events with previous settings before changing the rule set.
      await syncLocked();
      return withConfigClient(async db=>{
        const row=(await db.query(`UPDATE public.einfo_etb_rules SET rules=$1::jsonb,updated_by=$2,
          updated_at=clock_timestamp(),version=version+1 WHERE singleton=TRUE RETURNING version`,
          [JSON.stringify(next),String(user.id)])).rows[0];
        if(!row)throw new Error("ETB-Regelwerk fehlt");
        return {rules:next,version:row.version,labels:ETB_RULES};
      });
    });
  }
  async function insertSourceEntry(db,context,event,mode,user,information,notes) {
    const sender=etbSourceSender(event);
    const nr=(await db.query("SELECT COALESCE(MAX(nr),0)+1 AS nr FROM public.einfo_etb WHERE scenario_id=$1",[context.scenarioId])).rows[0].nr;
    const row=(await db.query(`INSERT INTO public.einfo_etb
      (id,scenario_id,nr,event_time,direction,address,information,notes,gz,gz_id,stab,event,actor_id,actor_name,actor_roles,request_id,request_payload,incident_id,incident_label,source_key,source_mode,sender)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb,$18,$19,$20,$21,$22) RETURNING ${etbFields}`,
      [randomUUID(),context.scenarioId,nr,event.eventTime,event.direction,event.direction==="intern"?sender:event.address,information,notes,event.gz??null,event.gzId??null,
        context.stab??"",context.einsatztitel??"",mode==="auto"?"ETB-AUTOMATION":String(user.id),mode==="auto"?"ETB-Automatik":actorName(user),
        mode==="auto"?[]:actorRoles(user),randomUUID(),JSON.stringify(event),event.incidentId??null,event.incidentLabel??null,event.key,mode,sender])).rows[0];
    return row;
  }
  async function syncLocked() {
    const context=await currentContext();
    const state=await lifecycleWindow(context);
    if(state.status!=="active")return {processed:0,scenarioId:context.scenarioId,status:state.status};
    const {db,state:authoritative}=runtimeScope.getStore();
    // Keep the authoritative start boundary and rules under the ETB lock.
    return transaction(async()=>{
      const window=await activeWindow(db,context);
      if(window.status!=="active")return {processed:0,scenarioId:context.scenarioId,status:window.status};
      const {rules:policy,version}=await readRuleSet();
      const processed=await syncOperationalEtbInTransaction(db,authoritative,policy,version);
      return {processed,scenarioId:context.scenarioId,status:"active"};
    });
  }
  const sync=()=>scoped(syncLocked);
  async function proposals() {
    return scoped(async()=>{
      const context=await currentContext();
      const state=runtimeScope.getStore()?.state;
      const scope={scope:{id:state.scenario_id,generation:state.generation}};
      if(!context.scenarioId)return {scenarioId:null,proposals:[],...scope};
      return transaction(async db=>({scenarioId:context.scenarioId,...scope,proposals:(await db.query(
        "SELECT source_key,payload,created_at FROM public.einfo_etb_candidates WHERE scenario_id=$1 AND status='pending' ORDER BY payload->>'eventTime',source_key",[context.scenarioId])).rows.map(row=>({...row,payload:{...row.payload,sender:etbSourceSender(row.payload)}}))}));
    });
  }
  async function decide(body,user,scope) {
    const key=str(body?.sourceKey,200,"Quell-ID"), expected=str(body?.scenarioId,200,"Ereignis-ID");
    if(!expected||!key||!["accept","reject"].includes(body?.decision))throw fail("Ungültige Vorschlagsentscheidung");
    if(!user?.id)throw fail("Nicht angemeldet",401);
    const note=str(body.notes,9000,"Anmerkungen");
    if(body.decision==="reject"&&!note)throw fail("Begründung für Verwerfen erforderlich");
    return scoped(async()=>{
      const context=await currentContext();
      if(context.scenarioId!==expected)throw fail("Einsatz wurde gewechselt",409);
      return transaction(async db=>{
        const window=await requireActive(db,context);
        const candidate=(await db.query("SELECT status,payload FROM public.einfo_etb_candidates WHERE scenario_id=$1 AND source_key=$2 FOR UPDATE",[expected,key])).rows[0];
        if(!candidate)throw fail("Vorschlag nicht gefunden",404);
        if(candidate.status!=="pending")throw fail("Vorschlag bereits bearbeitet",409);
        if(candidate.payload?.generation!==window.generation||!eventInActiveWindow(candidate.payload,window.demo?0:window.start))throw fail("Vorschlag gehört nicht zum aktiven Stabszeitraum",409);
        let entry=null;
        if(body.decision==="accept"){
          const event=candidate.payload;
          const information=str(body.information??event.information,10000,"Information");
          if(!information)throw fail("Information erforderlich");
          entry=await insertSourceEntry(db,context,event,"proposal",user,information,note);
        }
        await db.query(`UPDATE public.einfo_etb_candidates SET status=$3,decided_at=clock_timestamp(),decided_by=$4,decision_note=$5,etb_nr=$6,
          payload=CASE WHEN payload ? 'regional' THEN payload-'regional'-'information' ELSE payload END
          WHERE scenario_id=$1 AND source_key=$2`,[expected,key,entry?"accepted":"rejected",String(user.id),note,entry?.nr??null]);
        return {entry:entry?.request_payload?.regional?publicEntry(entry):entry};
      });
    },{scope,write:true});
  }
  async function decideBatch(body,user,scope){
    const expected=str(body?.scenarioId,200,"Ereignis-ID");
    if(!expected||!Array.isArray(body?.sourceKeys)||!body.sourceKeys.length||body.sourceKeys.length>10000||body.decision!=="reject")throw fail("Ungültige Sammelentscheidung");
    if(body.sourceKeys.some(key=>typeof key!=="string"))throw fail("Ungültige Quell-ID");
    const keys=body.sourceKeys.map(key=>str(key,200,"Quell-ID"));
    if(keys.some(key=>!key)||new Set(keys).size!==keys.length)throw fail("Ungültige oder doppelte Quell-ID");
    if(!user?.id)throw fail("Nicht angemeldet",401);
    const note=str(body.notes,9000,"Anmerkungen");
    if(body.decision==="reject"&&!note)throw fail("Begründung für Verwerfen erforderlich");
    return scoped(async()=>{
      const context=await currentContext();
      if(context.scenarioId!==expected)throw fail("Einsatz wurde gewechselt",409);
      return transaction(async db=>{
        const window=await requireActive(db,context);
        const candidates=(await db.query(`SELECT source_key,status,payload FROM public.einfo_etb_candidates
          WHERE scenario_id=$1 AND source_key=ANY($2::text[]) ORDER BY payload->>'eventTime',source_key FOR UPDATE`,[expected,keys])).rows;
        if(candidates.length!==keys.length)throw fail("Mindestens ein Vorschlag wurde nicht gefunden",404);
        for(const candidate of candidates){
          if(candidate.status!=="pending")throw fail("Mindestens ein Vorschlag wurde bereits bearbeitet",409);
          if(candidate.payload?.generation!==window.generation||!eventInActiveWindow(candidate.payload,window.demo?0:window.start))throw fail("Vorschlag gehört nicht zum aktiven Stabszeitraum",409);
        }
        await db.query(`UPDATE public.einfo_etb_candidates SET status='rejected',decided_at=clock_timestamp(),decided_by=$3,decision_note=$4,etb_nr=NULL,
          payload=CASE WHEN payload ? 'regional' THEN payload-'regional'-'information' ELSE payload END
          WHERE scenario_id=$1 AND source_key=ANY($2::text[])`,[expected,keys,String(user.id),note]);
        return {ok:true,count:candidates.length};
      });
    },{scope,write:true});
  }
  async function addRegional(body,user,scope,selection){
    const id=str(body?.requestId,100,"Vorgangs-ID");
    if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)||!user?.id)throw fail("Ungültiger Übernahmeauftrag");
    const notes=str(body.notes,9000,"Beurteilung und Maßnahmen");
    const key="regional-manual:"+id;
    const replay=async(db,context)=>{
      const row=await findRegionalEtbEntry(db,context.scenarioId,key);
      if(!row)return null;
      if(row.actor_id!==String(user.id)||row.request_payload?.selection!==body.selection||row.notes!==notes)
        throw fail("Übernahmeauftrag bereits vergeben",409);
      return {entry:publicEntry(row),replay:true};
    };
    const locked=fn=>scoped(async()=>{
      const context=await currentContext();
      return transaction(async db=>{await requireActive(db,context);return fn(db,context);});
    },{scope,write:true});
    const existing=await locked(replay);
    if(existing)return existing;
    const event=await selection(scope,body.selection);
    return locked(async(db,context)=>{
      const retried=await replay(db,context);
      if(retried)return retried;
      const entry=await insertSourceEntry(db,context,{...event,key,selection:body.selection},"manual",user,event.information,notes);
      return {entry:publicEntry(entry)};
    });
  }
  const writable=()=>scoped(async()=>writableLocked(await currentContext()));
  return {writable,list,add,edit,withAttachmentEntry,rules,saveRules,sync,syncLocked,proposals,decide,decideBatch,addRegional};
}
