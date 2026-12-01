// server/routes/hydroRoutes.js
// GeoJSON-API für Einzugsgebiete (Lagekarte-Layer, beliebige Kartendarstellung).
// Eingebunden in server.js hinter User_requireAuth.
import express from "express";
import {
  initHydro, parseBbox, parseLonLat, hydroAvailable,
  basinsInBbox, catchmentAtPoint, upstreamOfBasin, hydroStatus, hydroDiagnose,
  searchWaters, basinsOfWater, catchmentOfWater,
} from "../services/hydroCatchments.js";

export default function createHydroRoutes({ dataDir } = {}) {
  initHydro(dataDir);
  const router = express.Router();

  // GET /api/hydro/status – VOR dem 503-Filter, damit die Diagnose auch ohne Daten erreichbar ist
  router.get("/status", async (_req, res) => {
    const diag = await hydroDiagnose();
    if (!diag.table) return res.json({ ok: false, diag });
    try { return res.json({ ok: true, diag, data: await hydroStatus() }); }
    catch { return res.json({ ok: false, diag, error: "hydro_status_failed" }); }
  });

  // Alle weiteren Routen: 503, wenn Hydro-Tabellen fehlen oder PostGIS nicht erreichbar ist
  router.use(async (_req, res, next) => {
    try {
      if (!(await hydroAvailable())) return res.status(503).json({ ok: false, error: "hydro_data_missing" });
      return next();
    } catch {
      return res.status(503).json({ ok: false, error: "postgis_unavailable" });
    }
  });

  // GET /api/hydro/waters?q=Tie[&limit=20] -> [{ water_name, basin_count, area_km2, bbox }]
  router.get("/waters", async (req, res) => {
    const q = String(req.query.q || "").trim();
    if (q.length < 2 || q.length > 100) return res.status(400).json({ ok: false, error: "q_invalid" });
    try { res.json({ ok: true, data: await searchWaters(q, { limit: req.query.limit }) }); }
    catch { res.status(500).json({ ok: false, error: "hydro_waters_failed" }); }
  });

  // Gewässer per ?key= (aus /waters) oder ?name= (exakt; bei Gleichnamigen das größte)
  function waterArgs(req) {
    const key = String(req.query.key || "").trim();
    const name = String(req.query.name || "").trim();
    if ((!key && !name) || key.length > 300 || name.length > 200) return null;
    return key ? { key } : { name };
  }

  // GET /api/hydro/waters/basins?key=|name= -> FeatureCollection der Teilgebiete am Gewässer selbst
  router.get("/waters/basins", async (req, res) => {
    const args = waterArgs(req);
    if (!args) return res.status(400).json({ ok: false, error: "water_invalid" });
    try {
      const fc = await basinsOfWater(args);
      if (!fc) return res.status(404).json({ ok: false, error: "water_unknown" });
      return res.json(fc);
    } catch {
      return res.status(500).json({ ok: false, error: "hydro_water_basins_failed" });
    }
  });

  // GET /api/hydro/waters/catchment?key=|name= -> Feature: gesamtes Einzugsgebiet an der Mündung
  router.get("/waters/catchment", async (req, res) => {
    const args = waterArgs(req);
    if (!args) return res.status(400).json({ ok: false, error: "water_invalid" });
    try {
      const r = await catchmentOfWater(args);
      if (!r) return res.status(404).json({ ok: false, error: "water_unknown" });
      const { geometry, ...props } = r;
      return res.json({ type: "Feature", geometry, properties: { ...props, kind: "water_catchment" } });
    } catch {
      return res.status(500).json({ ok: false, error: "hydro_water_catchment_failed" });
    }
  });

  // GET /api/hydro/basins?bbox=west,south,east,north[&limit=500] -> FeatureCollection
  router.get("/basins", async (req, res) => {
    const bbox = parseBbox(req.query.bbox);
    if (!bbox) return res.status(400).json({ ok: false, error: "bbox_invalid" });
    // Schutz vor sehr großen Ausschnitten (Kärnten ≈ 2.6° x 0.8°)
    if ((bbox[2] - bbox[0]) * (bbox[3] - bbox[1]) > 4) {
      return res.status(400).json({ ok: false, error: "bbox_too_large" });
    }
    try { res.json(await basinsInBbox(bbox, { limit: req.query.limit })); }
    catch { res.status(500).json({ ok: false, error: "hydro_basins_failed" }); }
  });

  // GET /api/hydro/catchment?lon=..&lat=..[&geometry=0] -> Feature (gesamtes oberliegendes Gebiet)
  router.get("/catchment", async (req, res) => {
    const pt = parseLonLat(req.query.lon, req.query.lat);
    if (!pt) return res.status(400).json({ ok: false, error: "lonlat_invalid" });
    try {
      const r = await catchmentAtPoint(pt, { withGeometry: req.query.geometry !== "0" });
      if (!r.found) return res.status(404).json({ ok: false, error: r.reason });
      const { geometry, ...props } = r;
      return res.json({ type: "Feature", geometry: geometry || null, properties: { ...props, kind: "catchment" } });
    } catch {
      return res.status(500).json({ ok: false, error: "hydro_catchment_failed" });
    }
  });

  // GET /api/hydro/basins/:id/upstream -> Feature
  router.get("/basins/:id/upstream", async (req, res) => {
    try {
      const r = await upstreamOfBasin(req.params.id);
      if (!r) return res.status(404).json({ ok: false, error: "basin_unknown" });
      const { geometry, ...props } = r;
      return res.json({ type: "Feature", geometry, properties: { ...props, kind: "catchment" } });
    } catch {
      return res.status(500).json({ ok: false, error: "hydro_upstream_failed" });
    }
  });

  return router;
}
