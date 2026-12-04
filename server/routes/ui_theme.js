// API contract unchanged; all persistence is in the Config database.
import express from "express";
import { User_requireAdmin } from "../User_auth.mjs";
import {createUiThemeStore} from "../services/uiThemeDb.mjs";

export function createUiThemeRouter({store=createUiThemeStore(),requireAdmin=User_requireAdmin}={}){
  const router=express.Router();
  function report(res,error){
    if(error?.code==="EINFO_DATABASE_UNAVAILABLE"||error?.status===503)return res.status(503).json({error:"UI-Themedatenbank nicht verfügbar"});
    if(error?.status===400||error?.status===401)return res.status(error.status).json({error:error.message});
    console.error("UI-Theme-Datenbank:",error?.code||error?.message);
    return res.status(500).json({error:"Interner Fehler"});
  }
  router.get("/",async(_req,res)=>{
    try{return res.json(await store.get());}catch(error){return report(res,error);}
  });
  router.put("/",requireAdmin,async(req,res)=>{
    try{return res.json(await store.save(req.body,String(req.user?.id??"")));}catch(error){return report(res,error);}
  });
  return router;
}
export default createUiThemeRouter();
