// server/routes/lagekarteStartRoutes.js
// Lagekarte – Startansicht (wohin die Lagekarte beim Öffnen springt). Eingebunden in server.js hinter
// User_requireAuth unter /api/lagekarte/start; Einstellungen nur für Admins.
import express from "express";
import { createLagekarteStart, MODES } from "../services/lagekarteStart.js";

export default function createLagekarteStartRoutes({ readOperationalBoard, requireAdmin } = {}) {
  const {getStartConfig,saveStartConfig,getStartView}=createLagekarteStart({readOperationalBoard});
  const router = express.Router();
  const admin = typeof requireAdmin === "function"
    ? requireAdmin
    : (_req, res) => res.status(403).json({ ok: false, error: "admin_required" });

  // GET /api/lagekarte/start – Ansicht für die Lagekarte (Rechteck, Bezeichnung, maxZoom)
  router.get("/", async (_req, res) => {
    try { res.json({ ok: true, ...(await getStartView()) }); }
    catch (err) { res.status(err.status || 500).json({ ok: false, error: err.status===400?err.message:"lagekarte_start_unavailable" }); }
  });
  // GET/PUT /api/lagekarte/start/admin – Einstellung (Admin-Panel)
  router.get("/admin", admin, async (_req, res) => {
    try { const config=await getStartConfig();res.json({ ok: true, ...config, modes: MODES, preview: await getStartView(config) }); }
    catch (err) { res.status(err.status || 500).json({ ok: false, error: err.status===400?err.message:"lagekarte_start_unavailable" }); }
  });
  router.put("/admin", admin, express.json({ limit: "16kb" }), async (req, res) => {
    try { const config=await saveStartConfig(req.body?.start,req.user?.id);res.json({ ok: true, ...config, modes: MODES, preview: await getStartView(config) }); }
    catch (err) { res.status(err.status || 500).json({ ok: false, error: err.status===400?err.message:"lagekarte_start_unavailable" }); }
  });
  return router;
}
