// server/routes/filesRoutes.js
//
// Zentrale Dateiablage (alle angemeldeten Benutzer):
//   GET    /api/files?path=a/b              – Inhalt eines Ordners
//   GET    /api/files/download?path=a/b/x   – Datei herunterladen
//   POST   /api/files/upload?path=a/b       – Dateien hochladen (multipart "files")
//   POST   /api/files/folder                – { path, name } Ordner anlegen
//   POST   /api/files/rename                – { path, name }
//   POST   /api/files/access                – { path, access: { others, roles: { S2: "write"|"read"|"none" } } }
//                                              (null = wie übergeordneter Ordner; alte Form { roles: [..] } geht weiter)
//   DELETE /api/files?path=a/b/x            – Datei oder leeren Ordner löschen

import express from "express";
import fs from "fs";
import os from "os";
import path from "path";
import multer from "multer";

const MAX_FILE_MB = 200;

const sendError = (res, e, fallback = "Fehler") => {
  const status = Number.isInteger(e?.status) && e.status >= 400 && e.status < 600 ? e.status : 500;
  res.status(status).json({ ok: false, error: e?.message || fallback });
};

export function createFilesRoutes({ service }) {
  const router = express.Router();
  const tmpDir = path.join(os.tmpdir(), "einfo-files-upload");
  fs.mkdirSync(tmpDir, { recursive: true });
  const upload = multer({ dest: tmpDir, limits: { fileSize: MAX_FILE_MB * 1024 * 1024, files: 20 } });

  router.get("/", async (req, res) => {
    try { res.set("Cache-Control", "no-store"); res.json({ ok: true, ...(await service.list(req.query.path || "", req.user)) }); }
    catch (e) { sendError(res, e); }
  });

  router.get("/download", async (req, res) => {
    try {
      const f = await service.fileFor(req.query.path || "", req.user);
      res.set("X-Content-Type-Options", "nosniff");
      // Ansehen im Browser nur für unbedenkliche Typen (PDF, Bilder); sonst Download
      const inline = req.query.inline === "1" && /\.(pdf|png|jpe?g|gif|webp)$/i.test(f.name);
      if (inline) { res.type(path.extname(f.name)); res.set("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`); }
      else { res.attachment(f.name); res.set("Content-Type", "application/octet-stream"); } // Typ NACH attachment() setzen
      if(f.content)res.send(f.content);
      else res.sendFile(f.abs);
    } catch (e) { sendError(res, e); }
  });

  router.post("/upload", (req, res) => {
    upload.array("files", 20)(req, res, async (err) => {
      const files = req.files || [];
      const cleanup = () => files.forEach((f) => fs.rm(f.path, { force: true }, () => {}));
      if (err) {
        cleanup();
        return res.status(err.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({ ok: false, error: err.code === "LIMIT_FILE_SIZE" ? `Datei zu groß (max. ${MAX_FILE_MB} MB)` : err.message });
      }
      if (!files.length) return res.status(400).json({ ok: false, error: "Keine Datei" });
      const saved = [];
      try {
        for (const f of files) {
          // multer liefert den Originalnamen als latin1 – in UTF-8 zurückwandeln (Umlaute)
          const name = Buffer.from(f.originalname, "latin1").toString("utf8");
          saved.push(await service.addFile(req.query.path || "", name, f.path, req.user));
        }
        res.json({ ok: true, files: saved });
      } catch (e) { cleanup(); sendError(res, e, "Hochladen fehlgeschlagen"); }
    });
  });

  router.post("/folder", express.json(), async (req, res) => {
    try { res.json({ ok: true, ...(await service.mkdir(req.body?.path || "", req.body?.name, req.user, req.body?.access)) }); }
    catch (e) { sendError(res, e); }
  });

  router.post("/access", express.json(), async (req, res) => {
    try { res.json({ ok: true, ...(await service.setAccess(req.body?.path || "", req.body?.access !== undefined ? req.body.access : req.body?.roles, req.user)) }); }
    catch (e) { sendError(res, e); }
  });

  router.post("/rename", express.json(), async (req, res) => {
    try { res.json({ ok: true, ...(await service.rename(req.body?.path || "", req.body?.name, req.user)) }); }
    catch (e) { sendError(res, e); }
  });

  router.post("/move", express.json(), async (req,res) => {
    try {
      if (typeof req.body?.path !== "string" || typeof req.body?.targetFolder !== "string" || req.body?.confirm !== true)
        return res.status(400).json({ok:false,error:"Quelle, Ziel und Bestätigung erforderlich"});
      res.json({ok:true,...(await service.moveFile(req.body.path,req.body.targetFolder,req.user))});
    } catch (e) { sendError(res,e); }
  });

  router.delete("/", async (req, res) => {
    try { res.json(await service.remove(req.query.path || "", req.user)); }
    catch (e) { sendError(res, e); }
  });

  return router;
}
