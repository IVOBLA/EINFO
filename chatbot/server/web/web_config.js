// chatbot/server/web/web_config.js
// Konfiguration der Websuche für den Chat (NICHT für die Simulation).
//
// Datei: server/data/conf/web_sources.json
//   - liegt in conf/ -> wird von "Initialsetup" NICHT gelöscht
//   - wird beim ersten Zugriff mit Standardwerten angelegt
//   - Änderungen werden ohne Neustart übernommen (mtime-Check)

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { CONFIG } from "../config.js";
import { logError, logInfo } from "../logger.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveConfPath() {
  const dataDir = process.env.EINFO_DATA_DIR
    ? process.env.EINFO_DATA_DIR
    : path.resolve(__dirname, "..", CONFIG.dataDir);
  return path.join(dataDir, "conf", "web_sources.json");
}

/**
 * Standardkonfiguration.
 * sources: vorrangige Quellen. Sie werden VOR der allgemeinen Websuche abgefragt,
 * wenn eines ihrer Stichwörter in der Frage vorkommt.
 *   type "site"  -> Websuche eingeschränkt auf domain (site:domain ...)
 *   type "fetch" -> feste URL wird direkt geladen
 *   zeitgebunden: true -> Inhalt wird NIE ins RAG übernommen (z.B. Wetter, Pegel)
 * HINWEIS: Domains/URLs vor dem Einsatz prüfen und an den Bezirk anpassen.
 */
export const DEFAULT_WEB_CONFIG = {
  enabled: false,
  provider: "ollama",              // "ollama" (Ollama Web Search API) | "searxng"
  ollamaApiKey: "",                // alternativ ENV OLLAMA_API_KEY
  searxngUrl: "http://127.0.0.1:8888",
  decision: "llm",                 // "llm" = Modell entscheidet per Tool-Call | "always" | "sources_only"
  searchRegion: "Kärnten",         // wird an Suchen in vorrangigen Quellen angehängt (statt der Frage)
  maxResults: 5,
  maxFetchChars: 6000,
  maxContextChars: 5000,
  timeoutMs: 8000,
  geocoding: {
    nominatimEnabled: true,        // Fallback-Geocoding über OSM Nominatim (nur online)
    nominatimUrl: "https://nominatim.openstreetmap.org/search",
    countryCodes: "at",
    userAgent: "ESAS-EINFO/1.0 (BFKDO Feldkirchen)"
  },
  zeitgebundenKeywords: [
    "wetter", "unwetter", "prognose", "vorhersage", "niederschlag", "regen", "schnee",
    "pegel", "abfluss", "durchfluss", "hochwasserwarnung", "warnung", "warnstufe",
    "aktuell", "heute", "morgen", "gestern", "jetzt", "live", "stau", "sperre",
    "verkehrslage", "stromausfall", "störung"
  ],
  // Positivliste für Suchbegriffe an externe Dienste (Datenschutz):
  // Ein Suchbegriff besteht NUR aus Wörtern dieser beiden Listen. Alles andere
  // (Namen, Einrichtungen, Adressen, Einsatzdetails) wird verworfen. Enthält der
  // Begriff danach kein Themenwort, wird gar nicht gesucht.
  allowedQueryTerms: [
    "wetter", "unwetter", "warnung", "warnungen", "prognose", "vorhersage", "niederschlag", "regen",
    "schnee", "sturm", "gewitter", "hagel", "hitze", "frost", "glatteis", "wind",
    "pegel", "wasserstand", "hochwasser", "abfluss", "durchfluss", "lawine", "lawinenwarnung", "mure",
    "verkehr", "verkehrslage", "straßensperre", "sperre", "stau", "umleitung", "zugverkehr",
    "stromausfall", "störung", "netzstörung", "trinkwasser",
    "bezirkshauptmannschaft", "gemeindeamt", "landesregierung", "landeswarnzentrale", "katastrophenschutz",
    "krisenmanagement", "feuerwehr", "landesfeuerwehrverband", "rotes", "kreuz", "polizei", "bundesheer",
    "krankenhaus", "apotheke", "notdienst", "telefonnummer", "kontakt", "öffnungszeiten",
    "baufirma", "erdbau", "bagger", "kran", "tieflader", "notstrom", "notstromaggregat", "aggregat",
    "sandsäcke", "pumpe", "pumpen", "verleih", "gesetz", "verordnung", "richtlinie"
  ],
  allowedPlaces: [
    "kärnten", "österreich", "bezirk", "feldkirchen", "albeck", "glanegg", "gnesau", "himmelberg",
    "ossiach", "reichenau", "st", "urban", "steindorf", "steuerberg", "klagenfurt", "villach", "veit",
    "tiebel", "glan", "gurk", "drau", "ossiacher", "see", "gerlitzen", "turracher", "höhe"
  ],
  sources: [
    {
      id: "land-kaernten",
      name: "Land Kärnten",
      enabled: true,
      priority: 10,
      type: "site",
      domain: "ktn.gv.at",
      keywords: ["katastrophenschutz", "krisenmanagement", "land kärnten", "bezirkshauptmannschaft", "verordnung", "gesetz"],
      zeitgebunden: false
    },
    {
      id: "hydrographie-kaernten",
      name: "Hydrographischer Dienst Kärnten",
      enabled: true,
      priority: 20,
      type: "site",
      domain: "hydrographie.ktn.gv.at",
      keywords: ["pegel", "hochwasser", "abfluss", "wasserstand", "tiebel", "gurk", "glan"],
      zeitgebunden: true
    },
    {
      id: "geosphere",
      name: "GeoSphere Austria (Wetter/Warnungen)",
      enabled: true,
      priority: 30,
      type: "site",
      domain: "geosphere.at",
      keywords: ["wetter", "unwetter", "warnung", "niederschlag", "sturm", "gewitter", "schnee"],
      zeitgebunden: true
    }
  ]
};

