import express from "express";
import {randomUUID} from "node:crypto";
import {protectAsyncHandlers} from "../utils/asyncRoute.mjs";
import {actorOf,expectedScope,scopeOf,scopeHeader} from "./operationalHttp.mjs";
import {aiGeoKnowledge} from "../services/aiGeoKnowledge.mjs";
import {createAiActionRepository} from "../services/aiActionRepository.mjs";
import {createAiFeedbackRepository} from "../services/aiFeedbackRepository.mjs";
import {createAiMemoryRepository} from "../services/aiMemoryRepository.mjs";
import {coreTransaction} from "../db/runtime.mjs";
import {createAiActionCommands,AI_ACTIONS,validateAiAction} from "../services/aiActionCommands.mjs";
import {createConfigModuleStore} from "../services/configModuleStore.mjs";
import {resolveAiEntities} from "../services/aiEntityResolution.mjs";
import {configCatalogs} from "../services/configCatalogs.mjs";
import {configRoles} from "../services/configRoles.mjs";
import {roleApps} from "../utils/roleApps.mjs";
import {operationalActorId} from "../utils/operationalActorId.mjs";
import {User_isUnlocked,User_list} from "../User_store.mjs";
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const roleKey=r=>String(r?.id??"").trim().toUpperCase();
const plain=v=>v&&typeof v==="object"&&Object.getPrototypeOf(v)===Object.prototype;
// A complete instruction followed by "merke dir das" is an explicit memory
// request, not an operational board mutation. The ordinary confirmation and
// role-specific authorization still apply.
export function explicitMemoryRule(question){
  const match=String(question).trim().match(/^([\s\S]+?)\s*(?:→|->|[.!;])\s*merke\s+dir\s+das[.!]?$/iu);
  if(!match)return null;
  const content=match[1].trim();
  if(!content||content.length>3000||!/(?=.*handlungs(?:vorschl|empfehl))(?=.*(?:darf|soll|muss|müssen|dürfen))/iu.test(content))return null;
  return {action:"memory.store",parameters:{scope:"role",subject:"Vorgabe für Handlungsvorschläge",content}};
}
export function validateAiActionPolicy(value,roles){
  if(!plain(value)||Object.keys(value).length!==2||typeof value.enabled!=="boolean"||!plain(value.roles))
    throw fail("Ungültige KI-Aktionsrichtlinie");
  const valid=new Set(roles.map(roleKey));
  for(const [role,actions] of Object.entries(value.roles)){
    if(!valid.has(role)||!Array.isArray(actions)||actions.some(a=>!AI_ACTIONS.includes(a))||new Set(actions).size!==actions.length)
      throw fail("Ungültige Rollenfreigabe");
  }
  return {enabled:value.enabled,roles:value.roles};
}
async function planWithModel({question,actions,catalog}){
  const token=process.env.EINFO_INTERNAL_SERVICE_TOKEN;
  if(!token)throw fail("KI-Dienst nicht verfügbar",503);
  const base=process.env.CHATBOT_BASE_URL||"http://127.0.0.1:3100";
  const response=await fetch(base+"/api/internal/ai-action-plan",{
    method:"POST",headers:{"Content-Type":"application/json","X-EINFO-Service-Token":token},
    body:JSON.stringify({question,actions,catalog}),signal:AbortSignal.timeout(120000),redirect:"error",
  });
  if(!response.ok)throw fail("KI konnte keinen Änderungsvorschlag erstellen",502);
  return response.json();
}
export function createAiActionRoutes({domain,requireAuth,requireAdmin,onCommitted,getDefaultDueMinutes,checklist,
  store=createConfigModuleStore("aiActions"),loadRoles=configRoles.get,isUnlocked=User_isUnlocked,plan=planWithModel,memory=createAiMemoryRepository({transaction:coreTransaction}),feedback=createAiFeedbackRepository({transaction:coreTransaction}),learningStore=createConfigModuleStore("aiMemoryLearning"),geo=aiGeoKnowledge}){
  const router=protectAsyncHandlers(express.Router());
  const selected=(req,actor)=>{
    const role=String(req.query.role??req.body?.role??"").trim().toUpperCase();
    if(!actor.roles.includes(role))throw fail("Rolle nicht freigegeben",403);
    return role;
  };
  async function allowed(role){
    if(!isUnlocked())return [];
    const [policy,roles]=await Promise.all([store.get(),loadRoles()]);
    const apps=roleApps(roles.find(r=>roleKey(r)===role)||{});
    return policy.enabled===true?AI_ACTIONS.filter(a=>Object.hasOwn(policy.roles??{},role)&&
      Array.isArray(policy.roles[role])&&policy.roles[role].includes(a)&&
      (a.startsWith("board.")?apps.einsatzboard==="edit":(a.startsWith("memory.")||a.startsWith("geo."))?["view","edit"].includes(apps.aufgabenboard):a.startsWith("protocol.")?apps.protokoll==="edit":a.startsWith("etb.")?apps.protokolle==="edit":apps.aufgabenboard==="edit")):[];
  }
  const authorize=async({action,parameters,role})=>{
    if(!isUnlocked())throw fail("MASTER_LOCKED",423);
    if(!(await allowed(role)).includes(action))throw fail("KI-Aktion nicht freigegeben",403);
    if(action==="memory.store"&&parameters.scope==="system"&&role!=="ADMIN")throw fail("Systemwissen ist Administratoren vorbehalten",403);
    if(parameters?.typ&&!(await configCatalogs.incidentTypes()).includes(parameters.typ))throw fail("Einsatztyp nicht in den Stammdaten vorhanden");
  };
  const commands=createAiActionCommands({domain,authorize,getDefaultDueMinutes,checklist,geo});
  router.get("/admin/ai-actions",requireAuth,requireAdmin,async(_req,res)=>{
    const [policy,roles]=await Promise.all([store.get(),loadRoles()]);
    res.json({policy,roles:roles.map(r=>({id:roleKey(r),label:r.label??r.id})),actions:AI_ACTIONS});
  });
  router.get("/admin/ai-actions/history",requireAuth,requireAdmin,async(req,res)=>{
    adminActor(req);
    res.json({entries:await createAiActionRepository({transaction:coreTransaction}).adminList()});
  });
  router.put("/admin/ai-actions",requireAuth,requireAdmin,async(req,res)=>{
    if(!isUnlocked())throw fail("MASTER_LOCKED",423);
    const policy=validateAiActionPolicy(req.body,await loadRoles());
    res.json({policy:await store.update(()=>policy,actorOf(req).id)});
  });
  const adminActor=req=>{
    if(!isUnlocked())throw fail("MASTER_LOCKED",423);
    return actorOf(req);
  };
  router.get("/admin/ai-feedback",requireAuth,requireAdmin,async(req,res)=>{
    adminActor(req);
    const [entries,statistics,policy,roles]=await Promise.all([feedback.adminList({role:String(req.query.role??""),query:String(req.query.q??"")}),feedback.statistics(),learningStore.get(),loadRoles()]);
    res.json({entries,statistics,policy,roles:roles.map(r=>({id:roleKey(r),label:r.label}))});
  });
  router.put("/admin/ai-feedback/settings",requireAuth,requireAdmin,async(req,res)=>{
    const actor=adminActor(req);
    if(!plain(req.body)||Object.keys(req.body).length!==1||typeof req.body.enabled!=="boolean")throw fail("Lernkonfiguration ungültig");
    res.json({policy:await learningStore.update(()=>({enabled:req.body.enabled}),actor.id)});
  });
  router.post("/admin/ai-feedback/remove",requireAuth,requireAdmin,async(req,res)=>{
    const actor=adminActor(req),{scenarioId,suggestionId,actorId}=req.body??{};
    if(!await feedback.remove({scenarioId,suggestionId,actorId,adminId:actor.id}))throw fail("Bewertung nicht gefunden",404);
    res.json({ok:true});
  });
  router.get("/admin/ai-geo",requireAuth,requireAdmin,async(req,res)=>{
    adminActor(req);res.json({entries:await geo.list({query:String(req.query.q??""),limit:100,includeExpired:true})});
  });
  router.get("/admin/ai-geo/:id/history",requireAuth,requireAdmin,async(req,res)=>{
    adminActor(req);validateAiAction({action:"geo.forget",parameters:{id:req.params.id}});
    res.json({history:await geo.history(req.params.id)});
  });
  const geoWrite=async(req,res,action,targetId=null)=>{
    const actor=adminActor(req),role="ADMIN",requestId=randomUUID();
    const {revision,verified,forget,...parameters}=req.body??{};
    if(targetId&&(!Number.isSafeInteger(revision)||revision<0||typeof forget!=="boolean"))throw fail("Geo-Wissensrevision ungültig");
    if(verified!==undefined&&typeof verified!=="boolean")throw fail("Verifizierung ungültig");
    const value=validateAiAction({action,parameters:targetId?{id:targetId,...parameters}:parameters});
    const {id,...payload}=value.parameters;
    if(verified!==undefined&&action!=="geo.forget")payload.verified=verified;
    res.json(await geo.apply({requestId,action,targetId,actor,role,parameters:payload,revision}));
  };
  router.post("/admin/ai-geo",requireAuth,requireAdmin,(req,res)=>geoWrite(req,res,"geo.store"));
  router.put("/admin/ai-geo/:id",requireAuth,requireAdmin,(req,res)=>geoWrite(req,res,req.body?.forget===true?"geo.forget":"geo.correct",req.params.id));
  router.get("/admin/ai-memory",requireAuth,requireAdmin,async(req,res)=>{
    const actor=adminActor(req);
    const [entries,roles,users]=await Promise.all([memory.adminList({actor,kind:req.query.kind||null,query:String(req.query.q??"")}),
      loadRoles(),User_list()]);
    res.json({entries,roles:roles.map(r=>({id:roleKey(r),label:r.label})),users:users.map(u=>({id:operationalActorId(u.id),label:u.displayName||u.username}))});
  });
  router.get("/admin/ai-memory/:id/history",requireAuth,requireAdmin,async(req,res)=>{
    const actor=adminActor(req);
    if(!/^[0-9a-f-]{36}$/i.test(req.params.id))throw fail("Wissens-ID ungültig");
    res.json({history:await memory.history({actor,id:req.params.id})});
  });
  router.post("/admin/ai-memory",requireAuth,requireAdmin,async(req,res)=>{
    const actor=adminActor(req),role="ADMIN";
    const {targetKey,...parameters}=req.body??{};
    const input=validateAiAction({action:"memory.store",parameters}).parameters;
    if(input.scope==="user"&&!(await User_list()).some(u=>operationalActorId(u.id)===targetKey))throw fail("Benutzer ungültig");
    if(input.scope==="role"&&!(await loadRoles()).some(r=>roleKey(r)===targetKey))throw fail("Rolle ungültig");
    const scope=scopeOf(await domain.lifecycle.read());
    const args={scope,actor,role,parameters:input,administrative:true,targetKey};
    const result=input.scope==="incident"?await domain.atomic({scope,board:true},tx=>tx.aiMemory.create(args)):await memory.create(args);
    res.json(result);
  });
  router.put("/admin/ai-memory/:id",requireAuth,requireAdmin,async(req,res)=>{
    const actor=adminActor(req),role="ADMIN",id=req.params.id;
    const {revision,forget,verified,...parameters}=req.body??{};
    if(!Number.isSafeInteger(revision)||revision<0||typeof forget!=="boolean"||(!forget&&typeof verified!=="boolean"))throw fail("Wissensrevision ungültig");
    validateAiAction(forget?{action:"memory.forget",parameters:{id}}:{action:"memory.correct",parameters:{id,...parameters}});
    const scope=scopeOf(await domain.lifecycle.read());
    const args={scope,actor,role,id,expectedRevision:revision,parameters:forget?{}:parameters,administrative:true,forget,verify:verified};
    // Incident updates use the lifecycle lock so the archive can never miss
    // the corresponding immutable audit revision. Permanent entries also work
    // without a prepared operational workspace.
    const entry=await memory.adminGet({actor,id});
    if(!entry)throw fail("Wissen nicht gefunden",404);
    const result=entry.scope_kind==="incident"?await domain.atomic({scope,board:true},tx=>tx.aiMemory.revise(args)):await memory.revise(args);
    res.json(result);
  });
  router.get("/operational/ai-actions",requireAuth,async(req,res)=>{
    const role=selected(req,actorOf(req));
    const actions=await allowed(role),state=await domain.lifecycle.read();
    res.set(scopeHeader,JSON.stringify(scopeOf(state))).set("Cache-Control","private, no-store").json({actions:state.scenario_id===null?[]:actions});
  });
  router.post("/operational/ai-actions/propose",requireAuth,async(req,res)=>{
    const actor=actorOf(req),role=selected(req,actor),scope=expectedScope(req);
    const question=req.body?.question;
    if(typeof question!=="string"||!question.trim()||question.length>3000)throw fail("Änderungsanweisung ungültig");
    const actions=await allowed(role);
    if(!actions.length)throw fail("KI-Aktionen deaktiviert oder nicht freigegeben",403);
    // Snapshot ends before the (potentially slow) model call. No database or
    // operational lock is held during generation; prepare rechecks the scope.
    const catalog=await domain.snapshot(async(state,read)=>{
      if(!read||state.scenario_id!==scope.id||state.generation!==scope.generation)throw fail("Arbeitsbereich gewechselt",409);
      const board=actions.some(a=>a.startsWith("board.")||a.startsWith("task.")||a==="etb.create");
      const task=actions.some(a=>a.startsWith("task."));
      const [cards,units,tasks]=await Promise.all([board?read.incidents.list():[],board?read.units.list():[],task?read.tasks.listByRoles({roleIds:[role]}):[]]);
      return {cards:cards.slice(0,200).map(r=>({id:r.id,title:r.title,humanId:r.human_id,status:r.column_id,kind:r.card_kind})),
        units:units.slice(0,300).map(r=>({id:r.unit_id,label:r.unit_label,brigade:r.organization_label})),
        tasks:tasks.slice(0,200).map(r=>({id:r.id,title:r.title,status:r.status}))};
    },{readOnly:true});
    if(actions.some(a=>a.startsWith("memory.")))catalog.knowledge=(await memory.list({scope,actor,role,query:question,limit:30}))
      .map(({id,scope_kind,subject,content})=>({id,scope:scope_kind,subject,content}));
    if(actions.some(a=>a.startsWith("geo."))){
      const [knowledge,places]=await Promise.all([geo.list({query:question,editableBy:actor.id,role,limit:30}),geo.placeCandidates(question).catch(()=>[])]);
      catalog.geoKnowledge=knowledge.map(({id,subject,content,address,lat,lon})=>({id,subject,content,address,latitude:lat,longitude:lon}));
      catalog.geoPlaces=places.map(({name,address_full,lat,lon})=>({name,address:address_full,latitude:lat,longitude:lon}));
    }
    if(actions.includes("board.create")||actions.includes("board.edit"))catalog.incidentTypes=await configCatalogs.incidentTypes();
    if(actions.includes("protocol.create"))catalog.roles=(await loadRoles()).filter(r=>["EL","LTSTB","LTSTBSTV","S1","S2","S3","S4","S5","S6"].includes(roleKey(r))).map(r=>({id:roleKey(r),label:r.label??r.id}));
    const memoryRule=explicitMemoryRule(question);
    if(memoryRule&&!actions.includes(memoryRule.action))throw fail("Speichern von Rollenwissen nicht freigegeben",403);
    const result=memoryRule??await plan({question:question.trim(),actions,catalog});
    if(result?.action===null&&result.intent==="question")return res.json({proposal:null,intent:"question"});
    if(result?.action===null)return res.json({proposal:null,intent:"clarification",message:"Keine eindeutige oder freigegebene Änderung erkannt. Bitte Anweisung präzisieren."+ (catalog.incidentTypes?.length?" Verfügbare Einsatztypen: "+catalog.incidentTypes.join(", "):"")});
    if(!actions.includes(result?.action))throw fail("KI-Aktion nicht freigegeben",403);
    const resolved=resolveAiEntities(result,catalog);
    if(resolved.clarification)return res.json({proposal:null,message:"Bitte die Zuordnung präzisieren.",clarification:resolved.clarification});
    const input=validateAiAction(resolved.input);
    let message;
    if(["board.create","board.edit"].includes(input.action)&&input.parameters.location&&!Object.hasOwn(input.parameters,"latitude")){
      const matches=await geo.addressCandidates(input.parameters.location).catch(()=>[]);
      if(matches.length>1)return res.json({proposal:null,message:"Adresse nicht eindeutig. Bitte Ort oder Postleitzahl präzisieren."});
      if(matches.length===1){
        const {lat,lon}=matches[0];
        const latitude=Number(lat),longitude=Number(lon);
        if(Number.isFinite(latitude)&&Number.isFinite(longitude)&&Math.abs(latitude)<=90&&Math.abs(longitude)<=180)
          Object.assign(input.parameters,{latitude,longitude});
      }else if(!Object.hasOwn(input.parameters,"latitude")){
        if(input.action==="board.edit")return res.json({proposal:null,message:"Neue Adresse nicht eindeutig geocodierbar. Bitte Adresse präzisieren."});
        message="Adresse konnte nicht eindeutig geocodiert werden. Vorschlag ohne Kartenposition bitte prüfen.";
      }
    }
    const proposal=await commands.prepare({scope,actor,role,input});
    res.json({proposal,...(message?{message}:{})});
  });
  router.post("/operational/ai-actions/:id/resolve",requireAuth,async(req,res)=>{
    const actor=actorOf(req),role=selected(req,actor),scope=expectedScope(req);
    const result=await commands.resolve({scope,actor,role,id:req.params.id,confirm:req.body?.confirm});
    if(result.status==="confirmed"&&!result.replayed)try{
      await onCommitted?.({scope,actor,result:result.result,kind:result.action,req});
    }catch(error){console.warn("[AI action notification]",error.message);}
    res.json(result);
  });
  return router;
}
