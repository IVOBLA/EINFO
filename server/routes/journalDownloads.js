import { Router } from "express";
import { journalXlsx } from "../utils/journalXlsx.mjs";
import { createEtbService } from "../utils/einsatztagebuch.mjs";
import { withEinfoDbClient } from "../services/contactsDb.js";
import { User_requireAuth } from "../User_auth.mjs";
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

export default function journalDownloadsRouter({ dataDir, withBoardLock }) {
  const router = Router();
  const etb = createEtbService({dataDir,withClient:withEinfoDbClient,withBoardLock});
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
  router.get("/etb/entries", async (req,res) => {
    try { res.json({ ...(await etb.list()), canEdit: await hasJournalEditPermission(req.user,dataDir) }); }
    catch (error) { console.error("[etb]", error); res.status(503).json({error:"Einsatztagebuch-Datenbank nicht verfügbar"}); }
  });
  router.post("/etb/entries", async (req,res) => {
    try {
      if (!(await hasJournalEditPermission(req.user,dataDir))) return res.status(403).json({error:"Keine Schreibberechtigung für Einsatztagebuch"});
      const result = await etb.add(req.body,req.user);
      res.status(result.replay?200:201).json(result);
    } catch(error) { if(!error.status)console.error("[etb]",error); res.status(error.status||503).json({error:error.status?error.message:"Einsatztagebuch konnte nicht gespeichert werden"}); }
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
