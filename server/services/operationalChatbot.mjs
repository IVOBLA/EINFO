// Simulations use the same scoped operational domain as human operators.
// The LLM result is an untrusted proposal, not a write-capable snapshot.
import {createHash} from "node:crypto";
import {calculateRoles} from "../../chatbot/server/roles_sync.js";
import {isAllowedOperation} from "../../chatbot/server/simulation_helpers.js";
import {normalizeRole} from "../../chatbot/server/field_mapper.js";
import {incidentInputFromRow} from "./operationalBoardCommands.mjs";
import {protocolInputFromRow} from "./operationalProtocolCommands.mjs";
import {projectOperationalProtocolRow} from "./operationalProtocolProjection.mjs";
import {projectScenarioSettings} from "./operationalScenarioProjection.mjs";
import {subjectFromInformation} from "../utils/geschaeftsbuch.mjs";
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const text=v=>typeof v==="string"?v.trim():"";
const roles=v=>[...new Set((Array.isArray(v)?v:typeof v==="string"?v.split(/[,;]/):[]).map(normalizeRole).filter(Boolean))];
const sender=op=>[op.anvon,op.ab,op.av,op.von,op.from,op.sender,op.r,op.assignedBy,op.responsible,op.createdBy,op.originRole,op.fromRole].map(text).find(Boolean)||"LTSTB";
const actor={id:"system:simulation",label:"Chatbot"};
function uuid(seed){
  const h=createHash("sha256").update(seed).digest("hex");
  return h.slice(0,8)+"-"+h.slice(8,12)+"-4"+h.slice(13,16)+"-8"+h.slice(17,20)+"-"+h.slice(20,32);
}
function responseTarget(entries,op){
  if(Number.isFinite(op.bezugNr))return entries.find(p=>p.nr===op.bezugNr);
  if(!/rueckmeldung|rückmeldung/i.test(op.infoTyp||""))return;
  const from=normalizeRole(sender(op)),to=roles(op.ergehtAn);
  return entries.filter(p=>!p.rueckmeldung1&&p.uebermittlungsart?.kanalNr!=="CHATBOT"&&
    !["CHATBOT","LTSTB","simulation-worker","bot"].includes(p.createdBy)&&
    (/rueckfrage|rückfrage/i.test(p.infoTyp)||p.information?.includes("?"))&&
    roles(p.ergehtAn).includes(from)&&to.includes(normalizeRole(p.anvon))).at(-1);
}
export function createOperationalChatbot({domain,getOnlineRoles}){
  async function read(read,state){
    if(typeof getOnlineRoles!=="function")throw fail("Simulationsrollen nicht verfügbar",503);
    const roleState=calculateRoles(await getOnlineRoles());
    const [board,taskBoards,protocol]=await Promise.all([read.board(),read.taskBoards({roleIds:[...roleState.active,...roleState.missing]}),read.protocolEntries()]);
    return {roles:roleState,board,taskBoards,protocol,scenario:projectScenarioSettings(state),scope:{id:state.scenario_id,generation:state.generation}};
  }
  async function apply({scope,context,operations}){
    if(typeof getOnlineRoles!=="function")throw fail("Simulationsrollen nicht verfügbar",503);
    if(!context||context.scope?.id!==scope.id||context.scope?.generation!==scope.generation||typeof context.stepId!=="string"||!/^[-\w:.]{1,100}$/.test(context.stepId)||typeof context.capturedAt!=="string"||
      !Number.isFinite(Date.parse(context.capturedAt))||!context.incidents||!context.protocol)throw fail("Simulationskontext fehlt");
    const key=JSON.stringify([scope.id,scope.generation,context.stepId]);
    const create=operations?.board?.createIncidentSites??[],update=operations?.board?.updateIncidentSites??[],messages=operations?.protokoll?.create??[];
    if([create,update,messages].some(v=>!Array.isArray(v)||v.length>500))throw fail("Simulationsoperationen ungültig");
    const roleState=calculateRoles(await getOnlineRoles()),active=roleState.active,allowedRoles=[...active,...roleState.missing];
    return domain.atomic({scope,board:true},async(tx,state)=>{
      const created=[],updated=[],published=[];
      const rows=await tx.incidents.list(),byId=new Map(rows.map(r=>[r.id,r]));
      for(const [index,op] of create.entries()){
        if(!isAllowedOperation(op,active,{allowedRoles,operationType:"board.create"}))continue;
        const id=uuid(key+":incident:"+index),at=new Date(context.capturedAt).toISOString();
        const result=await tx.incidents.create({id,actor,input:{title:text(op.content)||"Einsatzstelle (KI)",columnId:"neu",sortOrder:2147483647,
          incidentType:text(op.description)||null,description:text(op.description),details:{ort:text(op.ort),timestamp:at,updated:at}}});
        if(!result.replayed)created.push(op);
      }
      for(const op of update){
        if(!isAllowedOperation(op,active,{allowedRoles,operationType:"board.update"}))continue;
        const old=byId.get(op.incidentId);
        if(!old||context.incidents[old.id]!==old.revision)continue;
        const row=await tx.incidents.get({id:old.id});
        if(row.revision!==old.revision)continue;
        const changes=op.changes??{},input=incidentInputFromRow(row);
        if(text(changes.content))input.title=text(changes.content);
        if(typeof changes.description==="string")input.description=changes.description;
        if(typeof changes.ort==="string")input.details={...input.details,ort:changes.ort};
        input.details={...input.details,updated:new Date(context.capturedAt).toISOString()};
        let revised=await tx.incidents.revise({id:row.id,actor,expectedRevision:row.revision,input});
        const target=changes.status;
        if(["neu","in-bearbeitung","erledigt"].includes(target)&&target!==row.column_id)
          await tx.incidents.move({id:row.id,actor,expectedRevision:revised.revision,fromColumnId:row.column_id,toColumnId:target,toIndex:2147483647});
        updated.push(op);
      }
      const entries=(await tx.protocol.list()).map(row=>projectOperationalProtocolRow(row,state));
      for(const [index,op] of messages.entries()){
        if(!isAllowedOperation(op,active,{allowedRoles,allowExternal:true,operationType:"protokoll.create"})||!text(op.information))continue;
        const recipients=roles(op.ergehtAn);
        const requestKey="sim:"+createHash("sha256").update(key+":protocol:"+index).digest("hex");
        const result=await tx.protocol.create({actor,requestKey,input:{eventAt:new Date(context.capturedAt).toISOString(),direction:"ein",channel:"CHATBOT",
          messageType:text(op.infoTyp)||"Info",sender:sender(op),content:text(op.information),status:"open",
          recipients:recipients.map(r=>({id:r,label:r})),actions:Array.from({length:5},(_,i)=>({action:"",responsibility:i===0?recipients[0]??null:null,status:"open"})),
          details:{betreff:subjectFromInformation(op.information),ergehtAnText:recipients.join(", "),rueckmeldung1:"",meta:{createdByRole:"LTSTB"}}}});
        if(result.replayed)continue;
        published.push(op);
        const target=responseTarget(entries,op);
        if(!target||target.rueckmeldung1||context.protocol[target.id]!==target.revision)continue;
        const row=await tx.protocol.getLocked({nr:target.nr});
        if(row.revision!==target.revision||row.completed_at)continue;
        const input=protocolInputFromRow(row);
        await tx.protocol.revise({id:row.id,actor,expectedRevision:row.revision,input:{...input,details:{...input.details,rueckmeldung1:"answered"}}});
        target.rueckmeldung1="answered";
      }
      return {board:{appliedCount:created.length+updated.length,appliedOps:{createIncidentSites:created,updateIncidentSites:updated}},
        aufgaben:{appliedCount:0,appliedOps:{create:[],update:[]}},protokoll:{appliedCount:published.length,appliedOps:{create:published}}};
    });
  }
  return Object.freeze({read,apply});
}
