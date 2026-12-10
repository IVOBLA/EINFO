import {createWeatherAlertService} from "../services/weather/weatherAlertService.mjs";
import {operationalActorId} from "../utils/operationalActorId.mjs";
// server/routes/weatherRoutes.js
// Wetter (GeoSphere Austria) für Lagekarte, Stab und KI.
// Eingebunden in server.js hinter User_requireAuth; /refresh zusätzlich nur für Admins.
import express from "express";
import {
  startWeather, getWeatherStatus, getWarningsGeoJSON, getWeatherGrid,
  getWeatherAt, getWeatherSummary, refreshWeatherNow, getStationsGeoJSON,
} from "../services/weather/weatherService.js";
import { getAreaAdmin, saveAreaAdmin, getSettingsAdmin, saveSettingsAdmin } from "../services/weather/weatherAdmin.js"; // Wetter: Admin-Panel
import { rawStationSource } from "../services/weather/providers/index.js"; // Wetter: Rohdaten Stationsquellen
import { getWeatherConfig } from "../services/weather/weatherConfig.js";

export default function createWeatherRoutes({ dataDir, requireAdmin, runBackground, readOperationalBoard, alertService=createWeatherAlertService() } = {}) {
  startWeather({ dataDir, runBackground, readOperationalBoard }).catch((err) => console.warn("[weather] Start fehlgeschlagen:", err.message));
  const router = express.Router();
  const route = fn => (req,res,next)=>Promise.resolve(fn(req,res)).catch(next);

  // GET /api/weather/status – Stand, Fehler, Endpunkte, Konfigurationsdatei
  router.get("/status", route(async (_req, res) => res.json({ ok: true, ...await getWeatherStatus() })));

  // GET /api/weather/warnings – Gemeinden mit Warnungen (GeoJSON)
  router.get("/warnings", route(async (_req, res) => res.json(await getWarningsGeoJSON())));

  // GET /api/weather/grid – Rasterwerte (Niederschlag, Böen, Temperatur …)
  router.get("/grid", route(async (_req, res) => {
    const g = await getWeatherGrid();
    if (!g) return res.status(503).json({ ok: false, error: "weather_not_ready" });
    return res.json(g);
  }));

  // GET /api/weather/at?lat=&lon= – Werte am Punkt (z. B. Einsatzstelle)
  router.get("/at", route(async (req, res) => {
    const lat = Number(req.query.lat), lon = Number(req.query.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      return res.status(400).json({ ok: false, error: "coords_invalid" });
    }
    const r = await getWeatherAt(lat, lon);
    if (!r) return res.status(503).json({ ok: false, error: "weather_not_ready" });
    return res.json({ ok: true, ...r });
  }));

  // GET /api/weather/alerts – Wetter: Warnungen für Hinweis/Ton im Stab (Board, Aufgabenboard)
  router.get("/alerts", route(async (req, res) => {
    res.set("Cache-Control","private, no-store");
    return res.json({ok:true,...await alertService.list(operationalActorId(req.user?.id))});
  }));
  for (const [action,read] of [["read",true],["sound",false]]) {
    router.post("/alerts/"+action,express.json({limit:"100kb"}),route(async(req,res)=>{
      const revisions=await alertService.mark(operationalActorId(req.user?.id),req.body?.revisions,{read});
      return res.json({ok:true,revisions});
    }));
  }

  // GET /api/weather/stations – Wetter: Messstationen (TAWES) als GeoJSON
  router.get("/stations", route(async (_req, res) => res.json(await getStationsGeoJSON())));

  // GET /api/weather/summary – Zusammenfassung (auch Text für die KI)
  router.get("/summary", route(async (_req, res) => res.json(await getWeatherSummary())));

  // POST /api/weather/refresh – sofort neu laden (Admin)
  const admin = typeof requireAdmin === "function"
    ? requireAdmin
    : (_req, res) => res.status(403).json({ ok: false, error: "admin_required" });
  router.post("/refresh", admin, async (_req, res) => {
    try { res.json({ ok: true, ...(await refreshWeatherNow()) }); }
    catch (err) { res.status(err.status || 500).json({ ok: false, error: err.message }); }
  });

  // Wetter-Gebiet (Admin-Panel → Karte & Geodaten): GET Stand + Gemeindeliste, PUT speichern
  router.get("/admin/area", admin, async (_req, res) => {
    try { res.json({ ok: true, ...(await getAreaAdmin()) }); }
    catch (err) { res.status(err.status || 500).json({ ok: false, error: err.message }); }
  });
  router.put("/admin/area", admin, express.json({ limit: "256kb" }), async (req, res) => {
    try {
      const area = await saveAreaAdmin(req.body || {},{actor:req.user?.id});
      refreshWeatherNow().catch((err) => console.warn("[weather] Abruf nach Gebietsänderung:", err.message));
      res.json({ ok: true, area });
    } catch (err) {
      res.status(err.status || 500).json({ ok: false, error: err.message });
    }
  });

  // Wetter: Rohdaten einer Stationsquelle (z. B. ?source=ktn-niederschlag) zur Kontrolle der Feldzuordnung (Admin)
  router.get("/admin/stations-raw", admin, async (req, res) => {
    try { res.json({ ok: true, ...(await rawStationSource(await getWeatherConfig(), String(req.query.source || "ktn-niederschlag"))) }); }
    catch (err) { res.status(err.status || 502).json({ ok: false, error: err.message }); }
  });

  // Wetter-Einstellungen (Admin-Panel → Karte & Geodaten): GET gültige/eigene/Standardwerte, PUT Änderungen
  router.get("/admin/settings", admin, async (_req, res) => {
    try { res.json({ ok: true, ...await getSettingsAdmin() }); }
    catch (err) { res.status(err.status || 500).json({ ok: false, error: err.message }); }
  });
  router.put("/admin/settings", admin, express.json({ limit: "64kb" }), async (req, res) => {
    try {
      const out = await saveSettingsAdmin(req.body?.changes,req.user?.id);
      refreshWeatherNow().catch((err) => console.warn("[weather] Abruf nach Einstellungsänderung:", err.message));
      res.json({ ok: true, ...out });
    } catch (err) {
      res.status(err.status || 500).json({ ok: false, error: err.message });
    }
  });

  return router;
}
