import {createConfigModuleStore} from "../services/configModuleStore.mjs";
import {aiGeoKnowledge,geoMemoryContext} from "../services/aiGeoKnowledge.mjs";
import {readAiMemoryContext} from "../services/aiMemoryContext.mjs";
import {readAnalysisOperationalData} from "../services/aiOperationalContext.mjs";
import {readAiRegionalContext} from "../services/aiRegionalContext.mjs";
import express from "express";
import {createOperationalChatbot} from "../services/operationalChatbot.mjs";
import {createOperationalScenarioRun} from "../services/operationalScenarioRun.mjs";
import {createOperationalFetcher} from "../services/operationalFetcher.mjs";
import {isWorkerConfigRequest} from "../utils/workerConfig.mjs";
import {protectAsyncHandlers} from "../utils/asyncRoute.mjs";
import {operationalRead,operationalWrite,expectedScope,scopeOf} from "./operationalHttp.mjs";
import {createOperationalDomain} from "../services/operationalDomain.mjs";
import {createOperationalBoardRoutes} from "./operationalBoardRoutes.mjs";
import {createOperationalTaskRoutes} from "./operationalTaskRoutes.mjs";
import {createOperationalProtocolRoutes} from "./operationalProtocolRoutes.mjs";
import {createOperationalLifecycleRoutes} from "./operationalLifecycleRoutes.mjs";

