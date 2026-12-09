// server/routes/scanRoutes.mjs
//
// /api/scan           – Meldestelle: Scan starten, Bild hochladen, Scan-Eingang, Übernahme
// /api/admin/scanner  – Admin: Einstellungen „Meldezettel-Scan“, Verbindung zum Scanner testen
import express from "express";
import { protectAsyncHandlers } from "../utils/asyncRoute.mjs";
import { actorOf } from "./operationalHttp.mjs";
import { detectImageType } from "../services/scan/imageOps.mjs";
import { isPdf } from "../services/scan/pdfPages.mjs";

const MAX_UPLOAD = "30mb";
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

/** Scannen und Übernehmen darf nur die Meldestelle */
export function isMeldestelle(user) {
  try {
    const roles = new Set(actorOf({ user }).roles);
    return roles.has("MS") || roles.has("MELDESTELLE");
  } catch { return false; }
}

const sendError = (res, err) => res.status(Number.isInteger(err?.status) ? err.status : 503)
  .json({ ok: false, error: err?.message || "Scan nicht verfügbar", ...(err?.code ? { code: err.code } : {}) });

export function createScanRoutes({ service }) {
  const router = protectAsyncHandlers(express.Router());
  const requireMs = (req, res, next) => (isMeldestelle(req.user) ? next() : res.status(403).json({ ok: false, error: "Nur für die Meldestelle" }));

  router.get("/config", async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const cfg = await service.config();
      res.json({ ok: true, enabled: cfg.enabled, scanner: !!cfg.escl.url, source: cfg.escl.source,
        aiEnabled: cfg.ai.enabled, canScan: cfg.enabled && isMeldestelle(req.user) });
    } catch (err) { sendError(res, err); }
  });

  router.use(requireMs);

  router.get("/inbox", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    try { res.json({ ok: true, ...(await service.list()) }); } catch (err) { sendError(res, err); }
  });

  router.post("/scan", express.json({ limit: "4kb" }), async (req, res) => {
    try { res.json(await service.startScan({ actor: actorOf(req), source: req.body?.source })); } catch (err) { sendError(res, err); }
  });

  router.post("/upload", express.raw({ type: ["image/jpeg", "image/png", "application/pdf", "application/octet-stream"], limit: MAX_UPLOAD }), async (req, res) => {
    try {
      if (!Buffer.isBuffer(req.body) || (!detectImageType(req.body) && !isPdf(req.body))) throw fail("Nur JPEG-, PNG- oder PDF-Dateien", 415);
      const { item, items } = await service.upload(req.body, { actor: actorOf(req) });
      res.json({ ok: true, item, items });
    } catch (err) { sendError(res, err); }
  });

  router.get("/inbox/:id", async (req, res) => {
    res.set("Cache-Control", "no-store");
    try { res.json({ ok: true, item: await service.get(req.params.id) }); } catch (err) { sendError(res, err); }
  });

  router.get("/inbox/:id/image", async (req, res) => {
    try {
      const buf = await service.image(req.params.id, String(req.query.name || "page.png"));
      res.set("Cache-Control", "private, max-age=300").type("image/png").send(buf);
    } catch (err) { sendError(res, err); }
  });

  router.delete("/inbox/:id", async (req, res) => {
    try { res.json(await service.discard(req.params.id)); } catch (err) { sendError(res, err); }
  });

  router.post("/inbox/:id/ai", async (req, res) => {
    try { res.json(await service.retryAi(req.params.id)); } catch (err) { sendError(res, err); }
  });

  router.post("/inbox/:id/complete", express.json({ limit: "4kb" }), async (req, res) => {
    try { res.json(await service.complete(req.params.id, { nr: Number(req.body?.nr), user: req.user })); } catch (err) { sendError(res, err); }
  });

  return router;
}

export function createAdminScanRoutes({ service, configStore, requireAdmin }) {
  const router = protectAsyncHandlers(express.Router());
  router.use(requireAdmin);
  router.use(express.json({ limit: "16kb" }));

  router.get("/", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    try { res.json({ ok: true, config: await configStore.load() }); } catch (err) { sendError(res, err); }
  });

  router.put("/", async (req, res) => {
    try { res.json({ ok: true, config: await configStore.save(req.body, req.user?.id) }); } catch (err) { sendError(res, err); }
  });

  // Nur die gespeicherte Adresse wird geprüft (keine freien Adressen aus dem Browser)
  router.post("/test", async (_req, res) => {
    try {
      const cfg = await configStore.load();
      if (!cfg.escl.url) throw fail("Keine Scanner-Adresse gespeichert", 409);
      res.json(await service.testScanner(cfg.escl));
    } catch (err) { sendError(res, err); }
  });

  return router;
}
