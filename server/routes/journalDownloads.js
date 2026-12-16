import { Router } from "express";
import {expectedScope,scopeHeader} from "./operationalHttp.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import multer from "multer";
import { journalXlsx } from "../utils/journalXlsx.mjs";
import { etbActorSender } from "../utils/einsatztagebuch.mjs";
import { User_requireAuth, User_requireAdmin } from "../User_auth.mjs";
import { hasJournalPermission, hasJournalEditPermission, listJournalsWithPeriod, downloadJournal } from "../utils/journalDownloads.mjs";

export function requireJournalPermission(dataDir) {
  return async (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    try {
      if (!(await hasJournalPermission(req.user))) return res.status(403).json({ error: "Kein Zugriff auf Protokolle" });
      next();
    } catch (error) {
      console.error("[protokolle] Rollenprüfung fehlgeschlagen", error);
      res.status(503).json({ error: "Rollenrichtlinie nicht verfügbar" });
    }
  };
}

export default function journalDownloadsRouter({ dataDir, getFiles, domain, etb, regionalEtb }) {
  if(!domain||!etb)throw TypeError("SQL journal domain and ETB required");
  const router = Router();
  const writeScope=expectedScope;
  router.use(User_requireAuth);
  router.use(requireJournalPermission(dataDir));
  router.get("/access", (_req, res) => res.sendStatus(204));
  router.get("/", async (_req, res) => {
    try {
      const journals = (await listJournalsWithPeriod(dataDir,null,etb,domain)).map(({ source, ...j }) => j);
      res.json({ journals });
    } catch (error) {
      console.error("[protokolle] Liste fehlgeschlagen", error);
      res.status(500).json({ error: "Protokolle konnten nicht geladen werden" });
    }
  });
  router.get("/etb/access", async (req,res) => {
    try { res.json({canEdit:(await hasJournalEditPermission(req.user))&&await etb.writable()}); }
    catch { res.status(503).json({error:"Berechtigung nicht verfügbar"}); }
  });
  router.get("/etb/proposals", async (_req,res)=>{
    try {
      const sync=await etb.sync();
      const inbox=await etb.proposals();
      if(inbox.scope)res.set(scopeHeader,JSON.stringify(inbox.scope));
      res.json({...inbox,automationStatus:sync.scenarioId===inbox.scenarioId?sync.status:null});
    }
    catch(error){console.error("[etb proposals]",error);res.status(503).json({error:"ETB-Vorschläge nicht verfügbar"});}
  });
  router.post("/etb/proposals/decision", async (req,res)=>{
    try{
      if(!(await hasJournalEditPermission(req.user)))return res.status(403).json({error:"Keine ETB-Schreibberechtigung"});
      res.json(await etb.decide(req.body,req.user,writeScope(req)));
    }catch(error){if(!error.status)console.error("[etb decision]",error);res.status(error.status||503).json({error:error.status?error.message:"ETB-Entscheidung konnte nicht gespeichert werden"});}
  });
  router.post("/etb/proposals/batch-decision", async (req,res)=>{
    try{
      if(!(await hasJournalEditPermission(req.user)))return res.status(403).json({error:"Keine ETB-Schreibberechtigung"});
      res.json(await etb.decideBatch(req.body,req.user,writeScope(req)));
    }catch(error){if(!error.status)console.error("[etb batch decision]",error);res.status(error.status||503).json({error:error.status?error.message:"ETB-Sammelentscheidung konnte nicht gespeichert werden"});}
  });
  if(regionalEtb) {
    router.get("/etb/regional",async(req,res)=>{
      try{
        if(!(await hasJournalEditPermission(req.user)))return res.status(403).json({error:"Keine ETB-Schreibberechtigung"});
        res.json({items:await regionalEtb.list(writeScope(req))});
      }catch(error){res.status(error.status||503).json({error:error.status?error.message:"Wetter- und Pegeldaten nicht verfügbar"});}
    });
    router.post("/etb/regional",async(req,res)=>{
      try{
        if(!(await hasJournalEditPermission(req.user)))return res.status(403).json({error:"Keine ETB-Schreibberechtigung"});
        const result=await etb.addRegional(req.body,req.user,writeScope(req),regionalEtb.selection);
        res.status(result.replay?200:201).json(result);
      }catch(error){res.status(error.status||503).json({error:error.status?error.message:"Übernahme konnte nicht gespeichert werden"});}
    });
  }
  router.get("/etb/entries", async (req,res) => {
    try { const result=await etb.list(); if(result.scope)res.set(scopeHeader,JSON.stringify(result.scope)); res.json({ ...result, defaultSender:etbActorSender(req.user), canEdit: result.writable&&await hasJournalEditPermission(req.user) }); }
    catch (error) { console.error("[etb]", error); res.status(503).json({error:"Einsatztagebuch-Datenbank nicht verfügbar"}); }
  });
  router.post("/etb/entries", async (req,res) => {
    try {
      if (!(await hasJournalEditPermission(req.user))) return res.status(403).json({error:"Keine Schreibberechtigung für Einsatztagebuch"});
      const result = await etb.add(req.body,req.user,writeScope(req));
      res.status(result.replay?200:201).json(result);
    } catch(error) { if(!error.status)console.error("[etb]",error); res.status(error.status||503).json({error:error.status?error.message:"Einsatztagebuch konnte nicht gespeichert werden"}); }
  });
  router.put("/etb/entries/:id", async (req,res) => {
    try {
      if (!(await hasJournalEditPermission(req.user))) return res.status(403).json({error:"Keine Schreibberechtigung für Einsatztagebuch"});
      res.json(await etb.edit(req.params.id,req.body,req.user,writeScope(req)));
    } catch(error) { if(!error.status)console.error("[etb edit]",error); res.status(error.status||503).json({error:error.status?error.message:"ETB-Eintrag konnte nicht bearbeitet werden"}); }
  });
  // All attachment routes use the journal permission gate and a server-verified
  // entry/scenario pair; callers cannot choose arbitrary storage paths.
  const attachmentError=(res,error)=>{
    if(!error.status)console.error("[etb attachments]",error);
    res.status(error.status||503).json({error:error.status?error.message:"ETB-Anhänge konnten nicht verarbeitet werden"});
  };
  const fileService=()=>{
    const service=getFiles?.();
    if(!service)throw Object.assign(new Error("Dateiablage nicht verfügbar"),{status:503});
    return service;
  };
  router.get("/etb/entries/:id/attachments",async(req,res)=>{
    try{
      const files=await etb.withAttachmentEntry(req.params.id,req.query.scenarioId,entry=>fileService().listEtbAttachments(entry));
      res.json({files});
    }catch(error){attachmentError(res,error);}
  });
  router.get("/etb/entries/:id/attachments/:attachmentId",async(req,res)=>{
    try{
      const file=await etb.withAttachmentEntry(req.params.id,req.query.scenarioId,entry=>fileService().etbAttachmentFor(entry,req.params.attachmentId));
      res.set("X-Content-Type-Options","nosniff");
      res.attachment(file.name).type("application/octet-stream").sendFile(file.abs);
    }catch(error){attachmentError(res,error);}
  });
  router.post("/etb/entries/:id/attachments",async(req,res)=>{
    let temp;
    try{
      if(!(await hasJournalEditPermission(req.user)))return res.status(403).json({error:"Keine ETB-Schreibberechtigung"});
      const uploadId=req.query.uploadId;
      if(typeof uploadId!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uploadId))return res.status(400).json({error:"Ungültige Upload-ID"});
      // Disk-backed staging, not the server's RAM-backed /tmp.
      const root=path.join(dataDir,".etb-upload");
      await fs.mkdir(root,{recursive:true,mode:0o700});
      temp=await fs.mkdtemp(path.join(root,"upload-"));
      const maxBytes=200*1024*1024;
      const upload=multer({dest:temp,limits:{fileSize:maxBytes,files:20,fields:0}}).array("files",20);
      await new Promise((resolve,reject)=>upload(req,res,error=>error?reject(Object.assign(error,{status:error.code==="LIMIT_FILE_SIZE"?413:400})):resolve()));
      const uploads=(req.files||[]).map(f=>({name:Buffer.from(f.originalname,"latin1").toString("utf8"),path:f.path,size:f.size}));
      if(!uploads.length)return res.status(400).json({error:"Keine Datei ausgewählt"});
      if(uploads.reduce((total,f)=>total+f.size,0)>maxBytes)return res.status(413).json({error:"Anhänge insgesamt zu groß (max. 200 MB)"});
      const files=await etb.withAttachmentEntry(req.params.id,req.query.scenarioId,entry=>fileService().addEtbAttachments(entry,uploads,req.user,uploadId),{write:true,scope:writeScope(req)});
      res.status(201).json({files});
    }catch(error){attachmentError(res,error);}
    finally{if(temp)await fs.rm(temp,{recursive:true,force:true}).catch(()=>{});}
  });
  router.get("/:id/download", async (req, res) => {
    try {
      const result = await downloadJournal(dataDir,req.params.id,null,etb,domain);
      if (!result) return res.status(404).json({ error: "Protokoll nicht verfügbar" });
      if(req.query.format==="xlsx"){
        const workbook=await journalXlsx(result.body,{etb:req.params.id==="etb",context:result.context});
        res.set("X-Content-Type-Options","nosniff");
        return res.attachment(result.filename.replace(/\.csv$/i,".xlsx")).type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").send(workbook);
      }
      res.set("Content-Type", "text/csv; charset=utf-8");
      res.set("X-Content-Type-Options", "nosniff");
      res.attachment(result.filename).type("text/csv; charset=utf-8").send(result.body);
    } catch (error) {
      console.error("[protokolle] Download fehlgeschlagen", error);
      res.status(error.status || 500).json({ error: error.status ? error.message : "Protokoll konnte nicht vollständig gelesen werden" });
    }
  });
  return router;
}

