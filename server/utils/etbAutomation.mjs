import fs from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { parseCsvRecords } from "./protocolCsv.mjs";
import { readJsonArrayStrict, withProtocolLock } from "./atomicFile.mjs";
import { fileMutex } from "./fileMutex.mjs";

// Lifecycle events are mandatory and remain handled by the existing ETB service.
export const ETB_RULES = Object.freeze({
  "message.in": "Vorschlag bei eingehender Lagemeldung / Auftrag",
  "message.out": "Erfasster ausgehender Auftrag / Lagemeldung",
  "message.changed": "Inhaltlich geänderte Lagemeldung / Auftrag",
  "incident.created": "Einsatzstelle angelegt",
  "incident.status": "Status einer Einsatzstelle geändert",
  "incident.unit": "Einheit zugewiesen / entfernt",
  "task.created": "Aufgabe angelegt",
  "task.completed": "Aufgabe als erledigt gemeldet",
});
export const DEFAULT_ETB_RULES = Object.freeze(Object.fromEntries(Object.keys(ETB_RULES).map(k=>[k,"proposal"])));
// Existing installations have scenario IDs created before the ETB was introduced.
 // These IDs contain the server-generated start timestamp; never use a mutable
 // scenario JSON file modification time or assume that an opaque ID is a date.
