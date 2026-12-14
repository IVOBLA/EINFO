import {isDeepStrictEqual} from "node:util";
import {randomUUID} from "node:crypto";
import {createOperationalBoardCommands} from "./operationalBoardCommands.mjs";
import {createOperationalTaskCommands} from "./operationalTaskCommands.mjs";
import {createOperationalProtocolIntake,plannedProtocolTasks,protocolInputFor} from "./operationalProtocolIntake.mjs";
import {canonicalRoleId,ensureS2InNextFreeRow} from "../utils/protocolTaskRules.mjs";
import {defaultConfirmation} from "../utils/protocolConfirmation.mjs";
import {staffIncomingCommunication} from "../utils/directCommunication.mjs";
import {validateEtbInput} from "../utils/einsatztagebuch.mjs";
import {operationalClosed,operationalEtbAllowed} from "./operationalDemo.mjs";
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const plain=value=>value!==null&&typeof value==="object"&&Object.getPrototypeOf(value)===Object.prototype;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const string=(v,max=4000)=>typeof v==="string"&&v.length<=max&&!v.includes("\0");
const nonempty=v=>string(v,300)&&!!v.trim();
const id=v=>typeof v==="string"&&uuid.test(v);
const column=v=>["neu","in-bearbeitung","erledigt"].includes(v);
const status=v=>["Neu","In Bearbeitung","Erledigt"].includes(v);
const lat=v=>typeof v==="number"&&Number.isFinite(v)&&Math.abs(v)<=90;
const lon=v=>typeof v==="number"&&Number.isFinite(v)&&Math.abs(v)<=180;
const choice=(...values)=>v=>values.includes(v);
const date=v=>v===null||typeof v==="string"&&v.length<=40&&Number.isFinite(Date.parse(v));
const boardFields={title:nonempty,description:string,notes:string,location:string,typ:nonempty,
  cardKind:choice("incident","section","area"),areaCardId:v=>v===null||id(v),latitude:lat,longitude:lon};
const taskFields={title:nonempty,desc:string,responsible:v=>string(v,200),dueAt:date,relatedIncidentId:v=>v===null||id(v)};
const rolesList=v=>Array.isArray(v)&&v.length<=10&&new Set(v).size===v.length&&v.every(r=>["EL","LTSTB","LTSTBSTV","S1","S2","S3","S4","S5","S6"].includes(r));
const positive=v=>Number.isSafeInteger(v)&&v>0&&v<=2147483647;
const protocolPayload=p=>({datum:p.datum,zeit:p.zeit,uebermittlungsart:{[p.direction]:true,kanalNr:p.channel??""},infoTyp:p.messageType,
  anvon:p.sender,information:p.content,ergehtAn:p.recipients??[],massnahmen:[],anmerkungen:p.notes??"",otherRecipientConfirmation:defaultConfirmation()});
