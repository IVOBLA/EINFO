import express from "express";
import {createScenarioTemplateStore} from "../services/scenarioTemplateStore.mjs";
export function createScenarioTemplateRoutes({requireAdmin,store=createScenarioTemplateStore()}){
  const router=express.Router();
  router.use(requireAdmin);
  const route=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);
  router.get("/",route(async(_req,res)=>res.json({ok:true,templates:await store.list()})));
  router.get("/:id",route(async(req,res)=>{
    const found=await store.get(req.params.id);
    if(!found)return res.status(404).json({ok:false,error:"Vorlage nicht gefunden"});
    res.json({ok:true,...found});
  }));
  router.put("/:id",route(async(req,res)=>{
    if(req.params.id!==req.body?.template?.id)return res.status(400).json({ok:false,error:"Vorlagen-ID stimmt nicht überein"});
    res.json({ok:true,...await store.save(req.body.template,req.body.revision,req.user?.id)});
  }));
  router.delete("/:id",route(async(req,res)=>{
    await store.remove(req.params.id,req.body?.revision,req.user?.id);
    res.json({ok:true});
  }));
  return router;
}
