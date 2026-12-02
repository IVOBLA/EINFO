// server/routes/lagekarteStartRoutes.js
// Lagekarte – Startansicht (wohin die Lagekarte beim Öffnen springt). Eingebunden in server.js hinter
// User_requireAuth unter /api/lagekarte/start; Einstellungen nur für Admins.
import express from "express";
import { initLagekarteStart, getStartView, getStartConfig, saveStartConfig, MODES } from "../services/lagekarteStart.js";

export default function createLagekarteStartRoutes({ dataDir, requireAdmin } = {}) {
  initLagekarteStart(dataDir);
  const router = express.Router();
  const admin = typeof requireAdmin === "function"
    ? requireAdmin
    : (_req, res) => res.status(403).json({ ok: false, error: "admin_required" });

  // GET /api/lagekarte/start – Ansicht für die Lagekarte (Rechteck, Bezeichnung, maxZoom)
  router.get("/", async (_req, res) => {
    try { res.json({ ok: true, ...(await getStartView()) }); }
    catch (err) { res.status(500).json({ ok: false, error: err.message }); }
  });
  // GET/PUT /api/lagekarte/start/admin – Einstellung (Admin-Panel)
  router.get("/admin", admin, async (_req, res) => {
    try { res.json({ ok: true, ...getStartConfig(), modes: MODES, preview: await getStartView() }); }
    catch (err) { res.status(500).json({ ok: false, error: err.message }); }
  });
  router.put("/admin", admin, express.json({ limit: "16kb" }), async (req, res) => {
    try { res.json({ ok: true, ...saveStartConfig(req.body?.start), modes: MODES, preview: await getStartView() }); }
    catch (err) { res.status(err.status || 500).json({ ok: false, error: err.message }); }
  });
  return router;
}
