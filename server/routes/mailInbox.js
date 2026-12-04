import {Router} from "express";
import {getMailInboxConfig,evaluateConfiguredInbox} from "../utils/mailEvaluator.mjs";
export default function createMailInboxRouter({dataDir,captureScope,consume}={}){
  const router=Router();
  router.get("/status",async(_req,res)=>{
    try{const cfg=await getMailInboxConfig();res.json({ok:true,configured:true,polling:cfg.enabled,mode:cfg.mode,pollSeconds:cfg.pollSeconds});}
    catch(err){res.status(err.status||503).json({ok:false,configured:false,error:err.message});}
  });
  router.get("/",async(req,res)=>{
    const raw=Number(req.query.limit),limit=Number.isFinite(raw)?Math.max(1,Math.min(500,Math.floor(raw))):undefined;
    try{const cfg=await getMailInboxConfig();const effective=limit??cfg.limit;res.json({ok:true,limit:effective,...await evaluateConfiguredInbox(cfg,{limit:effective,dataDir,...(captureScope?{scope:await captureScope(),consume,allowDisabled:true}:{})})});}
    catch(err){res.status(err.status||503).json({ok:false,error:"Mailabruf fehlgeschlagen"});}
  });
  return router;
}
