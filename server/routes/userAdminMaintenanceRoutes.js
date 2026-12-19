import {workerConfigStore} from "../services/workerConfigStore.mjs";
import express from "express";
import path from "path";
import fs from "fs/promises";
import { fileURLToPath } from "url";
import archiver from "archiver";
import { pipeline } from "stream";
import { promisify } from "util";
import multer from "multer";
import {expectedScope,actorOf} from "./operationalHttp.mjs";
import {
  chatbotStatus,
  chatbotStatusWithHealth,
  chatbotServerStart,
  chatbotServerStop,
  workerStart,
  workerStop,
  waitForChatbotReady,
  startAll,
  stopAll,
  syncAiAnalysisLoop,
  runIngest,
  knowledgeIndexStatus,
  listKnowledgeFiles,
  saveKnowledgeFile,
  deleteKnowledgeFile,
  safeResolveKnowledgePath,
  KNOWLEDGE_DIR,
} from "../chatbotRunner.js";
import { getLogDirCandidates } from "../utils/logDirectories.mjs";
import { collectTechnicalLogFiles, technicalLogManifest } from "../utils/technicalLogExport.mjs";

const pipe = promisify(pipeline);

const __filename = fileURLToPath(import.meta.url);
const __dirname  = path.dirname(__filename);

/**
 * Factory: createAdminMaintenanceRoutes({ baseDir })
 * baseDir MUSS vom Server �bergeben werden (z. B. <repo>/server/data).
 */
