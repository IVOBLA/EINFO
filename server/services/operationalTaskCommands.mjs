// Existing role-board HTTP payload adapter. The router must verify the
// selected role, edit permission and lifecycle scope before invoking it.
import {randomUUID} from "node:crypto";
import {canonicalRoleId} from "../utils/protocolTaskRules.mjs";
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const text=value=>typeof value==="string"?value.trim():"";
const has=(o,k)=>Object.hasOwn(o,k);
function status(value){
  const v=text(value).toLowerCase();
  return v.startsWith("in")?"In Bearbeitung":v.startsWith("erled")?"Erledigt":"Neu";
}
function dueAt(value){
  if(value==null||value==="")return null;
  const date=new Date(value);
  if(!Number.isFinite(date.getTime()))throw fail("Aufgabenfrist ungültig");
  return date.toISOString();
}
function references(payload){
  const values=[...(Array.isArray(payload.linkedProtocolNrs)?payload.linkedProtocolNrs:[]),
    ...(Array.isArray(payload.linkedProtocols)?payload.linkedProtocols.map(p=>p?.nr??p?.id??p?.value):[])];
  if(values.length>500)throw fail("Zu viele Meldungsbezüge");
  return [...new Set(values.map(value=>{
    const raw=String(value??"").trim();
    if(!/^\d+$/.test(raw)||!Number.isSafeInteger(Number(raw))||Number(raw)<=0)throw fail("Geschäftszahl ungültig");
    return Number(raw);
  }))];
}
async function resolve(tx,numbers){
  if(!numbers.length)return [];
  const rows=await tx.protocol.resolveGz({numbers});
  if(rows.length!==numbers.length)throw fail("Meldungsbezug nicht gefunden",404);
  return rows.map(row=>row.id);
}
function currentInput(row){
  return {roleLabel:row.role_label,title:row.title,description:row.description,status:row.status,
    responsibleId:row.responsible_id,responsibleLabel:row.responsible_label,priority:row.priority,
    dueAt:row.due_at,originProtocolId:row.protocol_id,incidentId:row.incident_id,protocolIds:row.protocol_ids,
    details:row.details};
}
function checkRevision(row,revision){
  if(revision!=null&&row.revision!==revision)throw fail("Aufgabe wurde bereits geändert",409);
}
export function createOperationalTaskCommands({domain,getDefaultDueMinutes}){
  async function create({scope,roleId,roleLabel=roleId,payload={},actor}){
    const clientId=text(payload.clientId??payload.idempotencyKey).slice(0,80)||null;
    if(clientId?.startsWith("checklist:"))throw fail("Reservierte Auftrags-ID");
    const minutes=payload.useDefaultDueAt===true?await getDefaultDueMinutes():null;
    if(minutes!==null&&(!Number.isFinite(minutes)||minutes<0))throw fail("Aufgabenfrist ungültig",503);
    return domain.atomic({scope,roleIds:[roleId]},async tx=>{
      if(clientId){
        const existing=await tx.tasks.findByClientId({roleId,clientId,actor});
        if(existing)return {ok:true,item:await tx.tasks.item({roleId,taskId:existing}),dedup:true};
      }
      const responsible=text(payload.responsible??payload.verantwortlich??payload.address);
      const taskId=randomUUID();
      await tx.tasks.create({roleId,taskId,actor,input:{
        roleLabel,title:text(payload.title??payload.name??payload.typ)||"Aufgabe",
        description:text(payload.desc??payload.notes??payload.beschreibung),
        responsibleId:canonicalRoleId(responsible)||null,responsibleLabel:responsible||null,
        status:status(payload.status),dueAt:minutes===null?dueAt(payload.dueAt??payload.due_at??payload.deadline??payload.frist):new Date(Date.now()+minutes*60000).toISOString(),
        incidentId:text(payload.relatedIncidentId)||null,protocolIds:await resolve(tx,references(payload)),
        details:{type:text(payload.type??payload.category??payload.typ),clientId,meta:{}},
      }});
      return {ok:true,item:await tx.tasks.item({roleId,taskId})};
    });
  }
  async function ensure({scope,roleId,roleLabel=roleId,payload={},actor}){
    const numbers=references({linkedProtocolNrs:[payload.protoNr]});
    const minutes=await getDefaultDueMinutes();
    if(!Number.isFinite(minutes)||minutes<0)throw fail("Aufgabenfrist ungültig",503);
    return domain.atomic({scope,roleIds:[roleId]},async tx=>{
      const [originProtocolId]=await resolve(tx,numbers);
      const result=await tx.tasks.ensureFromProtocol({roleId,taskId:randomUUID(),actor,input:{
        roleLabel,title:text(payload.text)||"Aufgabe",description:"",status:"Neu",responsibleId:roleId,responsibleLabel:roleLabel,
        dueAt:new Date(Date.now()+minutes*60000).toISOString(),originProtocolId,protocolIds:[],
        details:{type:"",meta:{source:"protokoll.massnahme",protoNr:numbers[0]}},
      }});
      return {ok:true,created:!result.replayed,item:result.replayed?null:await tx.tasks.item({roleId,taskId:result.task.id})};
    });
  }
  async function edit({scope,roleId,taskId,payload={},actor,expectedRevision}){
    return domain.atomic({scope,roleIds:[roleId]},async tx=>{
      const row=await tx.tasks.get({roleId,taskId});
      checkRevision(row,expectedRevision);
      const input=currentInput(row);
      if(typeof payload.title==="string")input.title=text(payload.title);
      if(typeof payload.desc==="string")input.description=text(payload.desc);
      if(typeof payload.type==="string")input.details={...input.details,type:text(payload.type)};
      if(typeof payload.responsible==="string"){
        input.responsibleLabel=text(payload.responsible)||null;
        input.responsibleId=canonicalRoleId(payload.responsible)||null;
      }
      if(has(payload,"dueAt"))input.dueAt=dueAt(payload.dueAt);
      if(has(payload,"relatedIncidentId"))input.incidentId=text(payload.relatedIncidentId)||null;
      if(has(payload,"linkedProtocolNrs")||has(payload,"linkedProtocols"))input.protocolIds=await resolve(tx,references(payload));
      await tx.tasks.revise({roleId,taskId,actor,expectedRevision:row.revision,input});
      return {ok:true,item:await tx.tasks.item({roleId,taskId})};
    });
  }
  async function changeStatus({scope,roleId,taskId,actor,toStatus,expectedRevision}){
    return domain.atomic({scope,roleIds:[roleId]},async tx=>{
      const row=await tx.tasks.get({roleId,taskId});
      checkRevision(row,expectedRevision);
      await tx.tasks.revise({roleId,taskId,actor,expectedRevision:row.revision,input:{...currentInput(row),status:status(toStatus)}});
      return {ok:true};
    });
  }
  async function reorder({scope,roleId,taskId,actor,toStatus,beforeId=null,expectedRevision}){
    return domain.atomic({scope,roleIds:[roleId]},async tx=>{
      const revision=expectedRevision??(await tx.tasks.get({roleId,taskId})).revision;
      await tx.tasks.reorder({roleId,taskId,actor,expectedRevision:revision,toStatus:status(toStatus),beforeId});
      return {ok:true};
    });
  }
  async function remove({scope,roleId,taskId,actor,expectedRevision}){
    return domain.atomic({scope,roleIds:[roleId]},async tx=>{
      const row=await tx.tasks.get({roleId,taskId});
      checkRevision(row,expectedRevision);
      if(row.status!=="Neu")throw Object.assign(fail("Löschen nur bei Status Neu möglich",409),{taskStatus:row.status});
      await tx.tasks.remove({roleId,taskId,actor,expectedRevision:row.revision});
      return {ok:true};
    });
  }
  return Object.freeze({create,ensure,edit,changeStatus,reorder,remove});
}