let cached = null;
let cachedMtime = 0;

function mergeConfig(parsed) {
  return {
    ...DEFAULT_WEB_CONFIG,
    ...parsed,
    geocoding: { ...DEFAULT_WEB_CONFIG.geocoding, ...(parsed?.geocoding || {}) },
    sources: Array.isArray(parsed?.sources) ? parsed.sources : DEFAULT_WEB_CONFIG.sources,
    zeitgebundenKeywords: Array.isArray(parsed?.zeitgebundenKeywords)
      ? parsed.zeitgebundenKeywords
      : DEFAULT_WEB_CONFIG.zeitgebundenKeywords,
    allowedQueryTerms: Array.isArray(parsed?.allowedQueryTerms)
      ? parsed.allowedQueryTerms
      : DEFAULT_WEB_CONFIG.allowedQueryTerms,
    allowedPlaces: Array.isArray(parsed?.allowedPlaces)
      ? parsed.allowedPlaces
      : DEFAULT_WEB_CONFIG.allowedPlaces
  };
}

/**
 * Liefert die aktuelle Web-Konfiguration (synchron, gecacht).
 * ENV WEB_SEARCH_ENABLED=0 schaltet die Websuche immer ab (Not-Aus).
 */
export function getWebConfig() {
  const confPath = resolveConfPath();
  try {
    if (!fs.existsSync(confPath)) {
      fs.mkdirSync(path.dirname(confPath), { recursive: true });
      fs.writeFileSync(confPath, JSON.stringify(DEFAULT_WEB_CONFIG, null, 2), "utf8");
      logInfo("Web-Konfiguration angelegt", { file: confPath });
    }
    const stat = fs.statSync(confPath);
    if (!cached || stat.mtimeMs !== cachedMtime) {
      cached = mergeConfig(JSON.parse(fs.readFileSync(confPath, "utf8")));
      cachedMtime = stat.mtimeMs;
    }
  } catch (err) {
    logError("Web-Konfiguration nicht lesbar - Websuche deaktiviert", { file: confPath, error: String(err) });
    cached = { ...DEFAULT_WEB_CONFIG, enabled: false };
  }

  const envSwitch = process.env.WEB_SEARCH_ENABLED;
  const enabled = envSwitch === "0" || envSwitch === "false" ? false : !!cached.enabled;
  const apiKey = cached.ollamaApiKey || process.env.OLLAMA_API_KEY || "";
  return { ...cached, enabled, ollamaApiKey: apiKey };
}

/**
 * Prüft, ob ein Text zeitgebundene Information enthält (Wetter, Pegel, "heute" ...).
 */
export function isZeitgebunden(text, cfg = getWebConfig()) {
  const t = String(text || "").toLowerCase();
  return cfg.zeitgebundenKeywords.some((kw) => t.includes(String(kw).toLowerCase()));
}
