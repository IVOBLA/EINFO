import { Router } from "express";
import { journalXlsx } from "../utils/journalXlsx.mjs";
import { createEtbService, etbActorSender } from "../utils/einsatztagebuch.mjs";
import { withEinfoDbClient } from "../services/contactsDb.js";
import { User_requireAuth, User_requireAdmin } from "../User_auth.mjs";
import { hasJournalPermission, hasJournalEditPermission, listJournalsWithPeriod, downloadJournal } from "../utils/journalDownloads.mjs";

export function requireJournalPermission(dataDir) {
  return async (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    try {
      if (!(await hasJournalPermission(req.user, dataDir))) return res.status(403).json({ error: "Kein Zugriff auf Protokolle" });
      next();
    } catch (error) {
      console.error("[protokolle] Rollenprüfung fehlgeschlagen", error);
      res.status(503).json({ error: "Rollenrichtlinie nicht verfügbar" });
    }
  };
}

export default function journalDownloadsRouter({ dataDir, withBoardLock, etb = createEtbService({dataDir,withClient:withEinfoDbClient,withBoardLock}) }) {
  const router = Router();
  router.use(User_requireAuth);
  router.use(requireJournalPermission(dataDir));
  router.get("/access", (_req, res) => res.sendStatus(204));
  router.get("/", async (_req, res) => {
    try {
      const journals = (await listJournalsWithPeriod(dataDir, withBoardLock, etb)).map(({ source, ...j }) => j);
      res.json({ journals });
    } catch (error) {
      console.error("[protokolle] Liste fehlgeschlagen", error);
      res.status(500).json({ error: "Protokolle konnten nicht geladen werden" });
    }
  });
  router.get("/etb/access", async (req,res) => {
    try { res.json({canEdit:await hasJournalEditPermission(req.user,dataDir)}); }
    catch { res.status(503).json({error:"Berechtigung nicht verfügbar"}); }
  });
  router.get("/etb/proposals", async (_req,res)=>{
    try {
      const sync=await etb.sync();
      const inbox=await etb.proposals();
      res.json({...inbox,automationStatus:sync.scenarioId===inbox.scenarioId?sync.status:null});
    }
    catch(error){console.error("[etb proposals]",error);res.status(503).json({error:"ETB-Vorschläge nicht verfügbar"});}
  });
  router.post("/etb/proposals/decision", async (req,res)=>{
    try{
      if(!(await hasJournalEditPermission(req.user,dataDir)))return res.status(403).json({error:"Keine ETB-Schreibberechtigung"});
      res.json(await etb.decide(req.body,req.user));
    }catch(error){if(!error.status)console.error("[etb decision]",error);res.status(error.status||503).json({error:error.status?error.message:"ETB-Entscheidung konnte nicht gespeichert werden"});}
  });
  router.get("/etb/entries", async (req,res) => {
    try { res.json({ ...(await etb.list()), defaultSender:etbActorSender(req.user), canEdit: await hasJournalEditPermission(req.user,dataDir) }); }
    catch (error) { console.error("[etb]", error); res.status(503).json({error:"Einsatztagebuch-Datenbank nicht verfügbar"}); }
  });
  router.post("/etb/entries", async (req,res) => {
    try {
      if (!(await hasJournalEditPermission(req.user,dataDir))) return res.status(403).json({error:"Keine Schreibberechtigung für Einsatztagebuch"});
      const result = await etb.add(req.body,req.user);
      res.status(result.replay?200:201).json(result);
    } catch(error) { if(!error.status)console.error("[etb]",error); res.status(error.status||503).json({error:error.status?error.message:"Einsatztagebuch konnte nicht gespeichert werden"}); }
  });
  router.put("/etb/entries/:id", async (req,res) => {
    try {
      if (!(await hasJournalEditPermission(req.user,dataDir))) return res.status(403).json({error:"Keine Schreibberechtigung für Einsatztagebuch"});
      res.json(await etb.edit(req.params.id,req.body,req.user));
    } catch(error) { if(!error.status)console.error("[etb edit]",error); res.status(error.status||503).json({error:error.status?error.message:"ETB-Eintrag konnte nicht bearbeitet werden"}); }
  });
  router.get("/:id/download", async (req, res) => {
    try {
      const result = await downloadJournal(dataDir, req.params.id, withBoardLock, etb);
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
export function etbRulesRouter(etb) {
  const router=Router();
  router.use(User_requireAuth,User_requireAdmin);
  router.use((_req,res,next)=>{res.set("Cache-Control","private, no-store");next();});
  router.get("/",async (_req,res)=>{
    try{res.json(await etb.rules());}catch(error){console.error("[etb rules]",error);res.status(503).json({error:"ETB-Regeln nicht verfügbar"});}
  });
  router.put("/",async (req,res)=>{
    try{res.json(await etb.saveRules(req.body?.rules,req.user));}catch(error){if(!error.status)console.error("[etb rules]",error);res.status(error.status||503).json({error:error.status?error.message:"ETB-Regeln konnten nicht gespeichert werden"});}
  });
  return router;
}
