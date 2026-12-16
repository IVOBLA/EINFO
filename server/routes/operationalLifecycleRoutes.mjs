import express from "express";
import {protectAsyncHandlers} from "../utils/asyncRoute.mjs";
import {createOperationalLifecycleCommands} from "../services/operationalLifecycleCommands.mjs";
import {projectScenarioSettings,projectStabStatus} from "../services/operationalScenarioProjection.mjs";
import {operationalRead,operationalWrite} from "./operationalHttp.mjs";

export const lifecycleRequestHeader="X-EINFO-Lifecycle-Request";
const fail=(message,status=400)=>Object.assign(Error(message),{status});
export function createOperationalLifecycleRoutes({domain,requireAuth,requireAdmin,canManageStab,loadTemplates,loadEtbPolicy,loadDisasterCategories,checklist,defaultStab,onCommitted}){
  const router=protectAsyncHandlers(express.Router());
  const lifecycle=createOperationalLifecycleCommands({domain,loadTemplates,loadEtbPolicy,loadDisasterCategories,checklist,defaultStab});
  const manage=async(req,res,next)=>{
    if(!await canManageStab({user:req.user}))throw fail("Nur LtStB/LtStbStv oder S3 (wenn LtStB nicht online) erlaubt.",403);
    next();
  };
  const requestKey=req=>req.get(lifecycleRequestHeader);
  router.get("/operational/status",requireAuth,operationalRead(domain,(_r,s)=>projectStabStatus(s),{allowEmpty:true}));
  router.put("/admin/demo-mode",requireAuth,requireAdmin,operationalWrite(async({scope,actor,payload})=>{
    const state=await domain.lifecycle.setDemoMode({scope,actor,enabled:payload.enabled,etbPolicy:await loadEtbPolicy()});
    return {...projectStabStatus(state),changed:state.demoChanged};
  },{allowEmpty:true,onCommitted}));
  router.get("/admin/filtering-rules/scenario",requireAuth,operationalRead(domain,(_r,s)=>projectScenarioSettings(s),{allowEmpty:true}));
  // Editing scenario metadata requires the same Stabsleitung authorization
  // as starting/ending; an administrator may also manage the settings.
  router.put("/admin/filtering-rules/scenario",requireAuth,async(req,res,next)=>{
    if(await canManageStab({user:req.user}))return next();
    requireAdmin(req,res,next);
  },operationalWrite(c=>lifecycle.updateSettings({...c,patch:c.payload}),{onCommitted}));
  router.post("/protocol/stab/hochfahren",requireAuth,manage,operationalWrite((c,req)=>lifecycle.start({...c,requestKey:requestKey(req)}),{allowEmpty:true,onCommitted}));
  router.post("/protocol/stab/checkliste",requireAuth,operationalWrite(c=>{
    if(!c.actor.roles.some(role=>["LTSTB","ADMIN"].includes(role)))throw fail("Keine Berechtigung zur Checklistenausgabe",403);
    return lifecycle.reissue(c);
  },{onCommitted}));
  router.post("/protocol/einsatz/beenden",requireAuth,manage,operationalWrite(c=>lifecycle.end(c),{onCommitted}));
  router.post("/user/admin/initialsetup",requireAuth,requireAdmin,operationalWrite((c,req)=>lifecycle.reset({...c,requestKey:requestKey(req)}),{allowEmpty:true,onCommitted}));
  return router;
}
