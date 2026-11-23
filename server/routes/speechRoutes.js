// server/routes/speechRoutes.js
//
// /api/speech        – Benutzer: Freigabe laden, Aufnahme transkribieren
// /api/admin/speech  – Admin: Konfiguration (pro Rolle), Dienststatus, Neustart

import express from "express";
import { User_requireAdmin, User_hasRole } from "../User_auth.mjs";
import { speechAccessForUser } from "../utils/speechConfig.js";
import { parseWav16kMono } from "../utils/wav.js";

const MAX_BODY = "12mb"; // 300 s * 32 KB/s ≈ 9,6 MB

export function createSpeechRoutes({ service, hasRole = User_hasRole }) {
  const router = express.Router();
  const busyUsers = new Set(); // je Benutzer nur eine Transkription gleichzeitig

  router.get("/config", (req, res) => {
    const cfg = service.getConfig();
    const access = speechAccessForUser(cfg, req.user, hasRole);
    const st = service.getStatus();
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
    });
  });

  router.post(
    "/transcribe",
    express.raw({ type: ["audio/wav", "audio/x-wav", "application/octet-stream"], limit: MAX_BODY }),
    async (req, res) => {
      const cfg = service.getConfig();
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
        const text = await service.transcribe(req.body, { signal: ac.signal });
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

  // Fehler von express.raw (zu groß o. Ä.) als JSON statt HTML
  router.use((err, _req, res, _next) => {
    const status = err?.status === 413 ? 413 : 400;
    res.status(status).json({ ok: false, error: status === 413 ? "Aufnahme zu groß" : "Ungültige Anfrage" });
  });

  return router;
}

export function createAdminSpeechRoutes({ service }) {
  const router = express.Router();
  router.use(User_requireAdmin);
  router.use(express.json({ limit: "100kb" }));

  const state = () => ({ ok: true, config: service.getConfig(), status: service.getStatus() });

  router.get("/", (_req, res) => { res.set("Cache-Control", "no-store"); res.json(state()); });

  router.put("/config", async (req, res) => {
    try {
      const { startError } = await service.applyConfig(req.body);
      res.json({ ...state(), startError });
    } catch (e) {
      res.status(500).json({ ok: false, error: e?.message || "Speichern fehlgeschlagen" });
    }
  });

  router.post("/restart", async (_req, res) => {
    try { await service.restart(); res.json(state()); }
    catch (e) { res.status(Number.isInteger(e?.status) ? e.status : 500).json({ ok: false, error: e?.message || "Neustart fehlgeschlagen", ...state() }); }
  });

  return router;
}
