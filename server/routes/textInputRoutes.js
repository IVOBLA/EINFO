// server/routes/textInputRoutes.js
//
// Texteingabe-Hilfen für Freitextfelder (Protokoll "Information/Auftrag"):
//   - Wortvorschläge aus einer österreichischen Wortliste (Leipzig Corpora Collection, deu-at)
//   - Rechtschreibprüfung des Browsers (spellcheck + lang am Textfeld)
// Beides ist im Adminpanel ein-/ausschaltbar (conf/textinput.json).
//
// Die Wortliste (conf/wordlist_de-AT.txt) wird mit script/build_wordlist.mjs erzeugt. Fehlt sie,
// sind Wortvorschläge einfach nicht aktiv – alles andere funktioniert normal.
//
//   GET /api/textinput/config      – alle eingeloggten Benutzer (Schalter + Version der Wortliste)
//   GET /api/textinput/wordlist    – alle eingeloggten Benutzer (Textdatei, ein Wort je Zeile)
//   GET /api/admin/textinput       – Admin: Konfiguration + Status der Wortliste
//   PUT /api/admin/textinput       – Admin: Konfiguration speichern

import express from "express";
import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import { User_requireAdmin } from "../User_auth.mjs";

export const WORDLIST_FILE = "wordlist_de-AT.txt";

export const DEFAULT_TEXTINPUT_CONFIG = Object.freeze({
  version: 1,
  wordlist: { enabled: true },                 // wirkt nur, wenn die Wortliste vorhanden ist
  spellcheck: { enabled: true, lang: "de-AT" }, // Rechtschreibprüfung des Browsers
});

export function sanitizeTextInputConfig(input) {
  const src = input && typeof input === "object" ? input : {};
  const w = src.wordlist && typeof src.wordlist === "object" ? src.wordlist : {};
  const s = src.spellcheck && typeof src.spellcheck === "object" ? src.spellcheck : {};
  const lang = typeof s.lang === "string" ? s.lang.trim() : "";
  return {
    version: 1,
    wordlist: { enabled: w.enabled !== false },
    spellcheck: {
      enabled: s.enabled !== false,
      lang: /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(lang) ? lang : DEFAULT_TEXTINPUT_CONFIG.spellcheck.lang,
    },
  };
}

export function createTextInputService({ confDir }) {
  const CONFIG_FILE = path.join(confDir, "textinput.json");
  const LIST_FILE = path.join(confDir, WORDLIST_FILE);
  let config = sanitizeTextInputConfig(DEFAULT_TEXTINPUT_CONFIG);
  let listInfo = null; // { mtimeMs, size, words, source, version }

  async function loadConfig() {
    try { config = sanitizeTextInputConfig(JSON.parse(await fsp.readFile(CONFIG_FILE, "utf8"))); }
    catch { config = sanitizeTextInputConfig(DEFAULT_TEXTINPUT_CONFIG); }
    return config;
  }

  async function saveConfig(input) {
    const next = sanitizeTextInputConfig(input);
    await fsp.mkdir(confDir, { recursive: true });
    const tmp = `${CONFIG_FILE}.tmp-${process.pid}`;
    await fsp.writeFile(tmp, JSON.stringify(next, null, 2), "utf8");
    await fsp.rename(tmp, CONFIG_FILE);
    config = next;
    return config;
  }

  /** Infos zur Wortliste; neu eingelesen nur, wenn sich die Datei geändert hat */
  async function wordlistInfo() {
    let st;
    try { st = await fsp.stat(LIST_FILE); } catch { listInfo = null; return null; }
    if (listInfo && listInfo.mtimeMs === st.mtimeMs && listInfo.size === st.size) return listInfo;
    const text = await fsp.readFile(LIST_FILE, "utf8");
    let words = 0, source = "";
    for (const line of text.split("\n")) {
      if (line.startsWith("#")) { if (!source && /quelle/i.test(line)) source = line.replace(/^#\s*/, ""); continue; }
      if (line.trim()) words++;
    }
    listInfo = { mtimeMs: st.mtimeMs, size: st.size, words, source, version: `${Math.round(st.mtimeMs)}-${st.size}` };
    return listInfo;
  }

  return { loadConfig, saveConfig, getConfig: () => config, wordlistInfo, listFile: LIST_FILE };
}

export function createTextInputRoutes({ service }) {
  const router = express.Router();

  router.get("/config", async (_req, res) => {
    const cfg = service.getConfig();
    const info = cfg.wordlist.enabled ? await service.wordlistInfo().catch(() => null) : null;
    res.set("Cache-Control", "no-store");
    res.json({
      ok: true,
      wordlist: !!info && info.words > 0,
      wordlistVersion: info?.version || null,
      spellcheck: cfg.spellcheck.enabled,
      lang: cfg.spellcheck.lang,
    });
  });

  // Die Wortliste ändert sich praktisch nie: mit ?v=<Version> darf der Browser sie dauerhaft
  // zwischenspeichern (eine Übertragung je Arbeitsplatz, komprimiert durch die compression-Middleware).
  router.get("/wordlist", async (req, res) => {
    if (!service.getConfig().wordlist.enabled) return res.status(404).json({ ok: false, error: "Wortvorschläge deaktiviert" });
    const info = await service.wordlistInfo().catch(() => null);
    if (!info) return res.status(404).json({ ok: false, error: "Wortliste nicht vorhanden" });
    const etag = `"wl-${info.version}"`;
    res.set("ETag", etag);
    res.set("Cache-Control", req.query.v === info.version ? "private, max-age=31536000, immutable" : "private, no-cache");
    if (req.headers["if-none-match"] === etag) return res.status(304).end();
    res.type("text/plain; charset=utf-8");
    fs.createReadStream(service.listFile).on("error", () => res.destroy()).pipe(res);
  });

  return router;
}

export function createAdminTextInputRoutes({ service }) {
  const router = express.Router();
  router.use(User_requireAdmin);
  router.use(express.json({ limit: "20kb" }));

  const state = async () => {
    const info = await service.wordlistInfo().catch(() => null);
    return {
      ok: true,
      config: service.getConfig(),
      wordlist: info ? { present: true, words: info.words, bytes: info.size, source: info.source, updatedAt: new Date(info.mtimeMs).toISOString() }
        : { present: false },
    };
  };

  router.get("/", async (_req, res) => { res.set("Cache-Control", "no-store"); res.json(await state()); });

  router.put("/", async (req, res) => {
    try { await service.saveConfig(req.body); res.json(await state()); }
    catch (e) { res.status(500).json({ ok: false, error: e?.message || "Speichern fehlgeschlagen" }); }
  });

  return router;
}
