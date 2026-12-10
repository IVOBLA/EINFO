// Command adapter for the existing HTTP Meldestelle payload. Authorization
// and confirmation attestation precede this service; the adapter owns only
// normalized persistence and atomic domain side effects.
import {randomUUID} from "node:crypto";
import {canonicalRoleId,collectMeasureRoles,ensureS2InNextFreeRow,isEingang,isLage,taskType,titleFromAnVon,infoText,rolesOf,trimRoleLabel} from "../utils/protocolTaskRules.mjs";
import {subjectFromInformation} from "../utils/geschaeftsbuch.mjs";
import {protocolWallTime} from "./operationalProtocolProjection.mjs";
import {sanitizeClientRequestId} from "../utils/protocolDuplicates.mjs";
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const text=value=>typeof value==="string"?value.trim():"";
const detailFields=["zu","anmerkungen","rueckmeldung1","ergehtAnText","prioritaet","lagebericht","verantwortliche","otherRecipientConfirmation","directCommunication"];
// Modern Vienna wall time, rejecting nonexistent local times during the
// spring-forward transition. On the repeated autumn hour use the earlier
// occurrence (the old form has no offset selector).
export function viennaEventAt(datum,zeit){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(datum)||!/^\d{2}:\d{2}(?::\d{2})?$/.test(zeit))throw fail("Meldungszeit ungültig");
  const candidates=["+02:00","+01:00"].map(offset=>new Date(datum+"T"+zeit+offset)).filter(d=>Number.isFinite(d.getTime()))
    .filter(d=>{const w=protocolWallTime(d);return w.datum===datum&&w.zeit===zeit.slice(0,5);});
  if(!candidates.length)throw fail("Meldungszeit ungültig");
  return candidates[0].toISOString();
}
export function protocolInputFor(payload,meta){
  const u=payload.uebermittlungsart??{};
  const direction=u.ein===true&&u.aus===true?"both":u.ein===true?"ein":u.aus===true?"aus":u.intern===true?"intern":null;
  if(!direction)throw fail("Meldungsrichtung ungültig");
  const recipients=new Map();
  for(const label of Array.isArray(payload.ergehtAn)?payload.ergehtAn:[]){
    const id=canonicalRoleId(label);
    if(id&&!recipients.has(id))recipients.set(id,{id,label:text(label)});
  }
  const details=Object.fromEntries(detailFields.filter(key=>Object.hasOwn(payload,key)).map(key=>[key,payload[key]]));
  return {eventAt:viennaEventAt(payload.datum,payload.zeit),direction,channel:text(u.kanalNr),messageType:text(payload.infoTyp),
    sender:text(payload.anvon),content:payload.information,status:"open",incidentId:payload.relatedIncidentId??null,
    actions:(payload.massnahmen??[]).map(m=>({action:text(m.massnahme),responsibility:canonicalRoleId(m.verantwortlich)||null,status:m.done===true?"done":"open"})),
    recipients:[...recipients.values()],details:{...details,betreff:text(payload.betreff)||subjectFromInformation(payload.information),meta}};
}
export function plannedProtocolTasks(payload){
  const {roles,desc}=collectMeasureRoles(payload);
  if(taskType(payload)){
    for(const raw of rolesOf(payload)){
      const label=trimRoleLabel(raw),id=canonicalRoleId(label);
      if(id&&!roles.has(id))roles.set(id,{label,title:(titleFromAnVon(payload)+" "+text(payload.massnahmen?.[0]?.massnahme)).trim()});
    }
  }
  if(taskType(payload)&&isLage(payload.infoTyp)&&isEingang(payload.uebermittlungsart)&&text(payload.anvon).toUpperCase()!=="S2"&&!roles.has("S2"))
    roles.set("S2",{label:"S2",title:(titleFromAnVon(payload)+" "+text(payload.massnahmen?.[0]?.massnahme)).trim()});
  return [...roles.entries()].map(([roleId,role])=>({roleId,...role,desc}));
}
export function createOperationalProtocolIntake({domain,getDefaultDueMinutes}){
  async function create({scope,payload,actor,actorRole,requestKey,confirmDuplicate=false,originTask=null,replayOnly=false,authorizeConfirmation=null,staffDirectCommunication=null}){
    if(!payload||!actor?.id||!sanitizeClientRequestId(requestKey))throw fail("Meldungsauftrag ungültig");
    const normalized=structuredClone(payload);
    // Persist the user intent, not the server-generated confirmation time,
    // in the replay digest. Only the authorized confirmation is stored.
    if(authorizeConfirmation)normalized.otherRecipientConfirmation={confirmed:normalized.otherRecipientConfirmation?.confirmed===true};
    if(!originTask)ensureS2InNextFreeRow(normalized);
    const plan=originTask?[]:plannedProtocolTasks(normalized);
    const roleIds=originTask?[originTask.roleId]:plan.map(t=>t.roleId);
    return domain.atomic({scope,roleIds},async tx=>{
      const meta=normalized.meta&&Object.getPrototypeOf(normalized.meta)===Object.prototype?{...normalized.meta}:{};
      for(const key of ["createdVia","originTaskId","originTaskRole","clientRequestId","clientRequestUserId","duplicateConfirmed","createdByRole"])delete meta[key];
      Object.assign(meta,{createdByRole:canonicalRoleId(actorRole)||null,clientRequestId:requestKey,clientRequestUserId:String(actor.id)});
      if(originTask)Object.assign(meta,{createdVia:"task-board",originTaskId:originTask.taskId,originTaskRole:originTask.roleId});
      // Hash the submitted normalized intent before any mutable enrichment.
      // The request-key lock survives until the outer unit of work commits.
      const requestInput=protocolInputFor(normalized,meta);
      const replay=await tx.protocol.findIntakeReplay({actor,requestKey,requestInput});
      if(replay)return {ok:true,nr:replay.entry.gz,id:replay.entry.id,...(Number.isSafeInteger(replay.entry.revision)?{revision:replay.entry.revision}:{}),zu:replay.entry.details?.zu??"",duplicate:"request"};
      if(replayOnly)throw fail("EDIT_FORBIDDEN",403);
      if(authorizeConfirmation)normalized.otherRecipientConfirmation=await authorizeConfirmation(normalized.otherRecipientConfirmation);
      // Eingang durch eine Stabsstelle (Telefonat, Funk …): wie bei E-Mail keine LtStb-Bestätigung nötig.
      // Erst nach der Wiederholungsprüfung setzen – die Zeit gehört nicht in den Anfrage-Fingerabdruck.
      if(staffDirectCommunication&&!normalized.directCommunication){
        const dc=staffDirectCommunication(normalized);
        if(dc)normalized.directCommunication=dc;
      }
      const dueMinutes=plan.length?await getDefaultDueMinutes():0;
      if(!Number.isFinite(dueMinutes)||dueMinutes<0)throw fail("Aufgabenfrist ungültig",503);
      if(originTask){
        const origin=await tx.tasks.get({roleId:originTask.roleId,taskId:originTask.taskId});
        const role=canonicalRoleId(origin.responsible_id??origin.responsible_label)||originTask.roleId;
        const actions=Array.isArray(normalized.massnahmen)?normalized.massnahmen:(normalized.massnahmen=[]);
        if(!actions.some(m=>canonicalRoleId(m.verantwortlich)===role)){
          const i=actions.findIndex(m=>!text(m.massnahme)&&!text(m.verantwortlich));
          const action={massnahme:"",verantwortlich:role,done:false};
          if(i===-1)actions.push(action);else actions[i]=action;
        }
      }
      if(originTask)ensureS2InNextFreeRow(normalized);
      const result=await tx.protocol.createIntake({actor,requestKey,input:protocolInputFor(normalized,meta),requestInput,confirmDuplicate});
      // A successful retry has all its related changes already committed.
      if(!result.replayed){
        if(originTask)await tx.tasks.linkFromProtocol({roleId:originTask.roleId,taskId:originTask.taskId,protocolId:result.entry.id,actor});
        else if(plan.length)await tx.tasks.ensureFromProtocolBatch({actor,tasks:plan.map(task=>({roleId:task.roleId,taskId:randomUUID(),
          input:{title:task.title,roleLabel:task.label,responsibleId:task.roleId,responsibleLabel:task.label,description:task.desc,status:"Neu",
            originProtocolId:result.entry.id,protocolIds:[],dueAt:new Date(Date.now()+dueMinutes*60000).toISOString(),
            details:{type:text(normalized.infoTyp),meta:{source:"protokoll",protoNr:result.entry.gz}}}}))});
      }
      return {ok:true,nr:result.entry.gz,id:result.entry.id,...(Number.isSafeInteger(result.entry.revision)?{revision:result.entry.revision}:{}),zu:result.entry.details?.zu??"",...(result.replayed?{duplicate:"request"}:{})};
    });
  }
  return Object.freeze({create});
}
