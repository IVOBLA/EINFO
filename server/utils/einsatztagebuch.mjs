import { readPendingStabStart } from "./stabStartTransition.mjs";
import { DEFAULT_ETB_RULES, ETB_RULES, validateRules, collectEtbEvents, scenarioStartTime, etbActorLabel, etbSourceSender } from "./etbAutomation.mjs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import fs from "node:fs/promises";
import { withScenarioLifecycleLock } from "./scenarioLifecycle.mjs";
import { captureBusinessContext } from "./geschaeftsbuch.mjs";
import { readJsonArrayStrict, withProtocolLock } from "./atomicFile.mjs";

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
  const revisions = Array.isArray(row.revision_history) ? row.revision_history : [];
  const originalEventTime = revisions.length ? revisions[0]?.before?.event_time : row.event_time;
  const original = row.request_payload?.lifecycleStartedAt ?? originalEventTime ?? row.registered_at;
  const start = new Date(original).getTime();
  if (!Number.isFinite(start)) throw new Error("Ungültiger gespeicherter ETB-Stabsbeginn");
  return start;
}
function publicEntry(row) {
  const {request_payload,...entry}=withSender(row);
  return {...entry,notes:etbDisplayNotes(row)};
}
export function etbCsv(rows) {
  // Fail closed if a caller supplies business-book records rather than ETB entries.
  if (!Array.isArray(rows) || rows.some((r,i)=>!Number.isSafeInteger(r?.nr)||r.nr<=0||(i>0&&r.nr<=rows[i-1].nr)||
    r.registered_at==null||!Number.isFinite(new Date(r.registered_at).getTime())||!["ein","aus","intern"].includes(r.direction)||
    typeof r.information!=="string"||!r.information.trim())) throw new Error("Ungültige Einsatztagebuch-Einträge");
  return "\uFEFF"+[ETB_COLUMNS,...rows.map(r=>{
    const time = new Date(r.registered_at);
    const notes=[r.gz!=null?"siehe Ablage GZ "+r.gz:"",r.event_time?"Ereigniszeit: "+dateFormat.format(new Date(r.event_time))+" "+timeFormat.format(new Date(r.event_time)):"",
      r.source_mode==="auto"?"Automatischer ETB-Eintrag":"",r.incident_id?"Einsatzstelle "+(r.incident_label||r.incident_id):"",r.correction_of?"Korrektur zu ETB "+r.correction_of:"",etbDisplayNotes(r)].filter(Boolean).join("; ");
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

export function createEtbService({dataDir,withClient,withBoardLock=fn=>fn()}) {
  // Same pool as contacts; the existing restore gate counts these HTTP requests.
  // Transaction advisory lock serializes table creation and number allocation.
  const transaction=fn=>withClient(async db=>{
    await db.query("BEGIN");
    try {
      await db.query("SELECT pg_advisory_xact_lock(71356, 31)");
      await db.query(`CREATE TABLE IF NOT EXISTS public.einfo_etb (
        id UUID PRIMARY KEY, scenario_id TEXT NOT NULL, nr INTEGER NOT NULL CHECK(nr>0),
        registered_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(), event_time TIMESTAMPTZ,
        direction TEXT NOT NULL CHECK(direction IN ('ein','aus','intern')), address TEXT NOT NULL,
        information TEXT NOT NULL CHECK(length(information)>0), notes TEXT NOT NULL,
        gz INTEGER, gz_id TEXT, correction_of INTEGER, stab TEXT NOT NULL, event TEXT NOT NULL,
        actor_id TEXT NOT NULL, actor_name TEXT NOT NULL, actor_roles TEXT[] NOT NULL,
        request_id UUID NOT NULL, request_payload JSONB NOT NULL,
        UNIQUE(scenario_id,nr), UNIQUE(scenario_id,actor_id,request_id)
      )`);
      await db.query("ALTER TABLE public.einfo_etb ADD COLUMN IF NOT EXISTS incident_id TEXT, ADD COLUMN IF NOT EXISTS incident_label TEXT, ADD COLUMN IF NOT EXISTS lifecycle_key TEXT, ADD COLUMN IF NOT EXISTS source_key TEXT, ADD COLUMN IF NOT EXISTS source_mode TEXT, ADD COLUMN IF NOT EXISTS sender TEXT, ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS revision_history JSONB NOT NULL DEFAULT '[]'::jsonb");
      await db.query(`DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.einfo_etb'::regclass AND conname='einfo_etb_sender_required') THEN
          ALTER TABLE public.einfo_etb ADD CONSTRAINT einfo_etb_sender_required CHECK(sender IS NOT NULL AND btrim(sender) <> '') NOT VALID;
        END IF;
      END; $$`);
      await db.query("CREATE UNIQUE INDEX IF NOT EXISTS einfo_etb_lifecycle_unique ON public.einfo_etb(scenario_id,lifecycle_key) WHERE lifecycle_key IS NOT NULL");
      await db.query("CREATE UNIQUE INDEX IF NOT EXISTS einfo_etb_source_unique ON public.einfo_etb(scenario_id,source_key) WHERE source_key IS NOT NULL");
      await db.query(`CREATE TABLE IF NOT EXISTS public.einfo_etb_rules (
        singleton BOOLEAN PRIMARY KEY CHECK(singleton), rules JSONB NOT NULL, updated_by TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
      )`);
      await db.query(`CREATE TABLE IF NOT EXISTS public.einfo_etb_candidates (
        scenario_id TEXT NOT NULL, source_key TEXT NOT NULL, payload JSONB NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('pending','accepted','rejected','ignored','automatic')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(), decided_at TIMESTAMPTZ,
        decided_by TEXT, decision_note TEXT, etb_nr INTEGER, PRIMARY KEY(scenario_id,source_key)
      )`);
      const result=await fn(db);
      await db.query("COMMIT");
      return result;
    } catch(err) { await db.query("ROLLBACK").catch(()=>{}); throw err; }
  });
  async function list() { return withScenarioLifecycleLock(dataDir,listLocked); }
  async function listLocked() {
    const context=await captureBusinessContext(dataDir);
    if(!context.scenarioId)return {context,entries:[]};
    const entries=await transaction(async db=>(await db.query(
      "SELECT id,scenario_id,nr,registered_at,event_time,direction,address,information,notes,gz,gz_id,correction_of,stab,event,actor_id,actor_name,actor_roles,incident_id,incident_label,lifecycle_key,source_key,source_mode,sender,request_payload,revision,revision_history FROM public.einfo_etb WHERE scenario_id=$1 ORDER BY nr",[context.scenarioId])).rows);
    return {context,entries:entries.map(publicEntry)};
  }
  async function withAttachmentEntry(id,scenarioId,fn) {
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)||!scenarioId||typeof scenarioId!=="string")throw fail("Ungültiger ETB-Anhangsbezug");
    return withScenarioLifecycleLock(dataDir,async()=>{
      const context=await captureBusinessContext(dataDir);
      if(context.scenarioId!==scenarioId)throw fail("Einsatz wurde gewechselt",409);
      const row=await transaction(async db=>(await db.query("SELECT id,scenario_id,nr FROM public.einfo_etb WHERE scenario_id=$1 AND id=$2",[scenarioId,id])).rows[0]);
      if(!row)throw fail("ETB-Eintrag nicht gefunden",404);
      return fn(row);
    });
  }
  async function add(body,user) {
    const input=validateEtbInput(body);
    return withScenarioLifecycleLock(dataDir,()=>addLocked(input,user));
  }
  async function addLocked(input,user) {
    const context=await captureBusinessContext(dataDir);
    if((await readPendingStabStart(dataDir))?.config.scenarioId===context.scenarioId)
      throw fail("Stabsstart noch nicht abgeschlossen",409);
    if(!context.scenarioId)throw fail("Zuerst einen Einsatz eröffnen",409);
    if(input.scenarioId&&input.scenarioId!==context.scenarioId)throw fail("Einsatz wurde gewechselt. Fenster neu öffnen.",409);
    const actorId=String(user?.id??"");
    if(!actorId)throw fail("Nicht angemeldet",401);
    const roleId=r=>typeof r==="string"?r:r?.id;
    const roles=[...new Set([user.role,...(Array.isArray(user.roles)?user.roles:[])].map(roleId).filter(Boolean))];
    const protocolFile=path.join(dataDir,"protocol.json");
    // Do not nest board and protocol locks; lifecycle lock protects the event boundary.
    const incident=input.incidentId?await withBoardLock(async()=>{
      let board;
      try{board=JSON.parse(await fs.readFile(path.join(dataDir,"board.json"),"utf8"));}
      catch(error){if(error.code==="ENOENT")return null;throw error;}
      const cards=Object.values(board.columns||{}).flatMap(col=>Array.isArray(col.items)?col.items:[]);
      const card=cards.find(x=>String(x.id)===input.incidentId);
      if(!card)return null;
      return {id:String(card.id),label:String(card.humanId||card.id)};
    }):null;
    // Lock the GZ snapshot against simultaneous edits or reset while resolving the reference.
    return withProtocolLock(protocolFile,()=>transaction(async db=>{
      if((await captureBusinessContext(dataDir)).scenarioId!==context.scenarioId)throw fail("Einsatz wurde gewechselt",409);
      const replay=(await db.query("SELECT * FROM public.einfo_etb WHERE scenario_id=$1 AND actor_id=$2 AND request_id=$3",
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
        const records=await readJsonArrayStrict(protocolFile,{allowMissing:false});
        source=records.find(x=>Number(x.nr)===input.gz);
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
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb,$19,$20,$21) RETURNING *`,
        [randomUUID(),context.scenarioId,nr,input.eventTime,input.direction,input.direction==="intern"?sender:input.address,information,input.notes,input.gz,source?.id??null,input.correctionOf,
          context.stab??"",context.einsatztitel??"",actorId,String(user.displayName||user.username||actorId),roles,input.requestId,JSON.stringify(input),incident?.id??null,incident?.label??null,sender]);
      return {entry:result.rows[0],replay:false};
    }));
  }
  async function edit(id,body,user) {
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
    return withScenarioLifecycleLock(dataDir,async()=>{
      const context=await captureBusinessContext(dataDir);
      if(context.scenarioId!==input.scenarioId)throw fail("Einsatz wurde gewechselt",409);
      return transaction(async db=>{
        const row=(await db.query("SELECT * FROM public.einfo_etb WHERE scenario_id=$1 AND id=$2 FOR UPDATE",[input.scenarioId,id])).rows[0];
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
          WHERE scenario_id=$1 AND id=$2 RETURNING *`,
          [input.scenarioId,id,next.direction,next.sender,next.address,next.information,next.notes,next.event_time,JSON.stringify([revision])])).rows[0];
        return {entry:publicEntry(updated)};
      });
    });
  }
  // Lifecycle router holds the same lock over the reset, scenario file and state change.
  // Preflight the database before any destructive reset.
  const preflight=()=>transaction(async()=>undefined);
  async function recordLifecycleLocked(kind,user,context,startedAt=null) {
    if(!["start","end"].includes(kind)||!context?.scenarioId)throw fail("Ungültiger ETB-Lebenszyklus",409);
    const information=kind==="start"?"Stabsarbeit aufgenommen":"Stabsarbeit beendet";
    return transaction(async db=>{
      const existing=(await db.query("SELECT * FROM public.einfo_etb WHERE scenario_id=$1 AND lifecycle_key=$2",[context.scenarioId,kind])).rows[0];
      if(existing)return {entry:withSender(existing),replay:true};
      const nr=(await db.query("SELECT COALESCE(MAX(nr),0)+1 AS nr FROM public.einfo_etb WHERE scenario_id=$1",[context.scenarioId])).rows[0].nr;
      const result=await db.query(`INSERT INTO public.einfo_etb
        (id,scenario_id,nr,direction,address,information,notes,stab,event,actor_id,actor_name,actor_roles,request_id,request_payload,lifecycle_key,sender,event_time)
        VALUES($1,$2,$3,'intern',$13,$4,'',$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14) RETURNING *`,
        [randomUUID(),context.scenarioId,nr,information,context.stab??"",context.einsatztitel??"",String(user.id),String(user.displayName||user.id),user.roles||[],randomUUID(),JSON.stringify(kind==="start"?{kind,lifecycleStartedAt:startedAt}:{kind}),kind,etbActorSender(user),kind==="start"?startedAt:null]);
      return {entry:result.rows[0],replay:false};
    });
  }
  const actorName=user=>String(user?.displayName||user?.username||user?.id||"");
  const actorRoles=user=>[...new Set([user?.role,...(Array.isArray(user?.roles)?user.roles:[])].map(r=>typeof r==="string"?r:r?.id).filter(Boolean))];
  async function getRulesDb(db) {
    const row=(await db.query("SELECT rules FROM public.einfo_etb_rules WHERE singleton=TRUE")).rows[0];
    return row?validateRules(row.rules):{...DEFAULT_ETB_RULES};
  }
  async function rules() { return transaction(async db=>({rules:await getRulesDb(db),labels:ETB_RULES})); }
  async function saveRules(value,user) {
    const next=validateRules(value);
    return withScenarioLifecycleLock(dataDir,async()=>{
      // Apply previous settings to already committed events before changing policy.
      await syncLocked();
      return transaction(async db=>{
        await db.query(`INSERT INTO public.einfo_etb_rules(singleton,rules,updated_by) VALUES(TRUE,$1::jsonb,$2)
          ON CONFLICT(singleton) DO UPDATE SET rules=EXCLUDED.rules,updated_by=EXCLUDED.updated_by,updated_at=clock_timestamp()`,
          [JSON.stringify(next),String(user.id)]);
        return {rules:next,labels:ETB_RULES};
      });
    });
  }
  async function insertSourceEntry(db,context,event,mode,user,information,notes) {
    const sender=etbSourceSender(event);
    const nr=(await db.query("SELECT COALESCE(MAX(nr),0)+1 AS nr FROM public.einfo_etb WHERE scenario_id=$1",[context.scenarioId])).rows[0].nr;
    const row=(await db.query(`INSERT INTO public.einfo_etb
      (id,scenario_id,nr,event_time,direction,address,information,notes,gz,gz_id,stab,event,actor_id,actor_name,actor_roles,request_id,request_payload,incident_id,incident_label,source_key,source_mode,sender)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb,$18,$19,$20,$21,$22) RETURNING *`,
      [randomUUID(),context.scenarioId,nr,event.eventTime,event.direction,event.direction==="intern"?sender:event.address,information,notes,event.gz??null,event.gzId??null,
        context.stab??"",context.einsatztitel??"",mode==="auto"?"ETB-AUTOMATION":String(user.id),mode==="auto"?"ETB-Automatik":actorName(user),
        mode==="auto"?[]:actorRoles(user),randomUUID(),JSON.stringify(event),event.incidentId??null,event.incidentLabel??null,event.key,mode,sender])).rows[0];
    return row;
  }
  async function syncLocked() {
    const context=await captureBusinessContext(dataDir);
    if(!context.scenarioId)return {processed:0,scenarioId:null,status:"no-scenario"};
    const pending=await readPendingStabStart(dataDir);
    if(pending?.config.scenarioId===context.scenarioId)
      return {processed:0,scenarioId:context.scenarioId,status:"start-pending"};
    const window=await transaction(async db=>{
      const rows=(await db.query("SELECT lifecycle_key,registered_at,event_time,request_payload,revision_history FROM public.einfo_etb WHERE scenario_id=$1 AND lifecycle_key IN ('start','end')",[context.scenarioId])).rows;
      if(rows.some(r=>r.lifecycle_key==="end"))return {status:"ended",start:null};
      const row=rows.find(r=>r.lifecycle_key==="start");
      if(row)return {status:"active",start:lifecycleStartBoundary(row)};
      // Upgrade/old scenario: its immutable timestamp is a valid boundary
      // even when no ETB lifecycle entry exists. Do not invent a lifecycle entry.
      const start=scenarioStartTime(context.scenarioId);
      return {status:start===null?"messages-only":"existing-scenario",start};
    });
    const result={processed:0,scenarioId:context.scenarioId,status:window.status};
    if(window.status==="ended")return result;
    const events=await collectEtbEvents(dataDir,context,window.start,withBoardLock);
    if(!events.length)return result;
    return transaction(async db=>{
      const policy=await getRulesDb(db);
      // Read processed keys once; no write or numbering for already observed events.
      const seen=new Set((await db.query("SELECT source_key FROM public.einfo_etb_candidates WHERE scenario_id=$1",[context.scenarioId])).rows.map(r=>r.source_key));
      let processed=0;
      for(const event of events){
        if(seen.has(event.key))continue;
        const mode=policy[event.rule], status=mode==="auto"?"automatic":mode==="proposal"?"pending":"ignored";
        const inserted=await db.query(`INSERT INTO public.einfo_etb_candidates(scenario_id,source_key,payload,status)
          VALUES($1,$2,$3::jsonb,$4) ON CONFLICT DO NOTHING RETURNING source_key`,[context.scenarioId,event.key,JSON.stringify(event),status]);
        if(!inserted.rowCount)continue;
        if(mode==="auto"){
          const entry=await insertSourceEntry(db,context,event,"auto",null,event.information,"");
          await db.query("UPDATE public.einfo_etb_candidates SET etb_nr=$3,decided_at=clock_timestamp(),decided_by='ETB-AUTOMATION' WHERE scenario_id=$1 AND source_key=$2",[context.scenarioId,event.key,entry.nr]);
        }
        processed++;
      }
      return {...result,processed};
    });
  }
  const sync=()=>withScenarioLifecycleLock(dataDir,syncLocked);
  async function proposals() {
    return withScenarioLifecycleLock(dataDir,async()=>{
      const context=await captureBusinessContext(dataDir);
      if(!context.scenarioId)return {scenarioId:null,proposals:[]};
      return transaction(async db=>({scenarioId:context.scenarioId,proposals:(await db.query(
        "SELECT source_key,payload,created_at FROM public.einfo_etb_candidates WHERE scenario_id=$1 AND status='pending' ORDER BY payload->>'eventTime',source_key",[context.scenarioId])).rows.map(row=>({...row,payload:{...row.payload,sender:etbSourceSender(row.payload)}}))}));
    });
  }
  async function decide(body,user) {
    const key=str(body?.sourceKey,200,"Quell-ID"), expected=str(body?.scenarioId,200,"Ereignis-ID");
    if(!expected||!key||!["accept","reject"].includes(body?.decision))throw fail("Ungültige Vorschlagsentscheidung");
    if(!user?.id)throw fail("Nicht angemeldet",401);
    const note=str(body.notes,9000,"Anmerkungen");
    if(body.decision==="reject"&&!note)throw fail("Begründung für Verwerfen erforderlich");
    return withScenarioLifecycleLock(dataDir,async()=>{
      const context=await captureBusinessContext(dataDir);
      if(context.scenarioId!==expected)throw fail("Einsatz wurde gewechselt",409);
      if((await readPendingStabStart(dataDir))?.config.scenarioId===expected)
        throw fail("Stabsstart noch nicht abgeschlossen",409);
      return transaction(async db=>{
        const candidate=(await db.query("SELECT * FROM public.einfo_etb_candidates WHERE scenario_id=$1 AND source_key=$2 FOR UPDATE",[expected,key])).rows[0];
        if(!candidate)throw fail("Vorschlag nicht gefunden",404);
        if(candidate.status!=="pending")throw fail("Vorschlag bereits bearbeitet",409);
        let entry=null;
        if(body.decision==="accept"){
          const event=candidate.payload;
          const information=str(body.information??event.information,10000,"Information");
          if(!information)throw fail("Information erforderlich");
          entry=await insertSourceEntry(db,context,event,"proposal",user,information,note);
        }
        await db.query(`UPDATE public.einfo_etb_candidates SET status=$3,decided_at=clock_timestamp(),decided_by=$4,decision_note=$5,etb_nr=$6
          WHERE scenario_id=$1 AND source_key=$2`,[expected,key,entry?"accepted":"rejected",String(user.id),note,entry?.nr??null]);
        return {entry};
      });
    });
  }
  return {list,add,edit,withAttachmentEntry,preflight,recordLifecycleLocked,rules,saveRules,sync,syncLocked,proposals,decide};
}
