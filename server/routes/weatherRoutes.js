// server/routes/weatherRoutes.js
// Wetter (GeoSphere Austria) für Lagekarte, Stab und KI.
// Eingebunden in server.js hinter User_requireAuth; /refresh zusätzlich nur für Admins.
import express from "express";
import {
  startWeather, getWeatherStatus, getWarningsGeoJSON, getWeatherGrid,
  getWeatherAt, getWeatherSummary, refreshWeatherNow,
} from "../services/weather/weatherService.js";

export default function createWeatherRoutes({ dataDir, requireAdmin } = {}) {
  startWeather({ dataDir }).catch((err) => console.warn("[weather] Start fehlgeschlagen:", err.message));
  const router = express.Router();

  // GET /api/weather/status – Stand, Fehler, Endpunkte, Konfigurationsdatei
  router.get("/status", (_req, res) => res.json({ ok: true, ...getWeatherStatus() }));

  // GET /api/weather/warnings – Gemeinden mit Warnungen (GeoJSON)
  router.get("/warnings", (_req, res) => res.json(getWarningsGeoJSON()));

  // GET /api/weather/grid – Rasterwerte (Niederschlag, Böen, Temperatur …)
  router.get("/grid", (_req, res) => {
    const g = getWeatherGrid();
    if (!g) return res.status(503).json({ ok: false, error: "weather_not_ready" });
    return res.json(g);
  });

  // GET /api/weather/at?lat=&lon= – Werte am Punkt (z. B. Einsatzstelle)
  router.get("/at", (req, res) => {
    const lat = Number(req.query.lat), lon = Number(req.query.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      return res.status(400).json({ ok: false, error: "coords_invalid" });
    }
    const r = getWeatherAt(lat, lon);
    if (!r) return res.status(503).json({ ok: false, error: "weather_not_ready" });
    return res.json({ ok: true, ...r });
  });

  // GET /api/weather/summary – Zusammenfassung (auch Text für die KI)
  router.get("/summary", (_req, res) => res.json(getWeatherSummary()));

  // POST /api/weather/refresh – sofort neu laden (Admin)
  const admin = typeof requireAdmin === "function"
    ? requireAdmin
    : (_req, res) => res.status(403).json({ ok: false, error: "admin_required" });
  router.post("/refresh", admin, async (_req, res) => {
    try { res.json({ ok: true, ...(await refreshWeatherNow()) }); }
    catch (err) { res.status(500).json({ ok: false, error: err.message }); }
  });

  return router;
}
