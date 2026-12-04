// server/routes/printCopiesRoutes.js
// Adminpanel: Druckanzahl für den Protokolldruck (automatisch je Empfänger oder fix).
import express from "express";
import { User_requireAdmin } from "../User_auth.mjs";
import { createPrintCopiesStore, PRINT_COPIES_MAX, PRINT_COPIES_MIN } from "../utils/printCopiesConfig.mjs";

export function createAdminPrintCopiesRoutes({ store=createPrintCopiesStore(), requireAdmin=User_requireAdmin }={}) {
  const router = express.Router();
  router.use(requireAdmin);
  const state = async () => ({ ok: true, config: await store.load(), limits: { min: PRINT_COPIES_MIN, max: PRINT_COPIES_MAX } });

  function report(res,e){
    const status=e?.code==="EINFO_DATABASE_UNAVAILABLE"||e?.status===503?503:[400,401].includes(e?.status)?e.status:500;
    return res.status(status).json({ok:false,error:status===503?"Druckanzahl-Konfiguration nicht verfügbar":status===500?"Interner Fehler":e.message});
  }
  router.get("/", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    try {res.json(await state());} catch(e){report(res,e);}
  });

  router.put("/", express.json(), async (req, res) => {
    try {
      const config=await store.save(req.body || {},req.user?.id);
      res.json({ok:true,config,limits:{min:PRINT_COPIES_MIN,max:PRINT_COPIES_MAX}});
    } catch (e) {
      report(res,e);
    }
  });

  return router;
}
