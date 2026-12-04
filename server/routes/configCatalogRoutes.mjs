import express from "express";
import {configCatalogAdmin} from "../services/configCatalogAdmin.mjs";
export function createConfigCatalogRoutes({requireAdmin,service=configCatalogAdmin}){
  const router=express.Router();
  router.use(requireAdmin);
  const respond=work=>async(req,res)=>{
    try{res.json({ok:true,...await work(req)});}
    catch(error){res.status(error.status||503).json({ok:false,error:error.status?error.message:"Stammdaten nicht verfügbar"});}
  };
  router.get("/:key",respond(req=>service.get(req.params.key,req)));
  router.put("/:key",respond(req=>service.update(req.params.key,req.body,req.user?.id,req)));
  return router;
}
