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

const VALID_MODES = ["online-first", "offline-only"];

export default function createAdminAssetProxyRoutes() {
  const router = Router();
  router.use(User_requireAdmin);

  // GET /api/admin/assetproxy/config
  router.get("/config", async (_req, res) => {
    try {
      const config = await loadAssetProxyConfig();
      res.json({ ok: true, config });
    } catch (err) {
      res.status(err?.status || 500).json({ ok: false, error: err.message });
    }
  });

  // POST /api/admin/assetproxy/config
  router.post("/config", async (req, res) => {
    try {
      const body = req.body || {};
      const update = {};

      if (body.mode !== undefined) {
        if (!VALID_MODES.includes(body.mode))
          return res.status(400).json({ ok: false, error: 'mode muss "online-first" oder "offline-only" sein' });
        update.mode = body.mode;
      }

      if (body.urlOverrides !== undefined) {
        if (!body.urlOverrides || typeof body.urlOverrides !== "object" || Array.isArray(body.urlOverrides))
          return res.status(400).json({ ok: false, error: "urlOverrides muss ein Objekt sein" });
        for (const [host, val] of Object.entries(body.urlOverrides)) {
          if (!VALID_MODES.includes(val))
            return res.status(400).json({ ok: false, error: `Ungültiger Modus für ${host}: ${val}` });
        }
        update.urlOverrides = body.urlOverrides;
      }

      if (body.lagekartUrl !== undefined) {
        update.lagekartUrl = String(body.lagekartUrl).trim();
      }

      const saved = await saveAssetProxyConfig(update, req.user?.id);
      res.json({ ok: true, config: saved });
    } catch (err) {
      res.status(err?.status || 500).json({ ok: false, error: err.message });
    }
  });

  return router;
}
