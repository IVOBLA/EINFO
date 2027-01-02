import express from "express";
import {loginStats} from "../utils/loginStats.mjs";

// Anmeldungen je Stabsstelle/Benutzer: Diagramm am Anmeldeschirm (nur im Demomodus) und Rücksetzen im Adminpanel.
export function createLoginStatsRoutes({identity,readDemoMode,requireAdmin}){
  const router=express.Router();
  const handle=work=>async(req,res)=>{
    res.set("Cache-Control","no-store");
    try{res.json(await work(req));}
    catch(error){
      console.error("[login-stats]",error.code||error.name);
      res.status(503).json({error:"Anmeldezahlen nicht verfügbar"});
    }
  };
  // Bewusst ohne Anmeldung. Außerhalb des Demomodus gibt die Route keine Zahlen und Namen aus.
  router.get("/demo/logins",handle(async()=>{
    const demoMode=await readDemoMode();
    return {demoMode,logins:demoMode?loginStats(await identity.loginCounts()):[]};
  }));
  router.get("/admin/login-stats",requireAdmin,handle(async()=>({logins:loginStats(await identity.loginCounts())})));
  router.delete("/admin/login-stats",requireAdmin,handle(async req=>{
    await identity.resetLoginCounts(req.user.id);
    return {logins:[]};
  }));
  return router;
}
