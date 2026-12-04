import {Router} from "express";
import {User_requireAuth,User_requireAdmin} from "../User_auth.mjs";
import {configRoles} from "../services/configRoles.mjs";

export default function userRolesRouter(){
  const router=Router();
  router.get("/roles",User_requireAuth,async (_req,res)=>{
    try{
      res.set("Cache-Control","no-store");
      res.json({roles:await configRoles.get()});
    }catch(e){res.status(e.status||503).json({error:"roles_not_available"});}
  });
  router.put("/roles",User_requireAdmin,async(req,res)=>{
    try{res.json({v:2,roles:await configRoles.save(req.body?.roles,req.user?.id)});}
    catch(e){res.status(e.status||500).json({error:"roles_write_failed",detail:e.message});}
  });
  return router;
}