const protocolPlan=p=>{const payload=protocolPayload(p);ensureS2InNextFreeRow(payload);protocolInputFor(payload,{});return plannedProtocolTasks(payload).map(t=>t.roleId);};
const definitions=Object.freeze({
  "board.create":{required:["title"],fields:{...boardFields,columnId:column}},
  "board.edit":{required:["id"],fields:{id,...boardFields}},
  "board.move":{required:["id","to"],fields:{id,to:column}},
  "board.assignVehicle":{required:["id","vehicleId"],fields:{id,vehicleId:nonempty}},
  "board.assignBrigade":{required:["id","groupName"],fields:{id,groupName:nonempty}},
  "task.create":{required:["title"],fields:{...taskFields,status}},
  "task.edit":{required:["id"],fields:{id,...taskFields}},
  "task.status":{required:["id","status"],fields:{id,status}},
  "protocol.create":{required:["datum","zeit","direction","messageType","sender","content"],fields:{datum:v=>string(v,10),zeit:v=>string(v,8),direction:choice("ein","aus","intern"),messageType:choice("Info","Lage","Auftrag"),sender:nonempty,content:v=>string(v)&&!!v.trim(),channel:v=>string(v,100),recipients:rolesList,notes:string}},
  "etb.create":{required:["direction","information"],fields:{direction:choice("ein","aus","intern"),information:v=>string(v)&&!!v.trim(),address:v=>string(v,1000),notes:string,eventTime:date,gz:positive,incidentId:id}},
  "geo.store":{required:["subject","content","latitude","longitude"],fields:{subject:nonempty,content:v=>string(v)&&!!v.trim(),address:v=>string(v,1000),latitude:lat,longitude:lon,validUntil:date}},
  "geo.correct":{required:["id"],fields:{id,content:v=>string(v)&&!!v.trim(),address:v=>string(v,1000),latitude:lat,longitude:lon,validUntil:date}},
  "geo.forget":{required:["id"],fields:{id}},
  "memory.store":{required:["scope","subject","content"],fields:{scope:choice("user","role","incident","system"),subject:nonempty,content:v=>string(v)&&!!v.trim(),validUntil:date}},
  "memory.correct":{required:["id","content"],fields:{id,content:v=>string(v)&&!!v.trim(),validUntil:date}},
  "memory.forget":{required:["id"],fields:{id}},
});
export const AI_ACTIONS=Object.freeze(Object.keys(definitions));
export function validateAiAction(value){
  if(!plain(value)||Object.keys(value).length!==2||!AI_ACTIONS.includes(value.action)||!plain(value.parameters))
    throw fail("Unzulässige KI-Aktion");
  const {required,fields}=definitions[value.action];
  const params=value.parameters;
  if(required.some(key=>!Object.hasOwn(params,key))||
    Object.entries(params).some(([key,val])=>!Object.hasOwn(fields,key)||!fields[key](val))||
    (["board.edit","task.edit","geo.correct"].includes(value.action)&&Object.keys(params).length<2)||
    (Object.hasOwn(params,"latitude")!==Object.hasOwn(params,"longitude")))
    throw fail("Parameter der KI-Aktion ungültig");
  return {action:value.action,parameters:JSON.parse(JSON.stringify(params))};
}
// Permission is injected by the authenticated main-server route; this module
// has no model or network access. The caller supplies verified role/actor/scope.
export function createAiActionCommands({domain,authorize,getDefaultDueMinutes,checklist,geo,now=()=>Date.now()}){
  const assertRole=(actor,role)=>{if(!actor.roles?.includes(role))throw fail("Keine Berechtigung für diese Rolle",403);};
  const guarded=async({scope,actor,role,extraRoles=[]},fn)=>{
    assertRole(actor,role);
    // Identical lock order for prepare, confirm and reject. This also serializes
    // concurrent confirmations and keeps the ledger in the operational archive.
    return domain.atomic({scope,board:true,roleIds:[...new Set([role,...extraRoles])]},async(tx,state)=>{
      if(operationalClosed(state)&&!state.active)throw fail("Stab beendet",409);
      return fn(tx,state);
    });
  };
  async function prepare({scope,actor,role,input}){
    const value=validateAiAction(input);
    return guarded({scope,actor,role},async (tx,state)=>{
      await authorize({action:value.action,parameters:value.parameters,actor,role});
      const p=value.parameters;
      let before=null,revision=null,assignment=null;
      if(p.id&&value.action.startsWith("board.")){
        const row=await tx.incidents.get({id:p.id});
        revision=row.revision;
        before={...await tx.incidents.item({id:p.id}),columnId:row.column_id};
        if(value.action.startsWith("board.assign")){
          const units=(await tx.units.list()).filter(u=>value.action==="board.assignVehicle"?u.unit_id===p.vehicleId:
            u.organization_label===p.groupName&&u.origin!=="clone");
          if(!units.length)throw fail("Keine Fahrzeuge gefunden",404);
          assignment=units.map(u=>({id:u.unit_id,label:u.unit_label,source:u.incident_id??null})).sort((a,b)=>a.id.localeCompare(b.id));
        }
      }else if(p.id&&value.action.startsWith("task.")){
        const row=await tx.tasks.get({roleId:role,taskId:p.id});
        revision=row.revision;
        before=await tx.tasks.item({roleId:role,taskId:p.id});
      }
      if(p.id&&value.action.startsWith("geo.")){
        before=await geo.get({id:p.id,actor,role});revision=before.revision;
      }
      if(p.id&&value.action.startsWith("memory.")){
        before=await tx.aiMemory.get({id:p.id,actor,role});
        revision=before.revision;
      }
      const taskRoles=value.action==="protocol.create"?protocolPlan(p):[];
      if(value.action==="etb.create"){
        if(!operationalEtbAllowed(state))throw fail("Stab nicht aktiv",409);
        validateEtbInput({...p,requestId:randomUUID(),scenarioId:scope.id});
      }
      const proposal={id:randomUUID(),role,...value,before,revision,assignment,taskRoles,expiresAt:new Date(now()+10*60_000).toISOString()};
      await tx.aiActions.append({id:proposal.id,actor,action:"proposed",snapshot:proposal});
      return proposal;
    });
  }
  async function resolve({scope,actor,role,id:proposalId,confirm}){
    if(!id(proposalId)||typeof confirm!=="boolean")throw fail("Ungültige Bestätigung");
    const extraRoles=confirm?await domain.snapshot(async(state,read)=>{
      if(!read||state.scenario_id!==scope.id||state.generation!==scope.generation)throw fail("Arbeitsbereich gewechselt",409);
      const record=await read.aiActions.get({scope,id:proposalId,actor});
      return record?.proposal?.role===role?record.proposal.taskRoles??[]:[];
    }):[];
    return guarded({scope,actor,role,extraRoles},async (tx,state)=>{
      const record=await tx.aiActions.get({id:proposalId,actor});
      const p=record?.proposal;
      if(!p||p.role!==role)throw fail("Vorschlag nicht gefunden",404);
      if(!confirm){
        if(record.terminal)return {status:record.terminal.action,replayed:true};
        await tx.aiActions.append({id:proposalId,actor,action:"rejected",snapshot:{role}});
        return {status:"rejected"};
      }
      await authorize({action:p.action,parameters:p.parameters,actor,role});
      if(record.terminal){
        if(record.terminal.action==="confirmed")return {status:"confirmed",result:record.terminal.snapshot.result,replayed:true};
        throw fail("Vorschlag wurde verworfen",409);
      }
      if(now()>=Date.parse(p.expiresAt))throw fail("Vorschlag abgelaufen",409);
      const {action,parameters}=validateAiAction({action:p.action,parameters:p.parameters});
      const {id:targetId,...payload}=parameters;
      // Reuse the established transaction-bound commands rather than duplicating
      // their business rules, numbering, revision checks or operational history.
      const nested={atomic:(_options,callback)=>callback(tx,state)};
      const board=createOperationalBoardCommands({domain:nested});
      const tasks=createOperationalTaskCommands({domain:nested,getDefaultDueMinutes,checklist});
      const args={scope,actor,roleId:role,id:targetId,taskId:targetId,payload,expectedRevision:p.revision};
      let result;
      switch(action){
        case "board.create":result=await board.create(args);break;
        case "board.edit":result=await board.edit(args);break;
        case "board.move":result=await board.move({...args,from:p.before.columnId,to:payload.to});break;
        case "board.assignVehicle":
        case "board.assignBrigade":{
          const group=action==="board.assignBrigade";
          const actual=(await tx.units.list()).filter(u=>group?u.organization_label===payload.groupName&&u.origin!=="clone":u.unit_id===payload.vehicleId)
            .map(u=>({id:u.unit_id,label:u.unit_label,source:u.incident_id??null})).sort((a,b)=>a.id.localeCompare(b.id));
          if(!isDeepStrictEqual(actual,p.assignment))throw fail("Fahrzeugzuordnungen inzwischen geändert",409);
          result=await board.assign({...args,group,payload:{...payload,expectedSources:Object.fromEntries(actual.map(u=>[u.id,u.source]))}});break;
        }
        case "task.create":result=await tasks.create(args);break;
        case "task.edit":result=await tasks.edit(args);break;
        case "task.status":result=await tasks.changeStatus({...args,toStatus:payload.status});break;
        case "protocol.create":{
          const intake=createOperationalProtocolIntake({domain:nested,getDefaultDueMinutes});
          result=await intake.create({scope,actor,actorRole:role,payload:protocolPayload(payload),requestKey:proposalId,
            staffDirectCommunication:input=>staffIncomingCommunication(input,actor.roles.map(canonicalRoleId),{by:actor.label}),
            authorizeConfirmation:()=>defaultConfirmation()});
          break;
        }
        case "etb.create":result=await tx.etb.add({body:{...payload,scenarioId:scope.id,requestId:proposalId},user:{id:actor.id,displayName:actor.label,username:actor.username,role,roles:actor.roles}});break;
        case "geo.store":case "geo.correct":case "geo.forget":result=await geo.apply({requestId:proposalId,action,targetId,actor,role,parameters:payload,revision:p.revision});break;
        case "memory.store":result=await tx.aiMemory.create({actor,role,parameters:payload});break;
        case "memory.correct":
        case "memory.forget":result=await tx.aiMemory.revise({actor,role,id:targetId,parameters:payload,expectedRevision:p.revision,forget:action==="memory.forget"});break;
        default:throw fail("Unzulässige KI-Aktion");
      }
      await tx.aiActions.append({id:proposalId,actor,action:"confirmed",snapshot:{role,result}});
      return {status:"confirmed",result,action};
    });
  }
  return Object.freeze({prepare,resolve});
}
