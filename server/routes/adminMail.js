/**
 * Admin Mail Config Routes
 * Ermöglicht Lesen/Schreiben der SMTP-Konfiguration ohne Serverneustart.
 * Nur für Benutzer mit Admin-Rolle zugänglich.
 */
import { Router } from "express";
import { User_requireAdmin } from "../User_auth.mjs";
import {
  loadMailConfig,
  saveMailConfig,
  sanitizeMailConfigForFrontend,
} from "../services/mailConfigStore.js";
import { sendMail } from "../utils/mailClient.mjs";

export default function createAdminMailConfigRoutes() {
  const router = Router();
  router.use(User_requireAdmin);

  // GET /api/admin/mail/config
  router.get("/config", async (_req, res) => {
    try {
      const cfg = await loadMailConfig();
      res.json({ ok: true, config: sanitizeMailConfigForFrontend(cfg) });
    } catch (err) {
      res.status(err.status===503?503:err.status===400?400:err.status===401?401:500).json({ ok: false, error: err.message });
    }
  });

  // POST /api/admin/mail/config
  router.post("/config", async (req, res) => {
    try {
      const body = req.body || {};
      const allowed = [
        "host", "port", "secure", "starttls",
        "user", "pass", "from", "replyTo",
        "clientId", "timeoutMs", "rejectUnauthorized",
      ];
      const update = {};
      for (const key of allowed) {
        if (body[key] !== undefined) update[key] = body[key];
      }

      if (update.host !== undefined && typeof update.host !== "string") {
        return res.status(400).json({ ok: false, error: "host muss ein String sein" });
      }
      if (update.port !== undefined) {
        const p = Number(update.port);
        if (!Number.isFinite(p) || p < 1 || p > 65535) {
          return res.status(400).json({ ok: false, error: "port muss zwischen 1 und 65535 liegen" });
        }
      }

      const saved = await saveMailConfig(update,req.user?.id);
      res.json({ ok: true, config: sanitizeMailConfigForFrontend(saved) });
    } catch (err) {
      res.status(err.status===503?503:err.status===400?400:err.status===401?401:500).json({ ok: false, error: err.message });
    }
  });

  // POST /api/admin/mail/test
  // Sendet eine Test-Mail an die angegebene Adresse mit der aktuell gespeicherten Config
  router.post("/test", async (req, res) => {
    const { to } = req.body || {};
    if (!to || typeof to !== "string" || !to.includes("@")) {
      return res.status(400).json({ ok: false, error: "Gültige Empfänger-Adresse erforderlich" });
    }
    try {
      const result = await sendMail({
        to,
        subject: "EINFO – SMTP Verbindungstest",
        text: `Dies ist eine Test-Mail vom EINFO-System.\nZeitpunkt: ${new Date().toISOString()}`,
        html: `<p>Dies ist eine <strong>Test-Mail</strong> vom EINFO-System.</p><p>Zeitpunkt: ${new Date().toISOString()}</p>`,
      });
      res.json({ ok: true, messageId: result.messageId, accepted: result.accepted });
    } catch (err) {
      res.status(err.status===503?503:err.status===400?400:err.status===401?401:500).json({ ok: false, error: err.message });
    }
  });

  return router;
}
