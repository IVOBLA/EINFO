import express from "express";
import {createHmac,randomUUID} from "node:crypto";
import {protectAsyncHandlers} from "../utils/asyncRoute.mjs";
import {canonicalRoleId} from "../utils/protocolTaskRules.mjs";
import {sanitizeProtocolConfirmation} from "../utils/protocolConfirmation.mjs";
import {sanitizeDirectCommunication,staffIncomingCommunication} from "../utils/directCommunication.mjs";
import {sanitizeClientRequestId} from "../utils/protocolDuplicates.mjs";
import {sanitizeZu} from "../utils/geschaeftsbuch.mjs";
import {protocolHistoryCsv} from "../utils/protocolCsv.mjs";
import {projectLifecycleJournal} from "../services/operationalScenarioProjection.mjs";
import {protocolWallTime} from "../services/operationalProtocolProjection.mjs";
import {createOperationalProtocolIntake} from "../services/operationalProtocolIntake.mjs";
import {createOperationalProtocolCommands} from "../services/operationalProtocolCommands.mjs";
import {operationalRead,operationalWrite,scopeHeader,scopeOf} from "./operationalHttp.mjs";

const fail=(message,status=400)=>Object.assign(Error(message),{status});
const nrOf=req=>Number(req.params.nr);
const actorReq=req=>({user:req.user}); // never authorize from headers or body
export function createOperationalProtocolRoutes({domain,requireAuth,requireJournalPermission,canEditProtocol,canEditTaskBoard,
  isPrimaryOnline,getDefaultDueMinutes,getEditScan,onCommitted}){
  const router=protectAsyncHandlers(express.Router());
  const intake=createOperationalProtocolIntake({domain,getDefaultDueMinutes});
  const commands=createOperationalProtocolCommands({domain,getDefaultDueMinutes,isPrimaryOnline,getEditScan});
  const edit=async(req,res,next)=>{
    if(!await canEditProtocol(actorReq(req)))throw fail("EDIT_FORBIDDEN",403);
    next();
  };
  const write=(command,permission=edit,requireRevision=false)=>[requireAuth,...(permission?[permission]:[]),operationalWrite(command,{onCommitted,requireRevision,echoScope:true})];
  const validatorKey=randomUUID();
  // Die Liste ist für alle berechtigten Leser gleich. Nach einer Meldung fragen alle Browser fast
  // gleichzeitig: Der jeweils letzte Stand wird einmal berechnet und geteilt, nie ein älterer geliefert,
  // weil jede Anfrage zuerst die Kennung aus der eigenen Datenbanksicht bildet.
  let shared=null;
  async function sharedBody(etag,load){
    if(shared?.etag===etag){
      try{return await shared.body;}catch{/* Berechnung der anderen Anfrage gescheitert: selbst lesen */}
    }
    const own={etag,body:Promise.resolve().then(load)};
    shared=own;
    try{return await own.body;}
    catch(error){if(shared===own)shared=null;throw error;}
  }
  router.get("/",requireAuth,async(req,res)=>{
    const previous=req.get("If-None-Match");
    const result=await domain.snapshot(async(state,read)=>{
      if(!read)throw fail("Arbeitsbereich noch nicht eingerichtet",503);
      const scope=scopeOf(state);
      const version=await read.protocolVersion();
      const digest=createHmac("sha256",validatorKey).update(JSON.stringify([scope,version])).digest("base64url");
      const etag=`W/"${digest}"`;
      if(previous===etag)return {scope,etag,body:null};
      return {scope,etag,body:await sharedBody(etag,async()=>JSON.stringify({ok:true,items:await read.protocolEntries()}))};
    },{readOnly:true});
    res.set(scopeHeader,JSON.stringify(result.scope));
    res.set("Cache-Control","private, no-store");
    res.set("ETag",result.etag);
    if(result.body===null)return res.status(304).end();
    res.type("json").send(result.body);
  });
  router.get("/csv/file",requireAuth,requireJournalPermission,async(req,res)=>{
    const csv=await domain.snapshot(async(_state,r)=>{
      if(!r)throw fail("Arbeitsbereich noch nicht eingerichtet",503);
      return protocolHistoryCsv([...await r.protocolEntries(),...projectLifecycleJournal(await r.lifecycleJournal())]);
    });
    res.set("Content-Disposition",'attachment; filename="protocol.csv"').type("text/csv").send(csv);
  });
  router.get("/:nr(\\d+)",requireAuth,operationalRead(domain,async(r,_s,req)=>({ok:true,item:await r.protocolEntry({nr:nrOf(req)})})));
  router.post("/",...write(async(c,req)=>{
    const canProtocol=await canEditProtocol(actorReq(req)),canTasks=await canEditTaskBoard(actorReq(req));
    const override=["1","true","yes","on"].includes(String(req.get("x-protocol-task-override")??"").trim().toLowerCase())&&canTasks;
    const {clientRequestId,confirmDuplicate,taskId,...payload}=c.payload;
    const originId=String(taskId??payload.meta?.taskId??"").trim();
    const roleId=canonicalRoleId(c.actor.roles[0]);
    // A header-less task replay can return only a persisted matching command,
    // never create a message via a permission the actor does not have.
    const replayOnly=!canProtocol&&!override&&canTasks&&!!clientRequestId&&!!originId;
    if(!canProtocol&&!override&&!replayOnly)throw fail("EDIT_FORBIDDEN",403);
    if((override||replayOnly)&&(!originId||!roleId))throw fail("Aufgabenbezug erforderlich");
    const requestKey=clientRequestId===undefined?randomUUID():sanitizeClientRequestId(clientRequestId);
    if(!requestKey)throw fail("Meldungsanfrage-ID ungültig");
    delete payload.directCommunication;
    delete payload.discarded;
    if(req.einfoMailAttested===true){
      const dc=sanitizeDirectCommunication(c.payload.directCommunication);
      if(dc)payload.directCommunication=dc;
    }
    payload.zu=sanitizeZu(payload.zu);
    payload.anmerkungen=String(payload.anmerkungen??"").trim();
    return intake.create({...c,payload,actorRole:roleId,requestKey,confirmDuplicate:confirmDuplicate===true||confirmDuplicate==="true",
      originTask:override||replayOnly?{roleId,taskId:originId}:null,replayOnly,
      staffDirectCommunication:req.einfoMailAttested===true?null:
        input=>staffIncomingCommunication(input,c.actor.roles.map(canonicalRoleId),{by:c.actor.label||c.actor.username||""}),
      authorizeConfirmation:input=>sanitizeProtocolConfirmation(input,{existing:null,
        identity:{userId:c.actor.id,displayName:c.actor.label,username:c.actor.username},
        actorRoles:new Set(c.actor.roles.map(canonicalRoleId)),isPrimaryOnline})});
  },null));
  router.put("/:nr(\\d+)",...write((c,req)=>commands.edit({...c,nr:nrOf(req)}),edit,true));
  router.post("/:nr(\\d+)/lock",...write((c,req)=>commands.acquire({...c,nr:nrOf(req)})));
  router.delete("/:nr(\\d+)/lock",...write((c,req)=>commands.release({...c,nr:nrOf(req)}),null));
  const finalize=(c,req)=>commands.finalize({...c,nr:nrOf(req),manualLtStbConfirm:c.payload.manualLtStbConfirm??false});
  router.post("/:nr(\\d+)/finalize",...write(finalize,null,true));
  router.post("/:nr(\\d+)/ms-done",...write(finalize,null,true));
  // Verwerfen: LtStb (Vertretung wie bei der Bestätigung) oder Meldestelle mit Papierentscheidung des LtStb.
  router.post("/:nr(\\d+)/discard",...write((c,req)=>commands.discard({...c,nr:nrOf(req),
    reason:c.payload.reason??"",paperDecision:c.payload.paperDecision??false}),edit,true));
  router.use((err,_req,res,next)=>{
    if(err.message==="DUPLICATE_SUSPECT"){
      const wall=protocolWallTime(err.existingEventAt);
      return res.status(409).json({ok:false,error:err.message,existingNr:err.existingNr,existingZeit:wall.zeit,existingDatum:wall.datum});
    }
    if(err.status===423)return res.status(423).json({ok:false,error:err.message,lockedBy:err.lockedBy,lock:err.lock});
    next(err);
  });
  return router;
}
