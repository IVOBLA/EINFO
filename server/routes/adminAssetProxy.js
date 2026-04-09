/**
 * Admin Asset Proxy Config Routes
 * Ermöglicht Lesen/Schreiben der Asset-Proxy-Einstellungen ohne Serverneustart.
 * Nur für Benutzer mit Admin-Rolle zugänglich.
 */
import { Router } from "express";
import { User_requireAdmin } from "../User_auth.mjs";
import {
  loadAssetProxyConfig,
  saveAssetProxyConfig,
} from "../services/assetProxyConfigStore.js";

export default function createAdminAssetProxyRoutes() {
  const router = Router();
  router.use(User_requireAdmin);

  // GET /api/admin/assetproxy/config
  router.get("/config", async (_req, res) => {
    try {
      const config = await loadAssetProxyConfig();
      res.json({ ok: true, config });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // POST /api/admin/assetproxy/config
  router.post("/config", async (req, res) => {
    try {
      const body = req.body || {};
      const update = {};

      if (body.mode !== undefined) {
        if (!["online-first", "offline-only"].includes(body.mode)) {
          return res.status(400).json({
            ok: false,
            error: 'mode muss "online-first" oder "offline-only" sein',
          });
        }
        update.mode = body.mode;
      }

      const saved = await saveAssetProxyConfig(update);
      res.json({ ok: true, config: saved });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  return router;
}
