// Textbausteine: Config ist die einzige Datenquelle; keine Laufzeitdatei.
import express from "express";
import { User_requireAdmin } from "../User_auth.mjs";
import { createConfigModuleStore } from "../services/configModuleStore.mjs";

const MAX_ENTRIES = 2000;
const MAX_KURZ = 40;
const MAX_TEXT = 2000;
const invalid = message => Object.assign(new Error(message), {status:400});

export function validateThesaurus(input) {
  const list = Array.isArray(input) ? input : input?.entries;
  if (!Array.isArray(list) || list.length > MAX_ENTRIES) throw invalid("Maximal 2000 Textbausteine zulässig.");
  const seen = new Set();
  const entries = list.map((e, i) => {
    const kurz = typeof e?.kurz === "string" ? e.kurz.trim() : "";
    const text = typeof e?.text === "string" ? e.text.trim() : "";
    if (!kurz || !text || kurz.length > MAX_KURZ || text.length > MAX_TEXT || kurz.includes("\0") || text.includes("\0"))
      throw invalid("Ungültiger Textbaustein in Zeile "+(i+1)+" (Kürzel 1–40, Text 1–2000 Zeichen).");
    const key = kurz.toLowerCase()+"\0"+text;
    if (seen.has(key)) throw invalid("Doppelter Textbaustein in Zeile "+(i+1)+".");
    seen.add(key);
    return {kurz,text};
  });
  return {entries};
}

export default function createThesaurusRouter({store=createConfigModuleStore("thesaurus"),requireAdmin=User_requireAdmin,onChanged=()=>{}}={}) {
  const router=express.Router();
  const report=(res,err)=>res.status(err.status===400?400:err.status===401?401:503).json({
    error:err.status===400||err.status===401?err.message:"Textbausteine in der Config-Datenbank nicht verfügbar"
  });
  router.get("/",async (_req,res)=>{
    res.set("Cache-Control","no-store");
    try { res.json(validateThesaurus(await store.get())); }
    catch(err){ report(res,err.status===400?new Error("Ungültiger Datenbankbestand"):err); }
  });
  router.put("/",requireAdmin,async(req,res)=>{
    try {
      const next=validateThesaurus(req.body);
      const result=await store.update(()=>next,req.user?.id);
      onChanged();
      res.json(result);
    }catch(err){report(res,err);}
  });
  return router;
}
