// HTTP-compatible Meldestelle commands. The caller supplies authenticated
// actor/roles and checks the app permission. Scope and all mutable checks
// (revision, print status, edit lease, origin task) are enforced in Core.
import {randomUUID} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {protocolInputFor,plannedProtocolTasks} from "./operationalProtocolIntake.mjs";
import {projectOperationalProtocolRow} from "./operationalProtocolProjection.mjs";
import {canonicalRoleId,ensureS2InNextFreeRow} from "../utils/protocolTaskRules.mjs";
import {msCanEditCoreFields,isProtocolCoreFieldPath,msCanCompleteChannel,isChannelOnlyChange} from "../utils/protocolCoreEdit.mjs";
import {sanitizeProtocolConfirmation,normalizeConfirmation,needsProtocolConfirmation} from "../utils/protocolConfirmation.mjs";
import {authorizeDiscard,isDiscarded} from "../utils/protocolDiscard.mjs";
import {PROTOCOL_BUSY,withProtocolClaim} from "../utils/protocolClaims.mjs";
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const own=(obj,key)=>Object.hasOwn(obj,key);
const fields=["datum","zeit","uebermittlungsart","anvon","infoTyp","information","betreff","zu","anmerkungen","rueckmeldung1","ergehtAnText","prioritaet","lagebericht","verantwortliche","ergehtAn","massnahmen","relatedIncidentId"];
const actorRoles=actor=>new Set((actor.roles??[]).map(canonicalRoleId).filter(Boolean));
const isMs=roles=>roles.has("MS")||roles.has("MELDESTELLE");
export function protocolInputFromRow(row){
  return {eventAt:new Date(row.event_at).toISOString(),direction:row.direction,channel:row.channel,messageType:row.message_type,
    sender:row.sender,content:row.content,responsibility:row.responsibility,status:row.status,acknowledgedAt:row.acknowledged_at,
    completedAt:row.completed_at,incidentId:row.incident_id,details:row.details??{},actions:row.actions,recipients:row.recipients};
}
function candidate(row,state,payload){
  const previous=projectOperationalProtocolRow(row,state);
  const next={...previous,...Object.fromEntries(fields.filter(k=>own(payload,k)).map(k=>[k,structuredClone(payload[k])]))};
  if(own(payload,"zu"))next.zu=typeof next.zu==="string"?next.zu.trim():"";
  if(own(payload,"anmerkungen"))next.anmerkungen=String(next.anmerkungen??"").trim();
  ensureS2InNextFreeRow(next);
  return {previous,next};
}
function validateRevision(row,revision){
  if(revision!=null&&row.revision!==revision)throw fail("Meldung wurde bereits geändert",409);
}
// Erledigte und verworfene Meldungen sind für jede Änderung gesperrt.
function finalized(row){
  if(isDiscarded(row))throw fail("DISCARDED",409);
  if(row.completed_at!=null)throw fail("FINALIZED",409);
}
function verifyScope(state,scope){
  if(!state||state.scenario_id!==scope.id||state.generation!==scope.generation)throw fail("Arbeitsbereich oder Startgeneration veraltet",409);
}
function applyInput(row,previous,next){
  const prior=protocolInputFromRow(row),mapped=protocolInputFor(next,row.details?.meta??{});
  // Keep canonical timestamp (also in the repeated autumn hour), recipient
  // acknowledgements and fields not editable through the existing form.
  const input={...prior,...mapped,details:{...prior.details,...mapped.details},status:prior.status,
    responsibility:prior.responsibility,acknowledgedAt:prior.acknowledgedAt,completedAt:prior.completedAt};
  if(next.datum===previous.datum&&next.zeit===previous.zeit)input.eventAt=prior.eventAt;
  if(isDeepStrictEqual(next.ergehtAn,previous.ergehtAn))input.recipients=prior.recipients;
  else{
    const old=new Map(prior.recipients.map(r=>[r.id,r.acknowledgedAt]));
    input.recipients=input.recipients.map(r=>({...r,acknowledgedAt:old.get(r.id)??null}));
  }
  if(isDeepStrictEqual(next.massnahmen,previous.massnahmen))input.actions=prior.actions;
  if(!own(prior.details,"meta"))delete input.details.meta;
  return input;
}
// Ausschließlich die auf diesem Scan gefundenen Ergänzungen dürfen die
// Kernfeldsperre passieren. Der vorhandene Meldungstext bleibt exakt erhalten.
function isScannedCoreAddition(key,previous,next,scan){
  const found=field=>scan.handwritten?.includes(field)&&scan.fields?.[field]?.empty===true&&
    scan.fields[field].ink===true&&!!scan.fields[field].crop;
  if(key==="information"){
    const before=String(previous.information??""),after=next.information;
    if(!found("informationAddition")||typeof after!=="string")return false;
    const prefix=before?before+"\n":"";
    return after.startsWith(prefix)&&!!after.slice(prefix.length).trim();
  }
  if(key==="uebermittlungsart"){
    const {kanalNr:before,...direction}=previous.uebermittlungsart??{};
    const {kanalNr:after,...nextDirection}=next.uebermittlungsart??{};
    return found("kanal")&&!String(before??"").trim()&&typeof after==="string"&&!!after.trim()&&isDeepStrictEqual(direction,nextDirection);
  }
  if(key==="anvon")return found("anvon")&&!String(previous.anvon??"").trim()&&typeof next.anvon==="string"&&!!next.anvon.trim();
  return false;
}
export function createOperationalProtocolCommands({domain,getDefaultDueMinutes,isPrimaryOnline,getEditScan,clock=Date.now}){
  async function edit({scope,nr,actor,payload={},expectedRevision}){
    // Determine board-lock set from a consistent read. A concurrent edit
    // cannot change this set unnoticed: the locked revision is rechecked.
    const prepared=await domain.snapshot(async(state,read)=>{
      verifyScope(state,scope);
      const [row]=await read.protocol.listByGz({numbers:[nr]});
      if(!row)throw fail("NOT_FOUND",404);
      validateRevision(row,expectedRevision);finalized(row);
      return {revision:row.revision,plan:plannedProtocolTasks(candidate(row,state,payload).next)};
    });
    const roles=actorRoles(actor);
    // Lesen außerhalb der SQL-Transaktion; Scope und Identität unten nochmals
    // gegen die gesperrte Datenbankzeile prüfen.
    if(payload.scanId&&!isMs(roles))throw fail("NOT_MS",403);
    const scan=payload.scanId&&getEditScan?await getEditScan(payload.scanId):null;
    const dueMinutes=prepared.plan.length?await getDefaultDueMinutes():0;
    if(!Number.isFinite(dueMinutes)||dueMinutes<0)throw fail("Aufgabenfrist ungültig",503);
    return domain.atomic({scope,roleIds:prepared.plan.map(t=>t.roleId)},async(tx,state)=>{
      await tx.protocolLocks.acquire({nr,actor});
      const row=await tx.protocol.getLocked({nr});
      validateRevision(row,prepared.revision);finalized(row);
      const {previous,next}=candidate(row,state,payload);
      next.otherRecipientConfirmation=await sanitizeProtocolConfirmation(payload.otherRecipientConfirmation,{
        existing:previous.otherRecipientConfirmation,identity:{displayName:actor.label,username:actor.username,userId:actor.id},actorRoles:roles,isPrimaryOnline,
      });
      if(!previous.otherRecipientConfirmation&&!own(payload,"otherRecipientConfirmation"))delete next.otherRecipientConfirmation;
      const modified=[...new Set([...Object.keys(previous),...Object.keys(next)])].filter(k=>!isDeepStrictEqual(previous[k],next[k]));
      if(!modified.length)return {ok:true,nr,id:row.id,revision:row.revision,unchanged:true};
      const confirmation=normalizeConfirmation(previous.otherRecipientConfirmation);
      // Meldestelle: Kanal bis „Erledigt“ vervollständigen, auch nach Druck oder Bestätigung – sonst nichts.
      const msChannelOnly=isMs(roles)&&modified.every(k=>k==="uebermittlungsart")&&isChannelOnlyChange(previous,next)&&msCanCompleteChannel(previous);
      if(confirmation.confirmed&&confirmation.byRole&&!roles.has(confirmation.byRole)&&!msChannelOnly)throw fail("CONFIRM_LOCKED",403);
      if(isMs(roles)&&!msChannelOnly&&modified.some(isProtocolCoreFieldPath)&&!msCanEditCoreFields({...previous,printCount:row.print_count,history:row.has_print?[{action:"print"}]:[]})){
        const validScan=scan&&scan.status==="ready"&&scan.kind==="entry"&&!scan.savedNr&&scan.nr===nr&&
          scan.entryId===String(row.id)&&scan.scope?.id===scope.id&&scan.scope?.generation===scope.generation;
        if(!validScan||!modified.filter(isProtocolCoreFieldPath).every(key=>isScannedCoreAddition(key,previous,next,scan)))
          throw fail("CORE_LOCKED",409);
      }
      const result=await tx.protocol.revise({id:row.id,expectedRevision:row.revision,actor,input:applyInput(row,previous,next)});
      const meta=row.details?.meta??{};
      const pending=[];
      for(const task of prepared.plan){
        if(meta.createdVia==="task-board"&&meta.originTaskRole===task.roleId&&meta.originTaskId&&
          await tx.tasks.exists({roleId:task.roleId,taskId:meta.originTaskId}))continue;
        pending.push({roleId:task.roleId,taskId:randomUUID(),input:{
          title:task.title,roleLabel:task.label,responsibleId:task.roleId,responsibleLabel:task.label,description:task.desc,status:"Neu",
          originProtocolId:row.id,protocolIds:[],dueAt:new Date(clock()+dueMinutes*60000).toISOString(),
          details:{type:next.infoTyp??"",meta:{source:"protokoll",protoNr:nr}},
        }});
      }
      if(pending.length)await tx.tasks.ensureFromProtocolBatch({actor,tasks:pending});
      return {ok:true,nr,id:result.id,revision:result.revision,zu:result.details?.zu??""};
    });
  }
  async function finalize({scope,nr,actor,manualLtStbConfirm=false,expectedRevision}){
    if(!isMs(actorRoles(actor)))throw fail("NOT_MS",403);
    if(typeof manualLtStbConfirm!=="boolean")throw fail("Bestätigung ungültig");
    return domain.atomic({scope},async(tx,state)=>{
      await tx.protocolLocks.acquire({nr,actor});
      let row=await tx.protocol.getLocked({nr});
      validateRevision(row,expectedRevision);finalized(row);
      const entry=projectOperationalProtocolRow(row,state);
      const needs=needsProtocolConfirmation(entry)&&!entry.otherRecipientConfirmation?.confirmed&&!entry.msManualLtStbConfirmation?.confirmed;
      if(needs&&!manualLtStbConfirm)throw fail("CONFIRM_REQUIRED",409);
      if(needs){
        const input=protocolInputFromRow(row);
        input.details={...input.details,msManualLtStbConfirmation:{confirmed:true,by:actor.label,username:actor.username??null,at:clock()}};
        row=await tx.protocol.revise({id:row.id,expectedRevision:row.revision,actor,input,action:"ms_manual_ltstb_confirm"});
      }
      await tx.protocol.revise({id:row.id,expectedRevision:row.revision,actor,input:{...protocolInputFromRow(row),completedAt:new Date(clock()).toISOString(),status:"done"},action:"ms_done"});
      await tx.protocolLocks.release({nr,actor});
      return {ok:true,nr,item:await tx.protocol.item({nr})};
    });
  }
  // Verwerfen löscht nichts: Inhalt, Geschäftszahl und Verlauf bleiben. Danach lehnt jeder Schreibweg ab.
  async function discard({scope,nr,actor,reason,paperDecision,expectedRevision}){
    const discarded=await authorizeDiscard({roles:actorRoles(actor),actor,reason,paperDecision,isPrimaryOnline,now:clock()});
    // Kein Verwerfen, während die wartende E-Mail zu dieser Meldung gerade hinausgeht (und umgekehrt).
    const result=await withProtocolClaim({scopeId:scope.id,nr},()=>domain.atomic({scope},async tx=>{
      await tx.protocolLocks.acquire({nr,actor});
      const row=await tx.protocol.getLocked({nr});
      validateRevision(row,expectedRevision);finalized(row);
      // Hat der Leiter des Stabes in ESAS bestätigt, kann eine Papierentscheidung das nicht übergehen.
      if(discarded.paper&&normalizeConfirmation(row.details?.otherRecipientConfirmation).confirmed)throw fail("CONFIRM_LOCKED",403);
      const input=protocolInputFromRow(row);
      await tx.protocol.revise({id:row.id,expectedRevision:row.revision,actor,action:"discard",
        input:{...input,status:"discarded",details:{...input.details,discarded}}});
      await tx.protocolLocks.release({nr,actor});
      return {ok:true,nr,item:await tx.protocol.item({nr})};
    }));
    if(result===PROTOCOL_BUSY)throw fail("MAIL_SENDING",409);
    return result;
  }
  async function acquire({scope,nr,actor}){return domain.atomic({scope},tx=>tx.protocolLocks.acquire({nr,actor}));}
  async function release({scope,nr,actor}){return domain.atomic({scope},tx=>tx.protocolLocks.release({nr,actor}));}
  async function releaseForActor({scope,actor}){return domain.atomic({scope},tx=>tx.protocolLocks.releaseForActor({actor}));}
  async function completeActions({scope,numbers,roleId,actor}){
    return domain.atomic({scope},tx=>tx.protocol.completeActions({numbers,roleId:canonicalRoleId(roleId),actor}));
  }
  async function recordPrint({scope,...command}){return domain.atomic({scope},tx=>tx.protocol.recordPrint(command));}
  return Object.freeze({edit,finalize,discard,acquire,release,releaseForActor,completeActions,recordPrint});
}
