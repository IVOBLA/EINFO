// server/routes/pegelRoutes.js
// Pegel (aktuelle Pegelstände aus umschaltbaren Quellen: Land Kärnten, GeoJSON, WFS eHYD) für Lagekarte, Stab und KI.
// Eingebunden in server.js hinter User_requireAuth; /refresh und /raw zusätzlich nur für Admins.
import express from "express";
import {
  startPegel, getPegelStatus, getPegelGeoJSON, getPegelSummary, getPegelRaw, refreshPegelNow,
  getPegelSourceAdmin, setPegelSource,
} from "../services/pegel/pegelService.js";

export default function createPegelRoutes({ dataDir, requireAdmin, runBackground } = {}) {
  startPegel({ dataDir, runBackground }).catch((err) => console.warn("[pegel] Start fehlgeschlagen:", err.message));
  const router = express.Router();
  const admin = typeof requireAdmin === "function"
    ? requireAdmin
    : (_req, res) => res.status(403).json({ ok: false, error: "admin_required" });

  // GET /api/pegel/status – Stand, Fehler, erkannte Attribute
  router.get("/status", (_req, res) => res.json({ ok: true, ...getPegelStatus() }));
  // GET /api/pegel/gauges – Pegel im Gebiet (GeoJSON, mit Trend, Klasse, Gebietsniederschlag oberhalb)
  router.get("/gauges", (_req, res) => res.json(getPegelGeoJSON()));
  // GET /api/pegel/summary – Zusammenfassung (auch Text für die KI)
  router.get("/summary", (_req, res) => res.json(getPegelSummary()));
  // GET /api/pegel/raw[?source=name] – Rohdaten einer Quelle zur Kontrolle der Feldzuordnung (Admin)
  router.get("/raw", admin, async (req, res) => {
    try { res.json({ ok: true, ...(await getPegelRaw(typeof req.query.source === "string" ? req.query.source : "")) }); }
    catch (err) { res.status(502).json({ ok: false, error: err.message }); }
  });
  // POST /api/pegel/refresh – sofort neu laden (Admin)
  router.post("/refresh", admin, async (_req, res) => {
    try { res.json({ ok: true, ...(await refreshPegelNow()) }); }
    catch (err) { res.status(500).json({ ok: false, error: err.message }); }
  });
  // GET/PUT /api/pegel/admin/source – aktive Quelle(n) anzeigen bzw. umschalten (Admin)
  router.get("/admin/source", admin, (_req, res) => res.json({ ok: true, ...getPegelSourceAdmin() }));
  router.put("/admin/source", admin, express.json(), async (req, res) => {
    try { res.json({ ok: true, ...(await setPegelSource(req.body || {})) }); }
    catch (err) { res.status(err.status || 500).json({ ok: false, error: err.message }); }
  });
  return router;
}
