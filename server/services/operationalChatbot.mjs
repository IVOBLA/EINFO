// Simulations use the same scoped operational domain as human operators.
// The LLM result is an untrusted proposal, not a write-capable snapshot.
import {createHash} from "node:crypto";
import {validateSimulationResponse} from "../utils/simulationContract.mjs";
import {calculateRoles,isAllowedOperation,normalizeRole,isStabsstelle,isExterneStelle,isMeldestelle} from "../utils/simulationRolePolicy.mjs";
import {incidentInputFromRow} from "./operationalBoardCommands.mjs";
import {protocolInputFromRow} from "./operationalProtocolCommands.mjs";
import {projectOperationalBoard} from "./operationalBoardProjection.mjs";
import {projectOperationalProtocolRow} from "./operationalProtocolProjection.mjs";
import {projectScenarioSettings} from "./operationalScenarioProjection.mjs";
import {subjectFromInformation} from "../utils/geschaeftsbuch.mjs";
import {isDiscarded} from "../utils/protocolDiscard.mjs";
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const text=v=>typeof v==="string"?v.trim():"";
const roles=v=>[...new Set((Array.isArray(v)?v:typeof v==="string"?v.split(/[,;]/):[]).map(normalizeRole).filter(Boolean))];
const sender=op=>[op.anvon,op.ab,op.av,op.von,op.from,op.sender,op.r,op.assignedBy,op.responsible,op.createdBy,op.originRole,op.fromRole].map(text).find(Boolean)||"LTSTB";
const actor={id:"system:simulation",label:"Chatbot"};
function uuid(seed){
  const h=createHash("sha256").update(seed).digest("hex");
  return h.slice(0,8)+"-"+h.slice(8,12)+"-4"+h.slice(13,16)+"-8"+h.slice(17,20)+"-"+h.slice(20,32);
}
// Verworfene Meldungen sieht die Simulation nicht: Sie beantwortet sie nicht und leitet nichts daraus ab.
const openMessages=async(tx,state)=>(await tx.protocol.list()).filter(row=>!isDiscarded(row)).map(row=>projectOperationalProtocolRow(row,state));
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
    return {roles:roleState,board,taskBoards,protocol:protocol.filter(entry=>!isDiscarded(entry)),scenario:projectScenarioSettings(state),scope:{id:state.scenario_id,generation:state.generation}};
  }
  // The benchmark needs the actual state in the fenced transaction, not
  // identities guessed from a model response. This uses the same Core read
  // projections as the chatbot, without a nested transaction or external I/O.
  async function captureWithin(tx,state,roleState,lease){
    await lease.assertExclusive();
    const rows=await tx.incidents.list();
    const protocol=await openMessages(tx,state);
    const board=projectOperationalBoard(rows);
    const revisions={
      incidents:Object.fromEntries(rows.map(row=>[row.id,row.revision])),
      protocol:Object.fromEntries(protocol.map(row=>[row.id,row.revision]))
    };
    const validationContext={
      activeRoles:[...roleState.active],incidentIds:rows.map(row=>row.id),
      protocolNumbers:protocol.map(row=>row.nr),taskIds:[] // strict normal phases cannot apply task effects
    };
    await lease.assertExclusive();
    return {scope:{id:state.scenario_id,generation:state.generation},roles:roleState,board,protocol,revisions,validationContext};
  }
  async function captureValidatedContext({scope,lease,includeTasks=false}){
    if(typeof lease?.assertExclusive!=="function"||typeof getOnlineRoles!=="function")
      throw fail("Strikter Simulationskontext benötigt exklusive Wartungsverriegelung");
    await lease.assertExclusive();
    const roleState=calculateRoles(await getOnlineRoles());
    const roleIds=includeTasks?roleState.active:[];
    return domain.atomic({scope,board:true,...(includeTasks?{roleIds}:{})},async(tx,state)=>{
      const snapshot=await captureWithin(tx,state,roleState,lease);
      if(includeTasks){
        const boards=await tx.tasks.boards();
        // Keep task write identities, links to attachments and user metadata
        // out of the model projection. Task commands remain forbidden.
        snapshot.readOnlyTasks=roleIds.flatMap(role=>boards[role].items.map(
          ({title,desc,status,responsible,originProtocolNr,relatedIncidentId})=>
            ({title,desc,status,responsible,originProtocolNr,relatedIncidentId})));
        await lease.assertExclusive();
      }
      return snapshot;
    });
  }
  async function applyInternal({scope,context,operations},strict=null){
    if(typeof getOnlineRoles!=="function")throw fail("Simulationsrollen nicht verfügbar",503);
    if(!context||context.scope?.id!==scope.id||context.scope?.generation!==scope.generation||typeof context.stepId!=="string"||!/^[-\w:.]{1,100}$/.test(context.stepId)||typeof context.capturedAt!=="string"||
      !Number.isFinite(Date.parse(context.capturedAt))||!context.incidents||!context.protocol)throw fail("Simulationskontext fehlt");
    const key=JSON.stringify([scope.id,scope.generation,context.stepId]);
    let create=operations?.board?.createIncidentSites??[],update=operations?.board?.updateIncidentSites??[],messages=operations?.protokoll?.create??[];
    if([create,update,messages].some(v=>!Array.isArray(v)||v.length>500))throw fail("Simulationsoperationen ungültig");
    const roleState=calculateRoles(await getOnlineRoles()),active=roleState.active,allowedRoles=[...active,...roleState.missing];
    return domain.atomic({scope,board:true},async(tx,state)=>{
      const created=[],updated=[],published=[];
      const rows=await tx.incidents.list(),byId=new Map(rows.map(r=>[r.id,r]));
      let entries;
      if(strict){
        await strict.lease.assertExclusive();
        entries=await openMessages(tx,state);
        const validation=validateSimulationResponse(strict.raw,strict.phase,{
          activeRoles:active,incidentIds:new Set(byId.keys()),protocolNumbers:new Set(entries.map(row=>row.nr))
        });
        if(!validation.valid)throw fail("Ungültige KI-Antwort: "+validation.error);
        // Independent ScenarioPack cases have no task deltas or open questions;
        // the continuous course names its open questions explicitly. Answers
        // to them do not count against the limit of free messages. Never drop
        // effects, truncate or partially apply replies.
        if(strict.phase==="experimental"){
          const all=validation.parsed.operations.protokoll.create,open=context.openProtocolNumbers??[];
          const entries=all.filter(row=>row.bezugNr===undefined),answered=all.filter(row=>row.bezugNr!==undefined).map(row=>row.bezugNr);
          if(!Number.isSafeInteger(context.protocolMin)||context.protocolMin<0||entries.length<context.protocolMin||
            !Number.isSafeInteger(context.protocolLimit)||context.protocolLimit<0||context.protocolLimit>500||
            entries.length>context.protocolLimit||!Array.isArray(open)||answered.some(nr=>!open.includes(nr))||new Set(answered).size!==answered.length||
            !Array.isArray(context.activeRoles)||JSON.stringify(active)!==JSON.stringify(context.activeRoles))
            throw fail("Experimenteller Meldungsrahmen oder Rollenstand ungültig",409);
        }
        const verified=validation.parsed.operations;
        create=verified.board?.createIncidentSites??[];
        update=verified.board?.updateIncidentSites??[];
        messages=verified.protokoll.create;
        const seen=new Set(),supported=new Set(["content","status","ort","typ","description","latitude","longitude"]);
        for(const [kind,items] of [["create",create],["update",update]]){
          for(const op of items){
            const fields=kind==="create"?op:op.changes;
            if(Object.keys(fields).some(field=>!supported.has(field)))
              throw fail("KI-Einsatzstellenfeld nicht sicher anwendbar");
            if(Object.hasOwn(fields,"latitude")!==Object.hasOwn(fields,"longitude"))
              throw fail("KI-Koordinatenpaar unvollständig");
            if(Object.hasOwn(fields,"content")&&!text(fields.content))throw fail("KI-Einsatzstellentitel fehlt");
            if(kind==="update"){
              if(seen.has(op.incidentId)||context.incidents[op.incidentId]!==byId.get(op.incidentId)?.revision)
                throw fail("KI-Einsatzstellenbezug veraltet oder doppelt",409);
              seen.add(op.incidentId);
            }
          }
        }
        for(const op of messages){
          if(!text(op.information)||!isAllowedOperation(op,active,{allowedRoles,allowExternal:true,operationType:"protokoll.create"}))
            throw fail("KI-Meldung nicht sicher anwendbar");
          if((op.ergehtAn??[]).some(value=>{const role=normalizeRole(value);return !isStabsstelle(role)&&!isExterneStelle(role)&&!isMeldestelle(role);}))
            throw fail("KI-Meldung enthält unbekannte Empfängerrolle");
          const target=responseTarget(entries,op);
          if(target&&!target.rueckmeldung1&&context.protocol[target.id]!==target.revision)
            throw fail("KI-Meldungsbezug veraltet",409);
        }
      }
      for(const [index,op] of create.entries()){
        if(!isAllowedOperation(op,active,{allowedRoles,operationType:"board.create"})){if(strict)throw fail("KI-Operation nicht zulässig",409);continue;}
        const id=uuid(key+":incident:"+index),at=new Date(context.capturedAt).toISOString();
        const result=await tx.incidents.create({id,actor,input:{title:text(op.content)||"Einsatzstelle (KI)",columnId:"neu",sortOrder:2147483647,
          incidentType:strict?text(op.typ)||null:text(op.description)||null,description:text(op.description),details:{ort:text(op.ort),timestamp:at,updated:at},
          ...(strict?{columnId:({open:"neu",active:"in-bearbeitung",closed:"erledigt"})[op.status],latitude:op.latitude??null,longitude:op.longitude??null}: {})}});
        if(!result.replayed)created.push(op);
      }
      for(const op of update){
        if(!isAllowedOperation(op,active,{allowedRoles,operationType:"board.update"})){if(strict)throw fail("KI-Operation nicht zulässig",409);continue;}
        const old=byId.get(op.incidentId);
        if(!old||context.incidents[old.id]!==old.revision){if(strict)throw fail("KI-Einsatzstellenbezug veraltet",409);continue;}
        const row=await tx.incidents.get({id:old.id});
        if(row.revision!==old.revision){if(strict)throw fail("KI-Einsatzstellenbezug veraltet",409);continue;}
        const changes=op.changes??{},input=incidentInputFromRow(row);
        if(text(changes.content))input.title=text(changes.content);
        if(typeof changes.description==="string")input.description=changes.description;
        if(typeof changes.ort==="string")input.details={...input.details,ort:changes.ort};
        if(strict){
          if(Object.hasOwn(changes,"typ"))input.incidentType=text(changes.typ)||null;
          if(Object.hasOwn(changes,"latitude")){input.latitude=changes.latitude;input.longitude=changes.longitude;}
        }
        input.details={...input.details,updated:new Date(context.capturedAt).toISOString()};
        let revised=await tx.incidents.revise({id:row.id,actor,expectedRevision:row.revision,input});
        const target=changes.status;
        if(["neu","in-bearbeitung","erledigt"].includes(target)&&target!==row.column_id)
          await tx.incidents.move({id:row.id,actor,expectedRevision:revised.revision,fromColumnId:row.column_id,toColumnId:target,toIndex:2147483647});
        updated.push(op);
      }
      entries??=await openMessages(tx,state);
      for(const [index,op] of messages.entries()){
        if(!isAllowedOperation(op,active,{allowedRoles,allowExternal:true,operationType:"protokoll.create"})||!text(op.information)){if(strict)throw fail("KI-Meldung nicht zulässig",409);continue;}
        const recipients=roles(op.ergehtAn);
        const requestKey="sim:"+createHash("sha256").update(key+":protocol:"+index).digest("hex");
        const result=await tx.protocol.create({actor,requestKey,input:{eventAt:new Date(context.capturedAt).toISOString(),direction:strict?op.richtung:"ein",channel:"CHATBOT",
          messageType:text(op.infoTyp)||"Info",sender:sender(op),content:text(op.information),status:"open",
          recipients:recipients.map(r=>({id:r,label:r})),actions:Array.from({length:5},(_,i)=>({action:"",responsibility:i===0?recipients[0]??null:null,status:"open"})),
          details:{betreff:subjectFromInformation(op.information),ergehtAnText:recipients.join(", "),rueckmeldung1:"",meta:{createdByRole:"LTSTB"}}}});
        if(result.replayed)continue;
        published.push(op);
        const target=responseTarget(entries,op);
        if(!target||target.rueckmeldung1)continue;
        if(context.protocol[target.id]!==target.revision){if(strict)throw fail("KI-Meldungsbezug veraltet",409);continue;}
        const row=await tx.protocol.getLocked({nr:target.nr});
        if(row.revision!==target.revision){if(strict)throw fail("KI-Meldungsbezug veraltet",409);continue;}
        const input=protocolInputFromRow(row);
        await tx.protocol.revise({id:row.id,actor,expectedRevision:row.revision,input:{...input,details:{...input.details,rueckmeldung1:"answered"}}});
        target.rueckmeldung1="answered";
      }
      if(strict)await strict.lease.assertExclusive();
      const result={board:{appliedCount:created.length+updated.length,appliedOps:{createIncidentSites:created,updateIncidentSites:updated}},
        aufgaben:{appliedCount:0,appliedOps:{create:[],update:[]}},protokoll:{appliedCount:published.length,appliedOps:{create:published}}};
      if(strict?.includeSnapshot)result.snapshot=await captureWithin(tx,state,roleState,strict.lease);
      return result;
    });
  }
  // Internal-only benchmark path. Existing trigger/LLM merged production
  // operations keep their current behavior until the raw-response boundary
  // is wired separately. Strict use requires the exclusive Core lease.
  const apply=args=>applyInternal(args);
  async function applyValidated({scope,context,raw,phase,lease,includeSnapshot=false}){
    if(!["start","operations","experimental"].includes(phase)||typeof raw!=="string"||raw.length>2*1024*1024||typeof lease?.assertExclusive!=="function"||typeof includeSnapshot!=="boolean")
      throw fail("Strikte KI-Anwendung benötigt Phase, Rohantwort und exklusive Wartungsverriegelung");
    await lease.assertExclusive();
    return applyInternal({scope,context,operations:null},{raw,phase,lease,includeSnapshot});
  }
  return Object.freeze({read,apply,applyValidated,captureValidatedContext});
}
