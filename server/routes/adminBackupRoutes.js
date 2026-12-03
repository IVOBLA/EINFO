import { technicalLog, technicalErrorFields } from "../utils/technicalLogger.mjs";
// server/routes/adminBackupRoutes.js
// Admin-API für Sicherung/Rücksicherung. Alle Routen nur für Rolle "Admin".
import express from "express";
import { User_requireAdmin } from "../User_auth.mjs";
import { createDatabaseDump, databaseRestoreTarget, restoreDatabaseUpload } from "../services/manualDatabaseBackup.js";

export default function createAdminBackupRoutes({ service, databaseQuiesce, databaseJournal }) {
  const router = express.Router();
  router.use(User_requireAdmin);

  const fail = (res, e) => {
    const status = e?.status && Number.isInteger(e.status) ? e.status : (e?.code === "ENOENT" ? 404 : 500);
    res.status(status).json({ ok: false, error: e?.message || "Fehler" });
  };

  // Absichtlich keine Scheduler-/SFTP-Verknüpfung: nur manuelle Admin-Aktion.
  router.get("/database/download", async (_req, res) => {
    let dump, release;
    technicalLog("backup","start",{phase:"database-download"});
    try {
      release = service.reserveDatabaseOperation();
      dump = await createDatabaseDump();
      res.set("Cache-Control", "no-store");
      res.download(dump.file, dump.name, (err) => {
        technicalLog("backup",err?"failed":"completed",{phase:"database-download",...technicalErrorFields(err)});
        void dump.cleanup().catch(()=>{}).finally(release);
        if (err && !res.headersSent && !res.destroyed) fail(res, err);
      });
    } catch (e) { technicalLog("backup","failed",{phase:"database-download",...technicalErrorFields(e)}); try { if (dump) await dump.cleanup(); } finally { release?.(); } if (!res.destroyed) res.status(e.status || 500).json({ok:false,error:"Datenbank-Download fehlgeschlagen; Verbindung, Rechte und Werkzeuge prüfen."}); }
  });

  router.get("/database/restore-target", async (_req,res) => {
    try { res.json({...await databaseRestoreTarget(), maintenance:!!databaseQuiesce?.active}); } catch(e) { fail(res,e); }
  });
  router.post("/database/restore", async (req,res) => {
    let release;
    try {
      if (req.query.confirm !== "true" || req.query.trusted !== "true" || typeof req.query.target !== "string") return res.status(400).json({ok:false,error:"Bestätigung fehlt"});
      if (!req.is("application/octet-stream")) return res.status(415).json({ok:false,error:"Binärer PostgreSQL-Dump erforderlich"});
      const length = req.get("content-length");
      release = service.reserveDatabaseOperation();
      res.json(await restoreDatabaseUpload(req,{target:req.query.target,trusted:true, contentLength:length==null?null:Number(length),quiesce:databaseQuiesce,journal:databaseJournal}));
    } catch(e) { if(e.maintenanceRequired) release = null; if(!res.destroyed) fail(res,e); }
    finally { release?.(); }
  });

  router.get("/", async (_req, res) => {
    try { res.json({ ok: true, ...(await service.getState()) }); } catch (e) { fail(res, e); }
  });

  router.put("/config", async (req, res) => {
    try { res.json({ ok: true, config: await service.saveConfig(req.body || {}) }); } catch (e) { fail(res, e); }
  });

  router.post("/run", async (_req, res) => {
    try { res.json({ ok: true, result: await service.createBackup({ kind: "manual" }) }); } catch (e) { fail(res, e); }
  });

  router.get("/download/:name", async (req, res) => {
    try {
      const { stream, size } = await service.openDownload(req.params.name);
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("Content-Disposition", `attachment; filename="${req.params.name}"`);
      res.setHeader("Content-Length", String(size));
      res.setHeader("Cache-Control", "no-store");
      stream.on("error", () => res.destroy());
      stream.pipe(res);
    } catch (e) { fail(res, e); }
  });

  router.post("/restore", async (req, res) => {
    try {
      if (req.body?.confirm !== true) return res.status(400).json({ ok: false, error: "Bestätigung fehlt" });
      res.json(await service.restoreBackup(String(req.body?.name || "")));
    } catch (e) { fail(res, e); }
  });

  // Binärer Body statt JSON/Base64; der Dienst schreibt gestreamt in einen privaten Temp-Ordner.
  router.post("/restore-upload", async (req, res) => {
    try {
      if (req.query.confirm !== "true") return res.status(400).json({ ok: false, error: "Bestätigung fehlt" });
      if (!req.is("application/octet-stream"))
        return res.status(415).json({ ok: false, error: "Backup-Datei als application/octet-stream erforderlich" });
      const length = req.get("content-length");
      res.json(await service.restoreUpload(req, { contentLength: length == null ? null : Number(length) }));
    } catch (e) { if (!res.destroyed) fail(res, e); }
  });

  router.delete("/:name", async (req, res) => {
    try { await service.deleteBackup(req.params.name); res.json({ ok: true }); } catch (e) { fail(res, e); }
  });

  router.post("/external/test", async (req, res) => {
    try {
      // optional mit noch nicht gespeicherten Formularwerten testen
      const cur = await service.loadConfig();
      const cfg = req.body?.external ? { ...cur, external: { ...cur.external, ...req.body.external } } : cur;
      res.json(await service.testExternal(cfg));
    } catch (e) { fail(res, e); }
  });

  router.post("/external/run", async (_req, res) => {
    try { res.json({ ok: true, result: await service.runExternalNow() }); } catch (e) { fail(res, e); }
  });

  router.post("/external/send", async (req, res) => {
    try { await service.sendExternal(String(req.body?.name || "")); res.json({ ok: true }); } catch (e) { fail(res, e); }
  });

  return router;
}
