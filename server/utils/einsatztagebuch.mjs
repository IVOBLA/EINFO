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
export function etbCsv(rows) {
  // Fail closed if a caller supplies business-book records rather than ETB entries.
  if (!Array.isArray(rows) || rows.some((r,i)=>!Number.isSafeInteger(r?.nr)||r.nr<=0||(i>0&&r.nr<=rows[i-1].nr)||
    r.registered_at==null||!Number.isFinite(new Date(r.registered_at).getTime())||!["ein","aus","intern"].includes(r.direction)||
    typeof r.information!=="string"||!r.information.trim())) throw new Error("Ungültige Einsatztagebuch-Einträge");
  return "\uFEFF"+[ETB_COLUMNS,...rows.map(r=>{
    const time = new Date(r.registered_at);
    const notes=[r.gz!=null?"siehe Ablage GZ "+r.gz:"",r.event_time?"Ereigniszeit: "+dateFormat.format(new Date(r.event_time))+" "+timeFormat.format(new Date(r.event_time)):"",
      r.incident_id?"Einsatzstelle "+(r.incident_label||r.incident_id):"",r.correction_of?"Korrektur zu ETB "+r.correction_of:"",r.notes].filter(Boolean).join("; ");
    return [r.nr,dateFormat.format(time),timeFormat.format(time),r.direction==="ein"?"x":"",r.direction==="aus"?"x":"",
      r.direction==="intern"?"":r.address,r.information,notes,r.stab,r.event];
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
      await db.query("ALTER TABLE public.einfo_etb ADD COLUMN IF NOT EXISTS incident_id TEXT, ADD COLUMN IF NOT EXISTS incident_label TEXT, ADD COLUMN IF NOT EXISTS lifecycle_key TEXT");
      await db.query("CREATE UNIQUE INDEX IF NOT EXISTS einfo_etb_lifecycle_unique ON public.einfo_etb(scenario_id,lifecycle_key) WHERE lifecycle_key IS NOT NULL");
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
      "SELECT id,scenario_id,nr,registered_at,event_time,direction,address,information,notes,gz,gz_id,correction_of,stab,event,actor_id,actor_name,actor_roles,incident_id,incident_label,lifecycle_key FROM public.einfo_etb WHERE scenario_id=$1 ORDER BY nr",[context.scenarioId])).rows);
    return {context,entries};
  }
  async function add(body,user) {
    const input=validateEtbInput(body);
    return withScenarioLifecycleLock(dataDir,()=>addLocked(input,user));
  }
  async function addLocked(input,user) {
    const context=await captureBusinessContext(dataDir);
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
        return {entry:replay,replay:true};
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
      const nr=(await db.query("SELECT COALESCE(MAX(nr),0)+1 AS nr FROM public.einfo_etb WHERE scenario_id=$1",[context.scenarioId])).rows[0].nr;
      const result=await db.query(`INSERT INTO public.einfo_etb
        (id,scenario_id,nr,event_time,direction,address,information,notes,gz,gz_id,correction_of,stab,event,actor_id,actor_name,actor_roles,request_id,request_payload,incident_id,incident_label)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb,$19,$20) RETURNING *`,
        [randomUUID(),context.scenarioId,nr,input.eventTime,input.direction,input.address,information,input.notes,input.gz,source?.id??null,input.correctionOf,
          context.stab??"",context.einsatztitel??"",actorId,String(user.displayName||user.username||actorId),roles,input.requestId,JSON.stringify(input),incident?.id??null,incident?.label??null]);
      return {entry:result.rows[0],replay:false};
    }));
  }
  // Lifecycle router holds the same lock over the reset, scenario file and state change.
  // Preflight the database before any destructive reset.
  const preflight=()=>transaction(async()=>undefined);
  async function recordLifecycleLocked(kind,user,context) {
    if(!["start","end"].includes(kind)||!context?.scenarioId)throw fail("Ungültiger ETB-Lebenszyklus",409);
    const information=kind==="start"?"Stabsarbeit aufgenommen":"Stabsarbeit beendet";
    return transaction(async db=>{
      const existing=(await db.query("SELECT * FROM public.einfo_etb WHERE scenario_id=$1 AND lifecycle_key=$2",[context.scenarioId,kind])).rows[0];
      if(existing)return {entry:existing,replay:true};
      const nr=(await db.query("SELECT COALESCE(MAX(nr),0)+1 AS nr FROM public.einfo_etb WHERE scenario_id=$1",[context.scenarioId])).rows[0].nr;
      const result=await db.query(`INSERT INTO public.einfo_etb
        (id,scenario_id,nr,direction,address,information,notes,stab,event,actor_id,actor_name,actor_roles,request_id,request_payload,lifecycle_key)
        VALUES($1,$2,$3,'intern','',$4,'',$5,$6,$7,$8,$9,$10,$11::jsonb,$12) RETURNING *`,
        [randomUUID(),context.scenarioId,nr,information,context.stab??"",context.einsatztitel??"",String(user.id),String(user.displayName||user.id),user.roles||[],randomUUID(),JSON.stringify({kind}),kind]);
      return {entry:result.rows[0],replay:false};
    });
  }
  return {list,add,preflight,recordLifecycleLocked};
}
