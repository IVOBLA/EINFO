// server/routes/speechRoutes.js
//
// /api/speech        – Benutzer: Freigabe laden, Aufnahme transkribieren
// /api/admin/speech  – Admin: Konfiguration (pro Rolle), Dienststatus, Neustart

import express from "express";
import crypto from "crypto";
import fs from "fs";
import multer from "multer";
import {protectAsyncHandlers} from "../utils/asyncRoute.mjs";
import { User_requireAdmin, User_hasRole } from "../User_auth.mjs";
import { isAllowedAudioName } from "../audioFileService.js";
import { parseSpeechContext, speechAccessForUser } from "../utils/speechConfig.js";
import { parseWav16kMono } from "../utils/wav.js";

const MAX_BODY = "12mb"; // 300 s * 32 KB/s ≈ 9,6 MB

export function createSpeechRoutes({ service, files, hasRole = User_hasRole }) {
  const router = protectAsyncHandlers(express.Router());
  const busyUsers = new Set(); // je Benutzer nur eine Transkription gleichzeitig

  router.get("/config", async (req, res) => {
    const cfg = await service.getConfig();
    const access = speechAccessForUser(cfg, req.user, hasRole);
    const st = service.getStatus();
    const filesOk = !!files && access.files && cfg.whisper.enabled && (await files.ffmpegAvailable());
    res.set("Cache-Control", "no-store");
    res.json({
      ok: true,
      browser: access.browser,
      browserRequireLocal: cfg.browser.requireLocal,
      lang: cfg.browser.lang,
      whisper: access.whisper && cfg.whisper.enabled,
      whisperReady: st.status === "running",
      preferred: cfg.preferred,
      maxSeconds: cfg.whisper.maxSeconds,
      live: cfg.whisper.live,
      liveSilenceMs: cfg.whisper.liveSilenceMs,
      liveMaxSeconds: cfg.whisper.liveMaxSeconds,
      files: filesOk,
      // Rollenfreigabe allein (auch wenn Whisper gerade nicht läuft): fertige Ergebnisse bleiben sichtbar
      filesAccess: !!files && access.files,
      filesReady: filesOk && st.status === "running",
      filesMaxMB: cfg.files.maxMB,
      filesMaxMinutes: cfg.files.maxMinutes,
    });
  });

  router.post(
    "/transcribe",
    express.raw({ type: ["audio/wav", "audio/x-wav", "application/octet-stream"], limit: MAX_BODY }),
    async (req, res) => {
      const cfg = await service.getConfig();
      const access = speechAccessForUser(cfg, req.user, hasRole);
      if (!access.whisper || !cfg.whisper.enabled) return res.status(403).json({ ok: false, error: "Spracheingabe (Whisper) ist für Ihre Rolle nicht freigegeben" });
      if (service.getStatus().status !== "running") return res.status(503).json({ ok: false, error: "Whisper-Dienst läuft nicht" });

      const wav = parseWav16kMono(req.body);
      if (!wav.ok) return res.status(400).json({ ok: false, error: wav.error });
      if (wav.seconds > cfg.whisper.maxSeconds + 1) return res.status(413).json({ ok: false, error: `Aufnahme zu lang (max. ${cfg.whisper.maxSeconds} s)` });

      const uid = String(req.user?.id ?? req.user?.username ?? "anon");
      if (busyUsers.has(uid)) return res.status(429).json({ ok: false, error: "Es läuft bereits eine Transkription" });
      busyUsers.add(uid);
      const ac = new AbortController();
      res.on("close", () => { if (!res.writableEnded) ac.abort(); });
      try {
        const context = parseSpeechContext(req.get("x-speech-context"));
        const text = await service.transcribe(req.body, { signal: ac.signal, context, authorize: cfg => speechAccessForUser(cfg, req.user, hasRole).whisper });
        res.json({ ok: true, text, seconds: Math.round(wav.seconds * 10) / 10 });
      } catch (e) {
        if (e?.code === "QUEUE_FULL") return res.status(429).json({ ok: false, error: "Whisper ausgelastet – bitte gleich nochmal versuchen" });
        const status = Number.isInteger(e?.status) ? e.status : 500;
        if (!res.headersSent) res.status(status).json({ ok: false, error: e?.message || "Transkription fehlgeschlagen" });
      } finally {
        busyUsers.delete(uid);
      }
    }
  );

  // ---- Audiodateien -> Text (Hintergrundauftrag) ----
  if (files) {
    const uidOf = (req) => String(req.user?.id ?? req.user?.username ?? "anon");

    router.post("/files", async (req, res) => {
      const actor=req.user;
      const cfg = await service.getConfig();
      const access = speechAccessForUser(cfg, req.user, hasRole);
      if (!access.files || !cfg.whisper.enabled) return res.status(403).json({ ok: false, error: "Audiodateien sind für Ihre Rolle nicht freigegeben" });
      if (service.getStatus().status !== "running") return res.status(503).json({ ok: false, error: "Whisper-Dienst läuft nicht" });
      if (!(await files.ffmpegAvailable())) return res.status(503).json({ ok: false, error: "ffmpeg ist auf dem Server nicht installiert" });

      const upload = multer({
        storage: multer.diskStorage({
          destination: (_r, _f, cb) => cb(null, files.workDir()),
          filename: (_r, _f, cb) => cb(null, crypto.randomBytes(16).toString("hex")), // Dateiname des Benutzers nie verwenden
        }),
        limits: { fileSize: cfg.files.maxMB * 1024 * 1024, files: 1 },
        fileFilter: (_r, file, cb) => (isAllowedAudioName(file.originalname) ? cb(null, true) : cb(Object.assign(new Error("Dateityp nicht erlaubt"), { status: 415 }))),
      }).single("file");

      upload(req, res, (err) => {
        if (err) {
          const status = err.code === "LIMIT_FILE_SIZE" ? 413 : err.status || 400;
          const msg = status === 413 ? `Datei zu groß (max. ${cfg.files.maxMB} MB)` : status === 415 ? "Dateityp nicht erlaubt (erlaubt: wav, mp3, m4a, ogg, opus, flac, aac, amr, 3gp, mp4, webm)" : "Upload fehlgeschlagen";
          return res.status(status).json({ ok: false, error: msg });
        }
        if (!req.file) return res.status(400).json({ ok: false, error: "Keine Datei übermittelt (Feld „file“)" });
        try {
          const job = files.submit({ userId: uidOf(req), tmpPath: req.file.path, name: req.file.originalname, authorize: cfg => speechAccessForUser(cfg, actor, hasRole).files });
          res.status(202).json({ ok: true, job });
        } catch (e) {
          fs.promises.rm(req.file.path, { force: true }).catch(() => {});
          const status = Number.isInteger(e?.status) ? e.status : e?.code === "QUEUE_FULL" ? 429 : 500;
          res.status(status).json({ ok: false, error: e?.code === "QUEUE_FULL" ? "Zu viele Audiodateien in Bearbeitung – bitte später versuchen" : e?.message || "Fehler" });
        }
      });
    });

    router.get("/files", async (req, res) => {
      if(!speechAccessForUser(await service.getConfig(),req.user,hasRole).files)return res.status(403).json({ok:false,error:"Audiodateien sind für Ihre Rolle nicht freigegeben"});
      res.set("Cache-Control", "no-store");
      res.json({ ok: true, job: files.latestFor(uidOf(req)) });
    });

    router.get("/files/:id", async (req, res) => {
      if(!speechAccessForUser(await service.getConfig(),req.user,hasRole).files)return res.status(403).json({ok:false,error:"Audiodateien sind für Ihre Rolle nicht freigegeben"});
      const job = files.get(req.params.id, uidOf(req));
      if (!job) return res.status(404).json({ ok: false, error: "Auftrag nicht gefunden" });
      res.set("Cache-Control", "no-store");
      res.json({ ok: true, job });
    });

    router.delete("/files/:id", (req, res) => {
      res.json({ ok: files.remove(req.params.id, uidOf(req)) });
    });
  }

  // Fehler von express.raw (zu groß o. Ä.) als JSON statt HTML
  router.use((err, _req, res, _next) => {
    const status = err?.status === 503 || err?.code === "EINFO_DATABASE_UNAVAILABLE" ? 503 : err?.status === 413 ? 413 : 400;
    res.status(status).json({ ok: false, error: status === 503 ? "Spracheingabe-Konfiguration nicht verfügbar" : status === 413 ? "Aufnahme zu groß" : "Ungültige Anfrage" });
  });

  return router;
}

export function createAdminSpeechRoutes({ service, files }) {
  const router = protectAsyncHandlers(express.Router());
  router.use(User_requireAdmin);
  router.use(express.json({ limit: "100kb" }));

  const state = async () => ({
    ok: true, config: await service.getConfig(),
    status: { ...service.getStatus(), ffmpeg: files ? await files.ffmpegAvailable() : false },
  });

  router.get("/", async (_req, res) => { res.set("Cache-Control", "no-store"); res.json(await state()); });

  router.put("/config", async (req, res) => {
    try {
      const { startError } = await service.applyConfig(req.body,req.user?.id);
      res.json({ ...(await state()), startError });
    } catch (e) {
      res.status(e?.status||503).json({ ok: false, error: e?.message || "Speichern fehlgeschlagen" });
    }
  });

  router.post("/restart", async (_req, res) => {
    try { await service.restart(); res.json(await state()); }
    catch (e) { res.status(Number.isInteger(e?.status) ? e.status : 503).json({ ok: false, error: e?.message || "Neustart fehlgeschlagen" }); }
  });

  return router;
}
