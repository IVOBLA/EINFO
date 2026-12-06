import { Router } from "express";
import { getMailConfig, isMailConfigured, sendMail } from "../utils/mailClient.mjs";
import { User_requireAdmin } from "../User_auth.mjs";

// Technical system mail relay (SMTP from the admin mail configuration).
// Staff mail goes through the per-role mailboxes (/api/mailbox). This raw
// relay is therefore Admin-only, always uses the configured sender and does
// not accept caller-defined headers: no sender spoofing or header injection
// through the system account, and no SMTP error details towards the client.
export default function createMailRouter({
  requireAdmin = User_requireAdmin,
  configured = isMailConfigured,
  send = sendMail,
  readConfig = getMailConfig,
  logger = console,
} = {}) {
  const router = Router();

  router.get("/status", async (_req, res) => {
    try {
      const cfg = await readConfig();
      const ok = Boolean(cfg.host && cfg.port && cfg.from);
      res.status(ok ? 200 : 503).json({
        ok,
        configured: ok,
        from: ok ? cfg.from : null,
        secure: cfg.secure,
        starttls: cfg.starttls,
      });
    } catch {
      res.status(503).json({ok:false,configured:false,error:"mail_config_unavailable"});
    }
  });

  router.post("/send", requireAdmin, async (req, res) => {
    try {
      if (!(await configured())) return res.status(503).json({ok:false,error:"mail_not_configured"});
    } catch {
      return res.status(503).json({ok:false,error:"mail_config_unavailable"});
    }

    const { to, cc, bcc, subject, text, html, replyTo } = req.body || {};

    if (!subject || typeof subject !== "string") {
      res.status(400).json({ ok: false, error: "mail_missing_subject" });
      return;
    }
    if (!text && !html) {
      res.status(400).json({ ok: false, error: "mail_missing_content" });
      return;
    }
    if (!to && !cc && !bcc) {
      res.status(400).json({ ok: false, error: "mail_missing_recipient" });
      return;
    }

    try {
      // Sender is always the configured system address (cfg.from).
      const result = await send({ to, cc, bcc, subject, text, html, replyTo });
      res.status(200).json({ ok: true, messageId: result.messageId, accepted: result.accepted, rejected: result.rejected });
    } catch (err) {
      // Log only the error class/status; never recipients, content or raw SMTP replies.
      logger.error("[mail] send failed:", err?.code || err?.name || "Error");
      res.status(err?.status===503?503:500).json({ ok: false, error: "mail_send_failed" });
    }
  });

  return router;
}
