/**
 * Pegel-Konfiguration.
 *  - Standardwerte: pegel.defaults.json (wird mit dem Code ausgeliefert/aktualisiert)
 *  - Eigene Werte:  server/data/conf/pegel.json (nicht in git) oder Pfad aus PEGEL_CONFIG_FILE
 * Eigene Werte überschreiben nur die angegebenen Schlüssel; Änderungen gelten ohne Neustart.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deepMerge } from "../weather/weatherConfig.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULTS_FILE = path.join(__dirname, "pegel.defaults.json");

let userFile = process.env.PEGEL_CONFIG_FILE || "";
let cached = null;
let cachedStamp = "";
let lastError = null;

export function initPegelConfig(dataDir) {
  if (!process.env.PEGEL_CONFIG_FILE && dataDir) userFile = path.join(dataDir, "conf", "pegel.json");
  cached = null;
}
export function pegelConfigFile() { return userFile; }
export function pegelConfigError() { return lastError; }

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
function strip(o) {
  if (!isObj(o)) return o;
  const out = {};
  for (const [k, v] of Object.entries(o)) if (!k.startsWith("_")) out[k] = isObj(v) ? strip(v) : v;
  return out;
}
const num = (v, def, min, max) => { const n = Number(v); return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : def; };
const str = (v, def = "") => (typeof v === "string" ? v.trim() : def);

/** Prüft und begrenzt die Werte, damit Tippfehler den Server nicht lahmlegen. */
export function normalizePegelConfig(raw, defaults) {
  const d = strip(defaults);
  const c = deepMerge(d, isObj(raw) ? raw : {});
  for (const [k, v] of Object.entries(d)) if (isObj(v) && !isObj(c[k])) c[k] = structuredClone(v);

  c.enabled = c.enabled !== false;
  c.attribution = str(c.attribution, d.attribution) || d.attribution;
  c.attributionUrl = /^https?:\/\//i.test(str(c.attributionUrl)) ? str(c.attributionUrl) : d.attributionUrl;
  c.http.timeoutMs = num(c.http.timeoutMs, d.http.timeoutMs, 1000, 120000);

  c.wfs.url = /^https?:\/\/\S+$/i.test(str(c.wfs.url)) ? str(c.wfs.url) : d.wfs.url;
  if (!isObj(c.wfs.params)) c.wfs.params = d.wfs.params;
  for (const [k, v] of Object.entries(c.wfs.params)) {
    if (v === null || v === "") delete c.wfs.params[k];
    else c.wfs.params[k] = String(v);
  }
  c.wfs.sourceCrs = /^(auto|EPSG:\d{4,5})$/i.test(str(c.wfs.sourceCrs)) ? str(c.wfs.sourceCrs) : "auto";
  c.wfs.refreshMinutes = num(c.wfs.refreshMinutes, d.wfs.refreshMinutes, 5, 1440);
  c.wfs.autoFallback = c.wfs.autoFallback !== false;

  for (const k of ["id", "name", "water", "time", "level", "flow", "class"]) c.fields[k] = str(c.fields[k]);
  if (!isObj(c.fields.candidates)) c.fields.candidates = d.fields.candidates;
  for (const [k, list] of Object.entries(c.fields.candidates)) {
    c.fields.candidates[k] = Array.isArray(list) ? list.map((x) => String(x).trim()).filter(Boolean) : (d.fields.candidates[k] || []);
  }

  c.classes.rules = (Array.isArray(c.classes.rules) ? c.classes.rules : d.classes.rules)
    .filter((r) => isObj(r) && str(String(r.match ?? "")))
    .map((r) => ({
      match: String(r.match).trim().toLowerCase(),
      label: str(r.label) || String(r.match),
      level: Math.round(num(r.level, 0, 0, 4)),
      color: /^#[0-9a-f]{3,8}$/i.test(str(r.color)) ? str(r.color) : null, // null = Farbe der Stufe
    }));
  c.classes.defaultColor = /^#[0-9a-f]{3,8}$/i.test(str(c.classes.defaultColor)) ? str(c.classes.defaultColor) : d.classes.defaultColor;
  const cols = Array.isArray(c.classes.colors) ? c.classes.colors : d.classes.colors;
  c.classes.colors = [0, 1, 2, 3, 4].map((i) => (/^#[0-9a-f]{3,8}$/i.test(str(cols[i])) ? str(cols[i]) : d.classes.colors[i]));

  c.area.useWeatherArea = c.area.useWeatherArea !== false;
  c.area.marginKm = num(c.area.marginKm, d.area.marginKm, 0, 100);
  const b = c.area.bbox;
  c.area.bbox = Array.isArray(b) && b.length === 4 && b.every((x) => Number.isFinite(Number(x))) && +b[0] < +b[2] && +b[1] < +b[3]
    ? b.map(Number) : null;

  c.trend.historyHours = num(c.trend.historyHours, d.trend.historyHours, 1, 72);
  c.trend.windowMinutes = num(c.trend.windowMinutes, d.trend.windowMinutes, 15, 720);
  c.trend.steadyCm = num(c.trend.steadyCm, d.trend.steadyCm, 0, 100);
  c.catchment.enabled = c.catchment.enabled !== false;
  c.ai.enabled = c.ai.enabled !== false;
  c.ai.includeInSituation = c.ai.includeInSituation !== false;
  c.ai.includeInSimulation = c.ai.includeInSimulation === true;
  return c;
}

/** Aktuelle Konfiguration (neu geladen, wenn sich eine der Dateien geändert hat). */
export function getPegelConfig() {
  const stamp = [DEFAULTS_FILE, userFile].map((f) => {
    try { const st = fs.statSync(f); return `${st.mtimeMs}:${st.size}`; } catch { return "-"; }
  }).join("|");
  if (cached && stamp === cachedStamp) return cached;
  const defaults = JSON.parse(fs.readFileSync(DEFAULTS_FILE, "utf8"));
  let user = {};
  lastError = null;
  if (userFile) {
    try { user = JSON.parse(fs.readFileSync(userFile, "utf8")); }
    catch (err) {
      if (err?.code !== "ENOENT") { lastError = `pegel.json fehlerhaft: ${err.message}`; console.warn("[pegel]", lastError); }
      user = {};
    }
  }
  cached = normalizePegelConfig(user, defaults);
  cachedStamp = stamp;
  return cached;
}
