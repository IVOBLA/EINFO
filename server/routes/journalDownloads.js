import { Router } from "express";
import { User_requireAuth } from "../User_auth.mjs";
import { hasJournalPermission, listJournals, downloadJournal } from "../utils/journalDownloads.mjs";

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
  router.use(User_requireAuth);
  router.use(requireJournalPermission(dataDir));
  router.get("/access", (_req, res) => res.sendStatus(204));
  router.get("/", async (_req, res) => {
    try {
      const journals = (await listJournals(dataDir)).map(({ source, ...j }) => j);
      res.json({ journals });
    } catch (error) {
      console.error("[protokolle] Liste fehlgeschlagen", error);
      res.status(500).json({ error: "Protokolle konnten nicht geladen werden" });
    }
  });
  router.get("/:id/download", async (req, res) => {
    try {
      const result = await downloadJournal(dataDir, req.params.id, withBoardLock);
      if (!result) return res.status(404).json({ error: "Protokoll nicht verfügbar" });
      res.set("Content-Type", "text/csv; charset=utf-8");
      res.set("X-Content-Type-Options", "nosniff");
      res.attachment(result.filename).type("text/csv; charset=utf-8").send(result.body);
    } catch (error) {
      console.error("[protokolle] Download fehlgeschlagen", error);
      res.status(500).json({ error: "Protokoll konnte nicht vollständig gelesen werden" });
    }
  });
  return router;
}
