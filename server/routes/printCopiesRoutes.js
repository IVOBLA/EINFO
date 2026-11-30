// server/routes/printCopiesRoutes.js
// Adminpanel: Druckanzahl für den Protokolldruck (automatisch je Empfänger oder fix).
import express from "express";
import { User_requireAdmin } from "../User_auth.mjs";
import { createPrintCopiesStore, PRINT_COPIES_MAX, PRINT_COPIES_MIN } from "../utils/printCopiesConfig.mjs";

export function createAdminPrintCopiesRoutes({ confDir }) {
  const store = createPrintCopiesStore({ confDir });
  const router = express.Router();
  router.use(User_requireAdmin);
  const state = async () => ({ ok: true, config: await store.load(), limits: { min: PRINT_COPIES_MIN, max: PRINT_COPIES_MAX } });

  router.get("/", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    res.json(await state());
  });

  router.put("/", express.json(), async (req, res) => {
    try {
      await store.save(req.body || {});
      res.json(await state());
    } catch (e) {
      res.status(500).json({ ok: false, error: e?.message || "Speichern fehlgeschlagen" });
    }
  });

  return router;
}
