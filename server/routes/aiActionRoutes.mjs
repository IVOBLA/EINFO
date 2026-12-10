import express from "express";
import {protectAsyncHandlers} from "../utils/asyncRoute.mjs";
import {actorOf,expectedScope,scopeOf,scopeHeader} from "./operationalHttp.mjs";
import {createAiActionCommands,AI_ACTIONS} from "../services/aiActionCommands.mjs";
import {createConfigModuleStore} from "../services/configModuleStore.mjs";
import {configCatalogs} from "../services/configCatalogs.mjs";
import {configRoles} from "../services/configRoles.mjs";
import {roleApps} from "../utils/roleApps.mjs";
import {User_isUnlocked} from "../User_store.mjs";
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const roleKey=r=>String(r?.id??"").trim().toUpperCase();
const plain=v=>v&&typeof v==="object"&&Object.getPrototypeOf(v)===Object.prototype;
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
export function createAiActionRoutes({domain,requireAuth,requireAdmin,onCommitted,getDefaultDueMinutes,
  store=createConfigModuleStore("aiActions"),loadRoles=configRoles.get,isUnlocked=User_isUnlocked,plan=planWithModel}){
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
      (a.startsWith("board.")?apps.einsatzboard==="edit":apps.aufgabenboard==="edit")):[];
  }
  const authorize=async({action,parameters,role})=>{
    if(!isUnlocked())throw fail("MASTER_LOCKED",423);
    if(!(await allowed(role)).includes(action))throw fail("KI-Aktion nicht freigegeben",403);
    if(parameters?.typ&&!(await configCatalogs.incidentTypes()).includes(parameters.typ))throw fail("Einsatztyp nicht in den Stammdaten vorhanden");
  };
  const commands=createAiActionCommands({domain,authorize,getDefaultDueMinutes});
  router.get("/admin/ai-actions",requireAuth,requireAdmin,async(_req,res)=>{
    const [policy,roles]=await Promise.all([store.get(),loadRoles()]);
    res.json({policy,roles:roles.map(r=>({id:roleKey(r),label:r.label??r.id})),actions:AI_ACTIONS});
  });
  router.put("/admin/ai-actions",requireAuth,requireAdmin,async(req,res)=>{
    if(!isUnlocked())throw fail("MASTER_LOCKED",423);
    const policy=validateAiActionPolicy(req.body,await loadRoles());
    res.json({policy:await store.update(()=>policy,actorOf(req).id)});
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
      const board=actions.some(a=>a.startsWith("board."));
      const task=actions.some(a=>a.startsWith("task."));
      const [cards,units,tasks]=await Promise.all([board?read.incidents.list():[],board?read.units.list():[],task?read.tasks.listByRoles({roleIds:[role]}):[]]);
      return {cards:cards.slice(0,200).map(r=>({id:r.id,title:r.title,humanId:r.human_id,status:r.column_id,kind:r.card_kind})),
        units:units.slice(0,300).map(r=>({id:r.unit_id,label:r.unit_label,brigade:r.organization_label})),
        tasks:tasks.slice(0,200).map(r=>({id:r.id,title:r.title,status:r.status}))};
    },{readOnly:true});
    const result=await plan({question:question.trim(),actions,catalog});
    if(result?.action===null)return res.json({proposal:null,message:"Keine eindeutige oder freigegebene Änderung erkannt. Bitte Anweisung präzisieren."});
    if(!actions.includes(result?.action))throw fail("KI-Aktion nicht freigegeben",403);
    const proposal=await commands.prepare({scope,actor,role,input:result});
    res.json({proposal});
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