export default function createAdminMaintenanceRoutes({ baseDir, domain }) {
  if (!baseDir||!domain) throw new Error("baseDir and SQL domain required for admin maintenance routes");

  const BASE_DIR    = path.resolve(baseDir);
  const ARCHIVE_DIR = path.join(BASE_DIR, "archive");
  const CHATBOT_LOG_DIR = fileURLToPath(new URL("../../chatbot/logs/", import.meta.url));

  const router = express.Router();

  function ts() {
    const d = new Date(); const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
  }

  function setZipHeaders(res, filename, size) {
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    if (Number.isFinite(size)) res.setHeader("Content-Length", String(size));
    res.setHeader("Content-Encoding", "identity"); // kein gzip
    res.setHeader("Cache-Control", "no-store");
  }

  // ---- Archive (create on disk) ------------------------------------
  router.post("/archive", async (req, res) => {
    try {
        const scope=expectedScope(req),requestId=req.get("X-EINFO-Archive-Request");
        if(!requestId)return res.status(428).json({ok:false,error:"Archiv-Auftrags-ID erforderlich"});
        const result=await domain.initialSetup.archive({scope,actor:actorOf(req),requestId});
        return res.json({ok:true,file:result.archive_name,size:result.archive_bytes,sha256:result.archive_sha256,
          replayed:result.replayed,count:Object.values(result.row_counts).reduce((a,b)=>a+b,0),message:"Core-Archiv erstellt"});
    } catch (err) {
      console.error("Archive error:", err);
      res.status(err.status||500).json({ ok: false, error: err.message });
    }
  });

  // ---- Create & Download (save then stream) -------------------------
  router.get("/archive/create-download", (_req, res) =>
    res.status(405).json({ok:false,error:"Core-Archiv über POST /archive mit Arbeitsbereich erstellen"}));

  // ---- Download existing file --------------------------------------
  router.get("/archive/download/:file", async (req, res) => {
    try {
      const file = path.basename(String(req.params.file || ""));
        if(file!==req.params.file)return res.status(404).json({ok:false,error:"Datei nicht gefunden"});
        const opened=await domain.initialSetup.openArchive(file);
        try{
          setZipHeaders(res,file,opened.size);
          await pipe(opened.handle.createReadStream({start:0,autoClose:false}),res);
        }finally{await opened.handle.close();}
        return;
    } catch (err) {
      console.error("Archive download error:", err);
      if (!res.headersSent) res.status(err.status||404).json({ ok: false, error: err.status===503?"Archiv nicht verfügbar oder beschädigt":"Datei nicht gefunden" });
    }
  });

  // ---- Download all logs (ZIP stream) ------------------------------
  router.get("/logs/download", async (_req, res) => {
    try {
      const logDirs = [...getLogDirCandidates(), path.join(BASE_DIR,"logs"), CHATBOT_LOG_DIR];
      const files = await collectTechnicalLogFiles(logDirs,{dataDir:BASE_DIR});
      const zipName = `logs_${ts()}.zip`;
      setZipHeaders(res, zipName);
      res.set("Cache-Control","no-store");

      const zip = archiver("zip", { zlib: { level: 9 } });
      zip.on("warning", (w) => console.warn("archiver warning:", w?.message || w));
      zip.on("error", (err) => {
        console.error("Log-Archiv error:", err);
        if (!res.headersSent) res.status(500).end();
      });

      zip.pipe(res);
      zip.append(JSON.stringify(technicalLogManifest(files),null,2),{name:"log-status.json"});
      for (const f of files) zip.file(f.abs, { name: f.rel });
      await zip.finalize();
    } catch (err) {
      console.error("Log-Archiv download error:", err);
      if (!res.headersSent) res.status(500).json({ ok: false, error: err.message });
    }
  });

  // ---- Testlist / Diagnose -----------------------------------------
  router.get("/archive/testlist", async (_req, res) => {
    try {
        const files=(await fs.readdir(path.join(ARCHIVE_DIR,"operational-core")).catch(e=>e.code==="ENOENT"?[]:Promise.reject(e))).filter(f=>/^core-[a-f0-9-]{36}\.zip$/.test(f));
        return res.json({ok:true,count:files.length,sample:files.slice(0,10)});
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // ===========================================================================
  // CHATBOT & WORKER KONTROLLE
  // ===========================================================================

  // Status abrufen (mit Health-Check ob Port 3100 erreichbar ist)
  router.get("/chatbot/status", async (_req, res) => {
    try {
      const status = await chatbotStatusWithHealth();
      res.json({ ok: true, ...status });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Chatbot und Worker zusammen starten
  router.post("/chatbot/start", async (_req, res) => {
    try {
      const result = await startAll();
      res.json(result);
    } catch (err) {
      console.error("Chatbot start error:", err);
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Chatbot und Worker zusammen stoppen
  router.post("/chatbot/stop", async (_req, res) => {
    try {
      const result = await stopAll();
      res.json(result);
    } catch (err) {
      console.error("Chatbot stop error:", err);
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Nur Chatbot-Server starten
  router.post("/chatbot/server/start", async (_req, res) => {
    try {
      const result = await chatbotServerStart();
      await syncAiAnalysisLoop();
      const readiness = await waitForChatbotReady();
      if (!readiness.ok && !readiness.status?.chatbot?.running) {
        return res.status(500).json({
          ok: false,
          error: readiness.error || "Chatbot-Start fehlgeschlagen.",
          status: readiness.status ?? null,
        });
      }
      const status = readiness.status ?? (await chatbotStatusWithHealth().catch(() => null));
      res.json({
        ok: true,
        ...result,
        status,
        warning: readiness.ok ? undefined : readiness.error,
      });
    } catch (err) {
      console.error("Chatbot server start error:", err);
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Nur Chatbot-Server stoppen
  router.post("/chatbot/server/stop", async (_req, res) => {
    try {
      const result = await chatbotServerStop();
      const status = await chatbotStatusWithHealth().catch(() => null);
      res.json({ ...result, status });
    } catch (err) {
      console.error("Chatbot server stop error:", err);
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Nur Worker starten
  router.post("/chatbot/worker/start", async (_req, res) => {
    try {
      const result = await workerStart();
      await syncAiAnalysisLoop();
      const status = await chatbotStatusWithHealth().catch(() => null);
      res.json({ ok: true, ...result, status });
    } catch (err) {
      console.error("Worker start error:", err);
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Nur Worker stoppen
  router.post("/chatbot/worker/stop", async (_req, res) => {
    try {
      const result = await workerStop();
      const status = await chatbotStatusWithHealth().catch(() => null);
      res.json({ ...result, status });
    } catch (err) {
      console.error("Worker stop error:", err);
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // ===========================================================================
  // KNOWLEDGE-VERWALTUNG
  // ===========================================================================

  // Multer-Konfiguration für File-Uploads
  const knowledgeStorage = multer.diskStorage({
    destination: async (req, _file, cb) => {
      try {
        const subdir = req.body?.targetSubdir || "";
        let destDir = KNOWLEDGE_DIR;
        if (subdir) {
          destDir = safeResolveKnowledgePath(subdir);
        }
        await fs.mkdir(destDir, { recursive: true }).catch(() => {});
        cb(null, destDir);
      } catch (err) {
        cb(err);
      }
    },
    filename: (_req, file, cb) => {
      // Originalnamen beibehalten, aber unsichere Zeichen ersetzen
      const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
      cb(null, safeName);
    },
  });

  const knowledgeUpload = multer({
    storage: knowledgeStorage,
    limits: { fileSize: 50 * 1024 * 1024 }, // Max 50MB
    fileFilter: (_req, file, cb) => {
      // Erlaubte Dateitypen (konsistent mit index_builder.js allowedExt)
      const allowedTypes = [".txt", ".pdf", ".json", ".jsonl", ".md"];
      const ext = path.extname(file.originalname).toLowerCase();
      if (allowedTypes.includes(ext)) {
        cb(null, true);
      } else {
        cb(new Error(`Dateityp ${ext} nicht erlaubt. Erlaubt: ${allowedTypes.join(", ")}`));
      }
    },
  });

  // Wrapper: fängt Multer-Fehler ab und liefert JSON-Antwort (HTTP 400)
  function handleUpload(uploadMiddleware) {
    return (req, res, next) => {
      uploadMiddleware(req, res, (err) => {
        if (err) {
          const status = err instanceof multer.MulterError ? 400 : 400;
          const message =
            err instanceof multer.MulterError
              ? `Upload-Fehler: ${err.message} (Code: ${err.code})`
              : `Upload-Fehler: ${err.message}`;
          return res.status(status).json({ ok: false, error: message });
        }
        next();
      });
    };
  }

  // Knowledge-Dateien auflisten
  router.get("/knowledge/files", async (_req, res) => {
    try {
      const files = await listKnowledgeFiles();
      res.json({ ok: true, files, knowledgeDir: KNOWLEDGE_DIR, index: await knowledgeIndexStatus() });
    } catch (err) {
      console.error("Knowledge list error:", err);
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Datei hochladen
  router.post("/knowledge/upload", handleUpload(knowledgeUpload.single("file")), async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ ok: false, error: "Keine Datei hochgeladen" });
      }
      const relPath = path.relative(KNOWLEDGE_DIR, req.file.path).replace(/\\/g, "/");
      res.json({
        ok: true,
        filename: req.file.filename,
        relPath,
        size: req.file.size,
        message: `Datei "${relPath}" erfolgreich hochgeladen`,
      });
    } catch (err) {
      console.error("Knowledge upload error:", err);
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Mehrere Dateien hochladen
  router.post("/knowledge/upload-multiple", handleUpload(knowledgeUpload.array("files", 20)), async (req, res) => {
    try {
      if (!req.files || req.files.length === 0) {
        return res.status(400).json({ ok: false, error: "Keine Dateien hochgeladen" });
      }
      const uploaded = req.files.map((f) => ({
        filename: f.filename,
        relPath: path.relative(KNOWLEDGE_DIR, f.path).replace(/\\/g, "/"),
        size: f.size,
      }));
      res.json({
        ok: true,
        files: uploaded,
        count: uploaded.length,
        message: `${uploaded.length} Datei(en) erfolgreich hochgeladen`,
      });
    } catch (err) {
      console.error("Knowledge multi-upload error:", err);
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Datei löschen (unterstützt relPath mit Unterordnern via :filename oder ?relPath=...)
  router.delete("/knowledge/files/:filename", async (req, res) => {
    try {
      const relPath = req.query.relPath || req.params.filename;
      if (!relPath) {
        return res.status(400).json({ ok: false, error: "Dateiname fehlt" });
      }
      const result = await deleteKnowledgeFile(relPath);
      res.json(result);
    } catch (err) {
      console.error("Knowledge delete error:", err);
      const status = err.status || 500;
      res.status(status).json({ ok: false, error: err.message });
    }
  });

  // ===========================================================================
  // INGEST (Knowledge-Indexierung)
  // ===========================================================================

  // Ingest starten
  router.post("/knowledge/ingest", async (_req, res) => {
    try {
      const result = await runIngest();
      res.json(result);
    } catch (err) {
      console.error("Ingest error:", err);
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // ===========================================================================
  // WORKER CONFIG (Intervall-Einstellung)
  // ===========================================================================

  router.get("/worker/config",async (_req,res)=>{
    try{res.json({ok:true,config:await workerConfigStore.get()});}
    catch(err){res.status(err?.status||503).json({ok:false,error:"Worker-Konfiguration nicht verfügbar"});}
  });
  router.patch("/worker/config",async(req,res)=>{
    try{
      const config=await workerConfigStore.save(req.body,req.user?.id);
      res.json({ok:true,config,message:`Worker-Intervall auf ${config.intervalMs}ms gesetzt (${(config.intervalMs/1000).toFixed(1)}s)`});
    }catch(err){res.status(err?.status||500).json({ok:false,error:err.message});}
  });

  return router;
}
