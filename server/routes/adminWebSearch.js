import {Router} from "express";
import {User_requireAdmin} from "../User_auth.mjs";
import {createConfigModuleStore} from "../services/configModuleStore.mjs";
import {cleanWebSearchConfig} from "../utils/webSearchConfig.mjs";

export function createAdminWebSearchRoutes({store=createConfigModuleStore("webSearch")}={}){
  const router=Router();
  router.use(User_requireAdmin);
  router.get("/config",async(_req,res)=>{
    try{res.json({ok:true,config:cleanWebSearchConfig(await store.get())});}
    catch(err){res.status(503).json({ok:false,error:"Websuch-Konfiguration nicht verfügbar"});}
  });
  router.put("/config",async(req,res)=>{
    try{
      const config=cleanWebSearchConfig(req.body?.config);
      res.json({ok:true,config:await store.update(()=>config,req.user?.id)});
    }catch(err){res.status(err.status===400||err.status===401?err.status:503).json({ok:false,error:err.message});}
  });
  return router;
}
