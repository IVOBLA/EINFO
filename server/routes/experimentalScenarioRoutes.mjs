import express from "express";
import {createConfigModuleStore} from "../services/configModuleStore.mjs";
import {validateExperimentalConfig,validateScenarioPacks} from "../services/experimentalScenarioConfig.mjs";
export function createExperimentalScenarioRoutes({requireAdmin}){
  const router=express.Router(),modules={
    settings:{store:createConfigModuleStore("experimentalScenarioConfig"),validate:validateExperimentalConfig},
    packs:{store:createConfigModuleStore("scenarioPacks"),validate:validateScenarioPacks}
  };
  router.use(requireAdmin);
  const fail=(res,e)=>res.status(e.status||503).json({ok:false,error:e.message});
  router.get("/:module",async(req,res)=>{
    if(!Object.hasOwn(modules,req.params.module))return res.status(404).json({ok:false,error:"Unbekannter Bereich"});
    try{res.json({ok:true,settings:await modules[req.params.module].store.get()});}catch(e){fail(res,e);}
  });
  router.put("/:module",async(req,res)=>{
    if(!Object.hasOwn(modules,req.params.module))return res.status(404).json({ok:false,error:"Unbekannter Bereich"});
    const {store,validate}=modules[req.params.module];
    try{res.json({ok:true,settings:await store.update(current=>validate(req.body?.settings,current),req.user?.id)});}catch(e){fail(res,e);}
  });
  return router;
}
