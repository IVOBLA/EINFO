import {Router} from "express";
import {User_requireAuth,User_requireAdmin} from "../User_auth.mjs";
import {configRoles} from "../services/configRoles.mjs";

export default function userRolesRouter({onChanged=()=>{}}={}){
  const router=Router();
  router.get("/roles",User_requireAuth,async (_req,res)=>{
    try{
      res.set("Cache-Control","no-store");
      res.json({roles:await configRoles.get()});
    }catch(e){res.status(e.status||503).json({error:"roles_not_available"});}
  });
  router.put("/roles",User_requireAdmin,async(req,res)=>{
    try{res.json({v:2,roles:await configRoles.save(req.body?.roles,req.user?.id)});onChanged();}
    catch(e){
      // Validation messages (4xx) are meant for the admin; internal errors are logged, not returned.
      const status=Number.isInteger(e?.status)&&e.status>=400&&e.status<600?e.status:500;
      if(status>=500)console.error("[roles] write failed:",e?.code||e?.name||"Error");
      res.status(status).json({error:"roles_write_failed",...(status<500&&e?.message?{detail:e.message}:{})});
    }
  });
  return router;
}