// Composition entry for server.js. There is one domain/transaction pool for
// all Core HTTP routes. Keep this router unmounted until the remaining Core
// consumers (Meldestelle, lifecycle, ETB, workers) are switched together;
// mounting a subset over the old JSON writers would split authority.
export function createOperationalCoreRoutes({transaction,dataDir,domain=createOperationalDomain({transaction,dataDir}),permissions,getDefaultDueMinutes,onCommitted,loadTemplates,loadEtbPolicy,loadDisasterCategories,checklist,defaultStab,onFetcherCommitted=onCommitted,getOnlineRoles,getSimulationRoles=getOnlineRoles,loadExerciseTemplate,loadGroupLocations,controlSimulationWorker,getEditScan,onChatbotCommitted=onCommitted}){
  const router=protectAsyncHandlers(express.Router());
  const fetcher=createOperationalFetcher({domain});
  const worker=(req,res,next)=>isWorkerConfigRequest(req,process.env.EINFO_INTERNAL_SERVICE_TOKEN)?
    next():res.status(401).json({ok:false,error:"UNAUTHORIZED"});
  const chatbot=createOperationalChatbot({getOnlineRoles});
  const simulation=createOperationalScenarioRun({domain,getOnlineRoles:getSimulationRoles,loadGroupLocations});
  router.get("/internal/chatbot-regional-context",worker,operationalRead(domain,async(read,state,req)=>{
    const context=await readAiRegionalContext(state,{scopeOnly:req.query.scopeOnly==="true"});
    const scope=scopeOf(state);
    const revision=read?await read.aiMemory.sharedRevision({scope}):null;
    const geographicRevision=await aiGeoKnowledge.revision(context.bbox).catch(()=>null);
    return {...context,key:JSON.stringify([context.key,revision,geographicRevision])};
  },{allowEmpty:true}));
  router.get("/internal/chatbot-memory",worker,operationalRead(domain,async(read,state,req)=>{
    const query=String(req.query.q??"").slice(0,1000);
    const [knowledge,area]=await Promise.all([readAiMemoryContext({state,query,sharedOnly:true,...(read?{repository:read.aiMemory}:{})}),readAiRegionalContext(state,{scopeOnly:true})]);
    return [...knowledge,...await geoMemoryContext(area.bbox,query)];
  },{allowEmpty:true}));
  router.get("/internal/chatbot-role-memory",worker,operationalRead(domain,(read,_state,req)=>
    read?read.aiMemory.forRoles({roles:String(req.query.roles??"").split(","),query:String(req.query.q??"").slice(0,1000)}):{}, {allowEmpty:true}));
  router.post("/internal/chatbot-conversation",worker,async(req,res)=>{
    const scope=expectedScope(req);
    res.json(await domain.atomic({scope},tx=>tx.aiConversation.store({input:req.body})));
  });
  router.get("/internal/chatbot-feedback",worker,operationalRead(domain,async(read,state)=>{
    const policy=await createConfigModuleStore("aiMemoryLearning").get();
    return {scope:scopeOf(state),learning:policy.enabled===true,rows:read?await read.aiFeedback.forAnalysis({scope:scopeOf(state),eventType:state.event_type,learning:policy.enabled===true}):[]};
  },{allowEmpty:true}));
  router.post("/internal/chatbot-feedback",worker,async(req,res)=>{
    const scope=expectedScope(req);
    res.json(await domain.atomic({scope},(tx,state)=>tx.aiFeedback.store({eventType:state.event_type,input:req.body})));
  });
  // Einsatzdaten der Lageanalyse, gleiche Aufbereitung wie im Lage-Chat.
  router.get("/internal/chatbot-operational",worker,operationalRead(domain,(read,state)=>read?readAnalysisOperationalData(read,state):{status:"empty"},{allowEmpty:true}));
  router.get("/internal/chatbot-snapshot",worker,operationalRead(domain,chatbot.read));
  router.post("/internal/chatbot-scenario",worker,async(req,res)=>{
    const scope=expectedScope(req);
    const result=await domain.lifecycle.updateSettings({scope,actor:{id:"system:simulation",label:"Chatbot"},patch:req.body?.patch});
    try{await onChatbotCommitted?.({scope,result,kind:"chatbot-scenario",req});}catch(e){console.warn("[core chatbot notification]",e.message);}
    res.json({ok:true});
  });
  // Übungssimulation nach Drehbuch. Der Chatbot steuert Takt und Sprachmodell, geschrieben wird nur hier.
  router.get("/internal/simulation-status",worker,operationalRead(domain,async(read,state)=>({scope:scopeOf(state),...await simulation.status({state,read})}),{allowEmpty:true}));
  router.get("/internal/simulation-unclear",worker,operationalRead(domain,async(read,state)=>({scope:scopeOf(state),fragen:await simulation.unclear({state,read})}),{allowEmpty:true}));
  router.post("/internal/simulation-start",worker,async(req,res)=>{
    const scope=expectedScope(req),template=await loadExerciseTemplate(req.body?.templateId);
    if(!template)return res.status(404).json({ok:false,error:"Szenario nicht gefunden"});
    res.json({ok:true,...await simulation.start({scope,template})});
  });
  router.post("/internal/simulation-halt",worker,async(req,res)=>res.json({ok:true,...await simulation.halt({scope:expectedScope(req),angehalten:req.body?.angehalten===true,beenden:req.body?.beenden===true})}));
  router.post("/internal/simulation-step",worker,async(req,res)=>{
    const scope=expectedScope(req),urteile=req.body?.urteile??[];
    if(!Array.isArray(urteile)||urteile.length>50)return res.status(400).json({ok:false,error:"Urteile ungültig"});
    const result=await simulation.step({scope,urteile});
    if(result.schritt)try{await onChatbotCommitted?.({scope,result,kind:"simulation",req});}catch(e){console.warn("[core simulation notification]",e.message);}
    res.json(result);
  });
  // Der Taktgeber gehört dem Hauptserver. Der Chatbot hat keine Admin-Sitzung und fordert ihn hier an.
  router.post("/internal/simulation-worker",worker,async(req,res)=>res.json({ok:true,...await controlSimulationWorker(req.body?.aktiv===true)}));
  router.get("/internal/fetcher-scope",worker,operationalRead(domain,(_read,state)=>({scope:scopeOf(state),recordedAt:new Date().toISOString()})));
  for(const kind of ["incidents","gps"])router.post("/internal/fetcher-"+kind,worker,async(req,res)=>{
    const scope=expectedScope(req);
    const result=await fetcher[kind]({scope,items:req.body?.items,recordedAt:req.body?.recordedAt});
    if(!result.stale)try{await onFetcherCommitted?.({scope,result,kind,req});}catch(e){console.warn("[core fetcher notification]",e.message);}
    res.json({ok:true,created:result.created,createdIds:result.createdIds,updated:result.updated,skipped:result.skipped,stale:!!result.stale});
  });
  // Board-Reset wie Neuinstallation (Vorgabe 06.12.2026): Einsatzdaten endgültig löschen,
  // Einheiten danach aus den Config-Vorlagen neu anlegen. ETB/Geschäftsbuch bleiben.
  router.post("/reset",permissions.requireAuth,permissions.requireAdmin,operationalWrite(({scope,actor})=>
    domain.atomic({scope,board:true},async tx=>{
      const {counts}=await tx.incidents.purge({actor,etbPolicy:await loadEtbPolicy()});
      await tx.units.registerTemplates({templates:await loadTemplates(),prune:true,actor});
      return {ok:true,count:Number(counts?.incidents??0),deleted:counts};
    }),{onCommitted}));
  router.use(createOperationalBoardRoutes({domain,requireAuth:permissions.requireAuth,
    requireBoardEdit:permissions.requireBoardEdit,requireFreeUnitsEdit:permissions.requireFreeUnitsEdit,requireTileContactEdit:permissions.requireTileContactEdit,onCommitted}));
  router.use("/aufgaben",createOperationalTaskRoutes({domain,requireAuth:permissions.requireAuth,
    targetRoleOrSend:permissions.targetRoleOrSend,requireAufgabenEdit:permissions.requireAufgabenEdit,
    userRoleFromReq:permissions.userRoleFromReq,isPrimaryOnline:permissions.isPrimaryOnline,getDefaultDueMinutes,checklist,onCommitted}));
  router.use(createOperationalLifecycleRoutes({domain,requireAuth:permissions.requireAuth,requireAdmin:permissions.requireAdmin,
    canManageStab:permissions.canManageStab,loadTemplates,loadEtbPolicy,loadDisasterCategories,checklist,defaultStab,onCommitted}));
  router.use("/protocol",createOperationalProtocolRoutes({domain,requireAuth:permissions.requireAuth,
    requireJournalPermission:permissions.requireJournalPermission,canEditProtocol:permissions.canEditProtocol,
    canEditTaskBoard:permissions.canEditTaskBoard,isPrimaryOnline:permissions.isPrimaryOnline,getDefaultDueMinutes,getEditScan,onCommitted}));
  return Object.freeze({domain,router});
}