// Separate admin endpoint: configuration rights do not imply ETB entry rights.
export function etbRulesRouter(etb,regionalRules,regionalOptions) {
  const router=Router();
  router.use(User_requireAuth,User_requireAdmin);
  router.use((_req,res,next)=>{res.set("Cache-Control","private, no-store");next();});
  if(regionalRules){
    if(regionalOptions)router.get("/regional/options",async(_req,res)=>{
      try{res.json(await regionalOptions());}
      catch{res.status(503).json({error:"Regeloptionen nicht verfügbar"});}
    });
    router.get("/regional",async(_req,res)=>{
      try{res.json(await regionalRules.get());}
      catch{res.status(503).json({error:"Wetter- und Pegelregeln nicht verfügbar"});}
    });
    router.put("/regional",async(req,res)=>{
      try{res.json(await regionalRules.save(req.body,req.user.id));}
      catch(error){res.status(error.status||503).json({error:error.status?error.message:"Regeln konnten nicht gespeichert werden"});}
    });
  }
  router.get("/",async (_req,res)=>{
    try{res.json(await etb.rules());}catch(error){console.error("[etb rules]",error);res.status(503).json({error:"ETB-Regeln nicht verfügbar"});}
  });
  router.put("/",async (req,res)=>{
    try{res.json(await etb.saveRules(req.body?.rules,req.user));}catch(error){if(!error.status)console.error("[etb rules]",error);res.status(error.status||503).json({error:error.status?error.message:"ETB-Regeln konnten nicht gespeichert werden"});}
  });
  return router;
}
