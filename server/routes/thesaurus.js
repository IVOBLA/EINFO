// server/routes/thesaurus.js
//
// Thesaurus / Textbausteine fuer die Texteingabe (Kuerzel -> Langtext).
// GET  /api/thesaurus  – alle eingeloggten User
// PUT  /api/thesaurus  – nur Admin

import express from "express";
import fsPromises from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import { User_requireAdmin } from "../User_auth.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const router = express.Router();
const THESAURUS_FILE = path.resolve(__dirname, "../data/conf/thesaurus.json");

const MAX_ENTRIES = 2000;
const MAX_KURZ = 40;
const MAX_TEXT = 2000;

// Beispielbestand – im Adminbetrieb beliebig anpassbar (thesaurus.json bzw. PUT)
const DEFAULT_ENTRIES = [
  { kurz: "TLF", text: "Tanklöschfahrzeug" },
  { kurz: "KLF", text: "Kleinlöschfahrzeug" },
  { kurz: "LF", text: "Löschfahrzeug" },
  { kurz: "RLF", text: "Rüstlöschfahrzeug" },
  { kurz: "KDOF", text: "Kommandofahrzeug" },
  { kurz: "MTF", text: "Mannschaftstransportfahrzeug" },
  { kurz: "WLF", text: "Wechselladefahrzeug" },
  { kurz: "DLK", text: "Drehleiter" },
  { kurz: "FF", text: "Freiwillige Feuerwehr" },
  { kurz: "BFKDO", text: "Bezirksfeuerwehrkommando" },
  { kurz: "BH", text: "Bezirkshauptmannschaft" },
  { kurz: "SKKM", text: "Staatliches Krisen- und Katastrophenschutzmanagement" },
  { kurz: "LtStb", text: "Leiter Stab" },
  { kurz: "EL", text: "Einsatzleiter" },
  { kurz: "EA", text: "Einsatzabschnitt" },
  { kurz: "HQ100", text: "hundertjährliches Hochwasser (HQ100)" },
  { kurz: "lageun", text: "Lage unverändert, keine besonderen Vorkommnisse." },
  { kurz: "rueck", text: "Um Rückmeldung an den Stab wird ersucht." },
];

function sanitizeEntries(input) {
  const list = Array.isArray(input) ? input : Array.isArray(input?.entries) ? input.entries : [];
  const seen = new Set();
  const out = [];
  for (const e of list) {
    const kurz = typeof e?.kurz === "string" ? e.kurz.trim().slice(0, MAX_KURZ) : "";
    const text = typeof e?.text === "string" ? e.text.trim().slice(0, MAX_TEXT) : "";
    if (!kurz || !text) continue;
    const key = `${kurz.toLowerCase()}\u0000${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kurz, text });
    if (out.length >= MAX_ENTRIES) break;
  }
  return out;
}

async function loadOrDefault() {
  try {
    const raw = await fsPromises.readFile(THESAURUS_FILE, "utf8");
    return { entries: sanitizeEntries(JSON.parse(raw)) };
  } catch {
    const data = { entries: DEFAULT_ENTRIES };
    try {
      await fsPromises.mkdir(path.dirname(THESAURUS_FILE), { recursive: true });
      await fsPromises.writeFile(THESAURUS_FILE, JSON.stringify(data, null, 2), "utf8");
    } catch (err) {
      console.error("Thesaurus: Default konnte nicht geschrieben werden:", err);
    }
    return data;
  }
}

router.get("/", async (_req, res) => {
  try {
    res.json(await loadOrDefault());
  } catch (err) {
    console.error("Fehler beim Laden des Thesaurus:", err);
    res.status(500).json({ error: "Interner Fehler" });
  }
});

router.put("/", User_requireAdmin, async (req, res) => {
  try {
    const data = { entries: sanitizeEntries(req.body) };
    await fsPromises.mkdir(path.dirname(THESAURUS_FILE), { recursive: true });
    await fsPromises.writeFile(THESAURUS_FILE, JSON.stringify(data, null, 2), "utf8");
    res.json(data);
  } catch (err) {
    console.error("Fehler beim Speichern des Thesaurus:", err);
    res.status(500).json({ error: "Interner Fehler" });
  }
});

export default router;
