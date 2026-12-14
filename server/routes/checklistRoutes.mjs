import express from "express";
import {checklistRepository} from "../services/checklistRepository.mjs";
export function createChecklistRoutes({requireAdmin,service=checklistRepository}){
  const router=express.Router();
  router.use(requireAdmin);
  const respond=work=>async(req,res)=>{
    try{res.json({ok:true,...await work(req)});}
    catch(error){res.status(error.status||503).json({ok:false,error:error.status?error.message:"Checklisten nicht verfügbar"});}
  };
  router.get("/:role",respond(req=>service.get(req.params.role)));
  router.put("/:role",respond(req=>service.update(req.params.role,req.body,req.user?.id)));
  return router;
}
