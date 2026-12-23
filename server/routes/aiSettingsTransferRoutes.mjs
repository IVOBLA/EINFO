import express from "express";
import {createAiSettingsTransfer} from "../services/aiSettingsTransfer.mjs";
// Adminpanel → KI & Chatbot → Einstellungen exportieren/importieren.
export function createAiSettingsTransferRoutes({requireAdmin,isUnlocked,onImported=async()=>{},service=createAiSettingsTransfer()}){
  const router=express.Router();
  router.use(requireAdmin);
  const route=fn=>async(req,res)=>{
    res.set("Cache-Control","no-store");
    try{res.json({ok:true,...await fn(req)});}
    catch(err){
      const known=[400,401,409,423].includes(err?.status);
      if(!known)console.error("[ai-settings]",err);
      res.status(known?err.status:503).json({ok:false,error:known?err.message:"KI-Einstellungen nicht verfügbar"});
    }
  };
  router.get("/export",route(async req=>({file:await service.exportSettings({source:req.hostname||null})})));
  router.post("/preview",route(req=>service.preview(req.body?.file)));
  router.post("/import",route(async req=>{
    if(!isUnlocked())throw Object.assign(Error("MASTER_LOCKED"),{status:423});
    const result=await service.importSettings(req.body??{},req.user?.id);
    await onImported(result);
    return result;
  }));
  return router;
}