export function scenarioStartTime(scenarioId, now=Date.now()) {
  const match=/^scenario_(\d{13})$/.exec(String(scenarioId??""));
  if(!match)return null;
  const value=Number(match[1]);
  return Number.isSafeInteger(value)&&value>0&&value<=now?value:null;
}
const modes = new Set(["off","proposal","auto"]);
export function validateRules(value) {
  if(!value || typeof value !== "object" || Array.isArray(value) ||
    Object.keys(value).length !== Object.keys(ETB_RULES).length ||
    Object.keys(value).some(k=>!Object.hasOwn(ETB_RULES,k)||!modes.has(value[k])))
    throw Object.assign(new Error("Ungültiges ETB-Regelwerk"),{status:400});
  return Object.fromEntries(Object.keys(ETB_RULES).map(k=>[k,value[k]]));
}
const text = value => String(value??"").trim();
const digest = v => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const truth = v => /^(true|1|x|eingang|ausgang)$/i.test(text(v));
const bounded = (v,max=10000)=>text(v).slice(0,max);
// Sender is the origin of the information, not the person who later accepts the proposal.
export function etbActorLabel(name,roles=[],id="") {
  const who=text(name)||text(id);
  const roleNames=[...new Set((Array.isArray(roles)?roles:[]).map(r=>text(typeof r==="string"?r:r?.id)).filter(Boolean))];
  const roleLabel=roleNames.join(" / ");
  return bounded([roleLabel,who].filter((v,i,a)=>v&&a.indexOf(v)===i).join(" – ")||"Absender nicht erfasst",1000);
}
export function etbSourceSender(event) {
  const explicit=text(event?.sender);
  if(explicit)return bounded(explicit,1000);
  if(event?.direction==="ein"&&text(event.address))return bounded(event.address,1000);
  // Legacy pending proposals already carry the original source actor in their notes.
  const recorded=text(event?.notes).match(/; erfasst von (.+)$/u)?.[1]?.trim();
  if(recorded)return bounded(recorded,1000);
  if(event?.rule?.startsWith("incident."))return /Auto-Import/i.test(event.information||"")?"Auto-Import":"Einsatzboard (Absender nicht erfasst)";
  if(event?.rule?.startsWith("task."))return "Aufgabenboard (Absender nicht erfasst)";
  if(event?.rule?.startsWith("message."))return "Meldestelle (Absender nicht erfasst)";
  return "Absender nicht erfasst";
}
function iso(value) {
  const date=new Date(value);
  return Number.isFinite(date.getTime())?date.toISOString():null;
}
// The existing audit writer uses the server's local wall clock.
function auditTime(value) {
  const m=/^(\d{2})\.(\d{2})\.(\d{4})\s+(\d{2}):(\d{2}):(\d{2})$/.exec(text(value));
  if(!m)return null;
  return iso(new Date(+m[3],+m[2]-1,+m[1],+m[4],+m[5],+m[6]));
}
// Legacy board/task audit rows store whole seconds, unlike message history.
// Keep their actual timestamp and use the same precision at every lifecycle
// check, otherwise events created in the first active second are lost.
export function eventInActiveWindow(event,start,now=Date.now()) {
  const at=Date.parse(event?.eventTime);
  const lower=typeof event?.key==="string"&&event.key.startsWith("audit:")?Math.floor(start/1000)*1000:start;
  return Number.isFinite(at)&&at>=lower&&at<=now;
}
export function messageEvents(records,scenarioId,start) {
  const out=[];
  for(const record of records) {
    if(!record.id||!Number.isSafeInteger(Number(record.nr))||Number(record.nr)<=0||Number(record.nr)>2147483647||
      record.businessContext?.scenarioId!==scenarioId)continue;
    for(const [index,h] of (record.history||[]).entries()){
      if(!["create","update"].includes(h.action)||!h.after||!h.ts)continue;
      const s=h.after, type=text(s.infoTyp||s.TYP);
      if(!/^(lage|lagemeldung|auftrag)$/i.test(type))continue;
      const eventTime=iso(h.ts); if(!eventTime||(start!==null&&Date.parse(eventTime)<start))continue;
      const information=bounded(s.information,9500);
      if(!information)continue;
      const direction=truth(s.uebermittlungsart?.ein)?"ein":truth(s.uebermittlungsart?.aus)?"aus":"intern";
      if(h.action==="update"&&!h.changes?.some(c=>
        /^(information|infoTyp|TYP|anvon|uebermittlungsart)(\.|\[|$)/.test(c.path)||
        (direction==="aus"&&/^(ergehtAn|ergehtAnText)(\.|\[|$)/.test(c.path))))continue;
      // "Von" is the sender for both directions. Outgoing messages use the
      // actual internal/external recipients recorded in the historical state.
      const recipients=[...(Array.isArray(s.ergehtAn)?s.ergehtAn:[]),s.ergehtAnText]
        .map(text).filter(Boolean);
      const address=bounded(direction==="aus"?[...new Set(recipients)].join(", "):s.anvon,1000);
      if(direction==="intern"||!address)continue;
      const rule=h.action==="update"?"message.changed":direction==="ein"?"message.in":"message.out";
      const sender=direction==="ein"?address:etbActorLabel(h.by||s.createdBy,h.action==="create"?[s.meta?.createdByRole]:[]);
      out.push({key:"message:"+digest([record.id,index,h.ts,h.action]),rule,eventTime,direction,address,sender,
        information:(h.action==="update"?"Meldungsinhalt geändert: ":direction==="aus"?"Ausgang erfasst: ":"Eingang erfasst: ")+information,
        notes:"Quelle: Meldestelle; erfasst von "+bounded(h.by,200),gz:Number(record.nr),gzId:text(record.id),sourceId:text(record.id)});
    }
  }
  return out;
}
export function auditEvents(csv,source,start) {
  const [headers,...rows]=parseCsvRecords(csv);
  if(!headers)return [];
  if(!headers.includes("Zeitpunkt")||!headers.includes("Aktion"))throw new Error("Unbekannter ETB-Quelljournal-Header: "+source);
  const counts=new Map(),out=[];
  for(const row of rows){
    const r=Object.fromEntries(headers.map((h,i)=>[h,row[i]||""]));
    const hash=digest([source,row]), occurrence=(counts.get(hash)||0)+1;counts.set(hash,occurrence);
    const eventTime=auditTime(r.Zeitpunkt);
    if(!eventTime||Date.parse(eventTime)<Math.floor(start/1000)*1000)continue;
    let rule, information, incidentId=null,incidentLabel=null,sourceId;
    if(source==="Lage_log.csv"){
      sourceId=r.InternID;
      if(!sourceId||!text(r.Einsatz))continue;
      incidentId=sourceId;incidentLabel=r.EinsatzID||sourceId;
      if(["Einsatz erstellt","Einsatz erstellt (Auto-Import)"].includes(r.Aktion))rule="incident.created";
      else if(r.Aktion==="Status gewechselt"&&r.Von!==r.Nach)rule="incident.status";
      else if(["Einheit zugewiesen","Einheit entfernt"].includes(r.Aktion))rule="incident.unit";
      else continue;
      information=[r.Aktion,r.Einsatz,r.Von&&r.Nach?r.Von+" → "+r.Nach:r.Nach,r.Einheit,r.Bemerkung].filter(Boolean).join(" – ");
    }else{
      sourceId=r.ID;
      if(!sourceId||!text(r.Titel))continue;
      if(r.Aktion==="Angelegt")rule="task.created";
      // Both the status button and drag-and-drop persist a real status transition.
      // Reordering inside Erledigt must not generate an additional completion.
      else if(["Status geändert","Position geändert"].includes(r.Aktion)&&r["Nach Status"]==="Erledigt"&&
        ["Neu","In Bearbeitung"].includes(r["Von Status"]))rule="task.completed";
      else continue;
      information=[rule==="task.created"?"Aufgabe angelegt":"Aufgabe als erledigt gemeldet",r.Titel,r.Verantwortlich,r.Einsatz,r.Notiz].filter(Boolean).join(" – ");
    }
    const notes="Quelle: "+source+"; erfasst von "+bounded(r.Benutzer,200);
    const sender=etbSourceSender({rule,information,notes,sender:r.Benutzer});
    out.push({key:"audit:"+hash+":"+occurrence,rule,eventTime,direction:"intern",address:"",sender,
      information:bounded(information),notes,sourceId,incidentId,incidentLabel});
  }
  return out;
}
async function readOptional(file) {
  let handle;
  try{
    handle=await fs.open(file,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
    if(!(await handle.stat()).isFile())throw new Error("Keine reguläre ETB-Quelldatei");
    return await handle.readFile("utf8");
  }catch(e){if(e.code==="ENOENT")return "";throw e;}
  finally{await handle?.close();}
}
// Replay from committed source records, not transient UI events. A DB outage cannot
// acknowledge/discard a source event; the next cycle retries with the same key.
export async function collectEtbEvents(dataDir,context,start,withBoardLock) {
  const protocol=path.join(dataDir,"protocol.json");
  const messages=await withProtocolLock(protocol,()=>readJsonArrayStrict(protocol));
  const events=messageEvents(messages,context.scenarioId,start);
  // Without a reliable time boundary, only records with an explicit matching
  // scenario ID are safe. In particular, never replay legacy unscoped journals
  // into a newly selected opaque-ID scenario.
  if(start===null)return events.sort((a,b)=>a.eventTime.localeCompare(b.eventTime)||a.key.localeCompare(b.key));
  const boardFile=path.join(dataDir,"Lage_log.csv");
  const board=await withBoardLock(()=>readOptional(boardFile));
  events.push(...auditEvents(board,"Lage_log.csv",start));
  for(const file of (await fs.readdir(dataDir,{withFileTypes:true})).filter(x=>x.isFile()&&/^Aufg_log_[A-Za-z0-9_-]+\.csv$/.test(x.name)).map(x=>x.name).sort()){
    const p=path.join(dataDir,file);
    const content=await fileMutex.withLock("csv:"+path.resolve(p),()=>readOptional(p));
    events.push(...auditEvents(content,file,start));
  }
  return events.sort((a,b)=>a.eventTime.localeCompare(b.eventTime)||a.key.localeCompare(b.key));
}
