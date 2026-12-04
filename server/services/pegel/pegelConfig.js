/**
 * Pegel-Konfiguration.
 *  - Standardwerte: pegel.defaults.json (wird mit dem Code ausgeliefert/aktualisiert)
 *  - Laufzeit: Config-Datenbank, Modul pegel, kein Datei-Fallback.
 * Die vollständige Standardkonfiguration ist ein Installationsseed.
 *
 * Quellen: "sources" enthält alle verfügbaren Datenquellen (Typ geojson oder wfs), "source" die aktive(n).
 * Alte Laufzeitdateien werden nicht übernommen.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deepMerge } from "../weather/weatherConfig.js";
import {createConfigModuleStore} from "../configModuleStore.mjs";
import { SOURCE_TYPES } from "./sources/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULTS_FILE = path.join(__dirname, "../../db/seeds/pegel.defaults.json");
const LEGACY_WFS = "ehyd-wfs";

const defaultStore = createConfigModuleStore("pegel");
let configStore = defaultStore;

// Dependency injection is for isolated tests only; production always uses Config.
export function initPegelConfig({store = defaultStore} = {}) { configStore = store; }
export function pegelConfigFile() { return "PostgreSQL: Config/pegel"; }
export function pegelConfigError() { return null; }

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
function strip(o) {
  if (!isObj(o)) return o;
  const out = {};
  for (const [k, v] of Object.entries(o)) if (!k.startsWith("_")) out[k] = isObj(v) ? strip(v) : v;
  return out;
}
const num = (v, def, min, max) => { const n = Number(v); return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : def; };
const str = (v, def = "") => (typeof v === "string" ? v.trim() : def);
const isUrl = (v) => /^https?:\/\/\S+$/i.test(str(v));
const crsOk = (v) => (/^(auto|EPSG:\d{4,5})$/i.test(str(v)) ? str(v) : "auto");
const COLOR = /^#[0-9a-f]{3,8}$/i;

/** Ältere Schreibweise (wfs/fields oben) in sources.ehyd-wfs übernehmen. */
function migrateLegacy(raw) {
  if (!isObj(raw) || (!isObj(raw.wfs) && !isObj(raw.fields))) return raw;
  const r = { ...raw };
  const legacy = {};
  if (isObj(r.wfs)) {
    const { refreshMinutes, ...rest } = r.wfs;
    Object.assign(legacy, rest);
    if (r.refreshMinutes === undefined && refreshMinutes !== undefined) r.refreshMinutes = refreshMinutes;
  }
  if (isObj(r.fields)) legacy.fields = r.fields;
  delete r.wfs;
  delete r.fields;
  r.sources = deepMerge({ [LEGACY_WFS]: legacy }, isObj(r.sources) ? r.sources : {});
  return r;
}

/** Feldzuordnung: Strings (Pfade); candidates bleibt Liste je Rolle. */
function normFields(f, d = {}) {
  const out = {};
  for (const [k, v] of Object.entries(isObj(f) ? f : {})) {
    if (k === "candidates") continue;
    out[k] = str(v);
  }
  const cand = isObj(f?.candidates) ? f.candidates : d.candidates;
  if (isObj(cand)) {
    out.candidates = {};
    for (const [k, list] of Object.entries(cand)) out.candidates[k] = Array.isArray(list) ? list.map((x) => String(x).trim()).filter(Boolean) : [];
  }
  return out;
}

/** Eine Quelle prüfen; ungültige Quellen bekommen error (werden nicht abgerufen). */
function normSource(name, s, d = {}) {
  const c = { ...s };
  c.type = str(c.type, d.type || "geojson").toLowerCase();
  c.label = str(c.label) || name;
  c.attribution = str(c.attribution) || `Pegeldaten (${name})`;
  c.attributionUrl = isUrl(c.attributionUrl) ? str(c.attributionUrl) : "";
  c.hint = str(c.hint);
  c.kind = str(c.kind) || null;
  c.sourceCrs = crsOk(c.sourceCrs);
  c.error = null;
  if (!SOURCE_TYPES.includes(c.type)) c.error = `unbekannter Typ "${c.type}" (möglich: ${SOURCE_TYPES.join(", ")})`;
  c.url = isUrl(c.url) ? str(c.url) : (isUrl(d.url) ? d.url : "");
  if (!c.url && !c.error) c.error = "keine gültige Adresse (url)";
  c.fields = normFields(c.fields, d.fields);

  if (c.type === "wfs") {
    const params = isObj(c.params) ? c.params : (d.params || {});
    c.params = {};
    for (const [k, v] of Object.entries(params)) if (v !== null && v !== "" && v !== undefined) c.params[k] = String(v);
    c.autoFallback = c.autoFallback !== false;
  } else {
    c.filter = isObj(c.filter) && Object.keys(c.filter).length ? c.filter : null;
    c.levelFactor = num(c.levelFactor, 1, 0.0001, 10000);
    const th = isObj(c.thresholds) ? c.thresholds : null;
    c.thresholds = th && isObj(th.values) && Object.keys(th.values).length ? {
      basis: th.basis === "level" ? "level" : "flow",
      prefix: str(th.prefix) || (th.basis === "level" ? "HW" : "HQ"),
      values: Object.fromEntries(Object.entries(th.values)
        .filter(([n, p]) => Number(n) > 0 && str(p))
        .map(([n, p]) => [String(Number(n)), str(p)])),
    } : null;
    c.mean = isObj(c.mean) && str(c.mean.path) ? { path: str(c.mean.path), label: str(c.mean.label) || "MQ" } : null;
    c.series = isObj(c.series) && (str(c.series.level) || str(c.series.flow)) ? {
      level: str(c.series.level), flow: str(c.series.flow),
      time: str(c.series.time) || "date", value: str(c.series.value) || "value",
    } : null;
  }
  return c;
}

/** Prüft und begrenzt die Werte, damit Tippfehler den Server nicht lahmlegen. */
export function normalizePegelConfig(raw, defaults) {
  const d = strip(defaults);
  const c = deepMerge(d, isObj(raw) ? migrateLegacy(raw) : {});
  for (const [k, v] of Object.entries(d)) if (isObj(v) && !isObj(c[k])) c[k] = structuredClone(v);

  c.enabled = c.enabled !== false;
  c.refreshMinutes = num(c.refreshMinutes, d.refreshMinutes, 5, 1440);
  c.disclaimer = str(c.disclaimer) || d.disclaimer;
  c.http.timeoutMs = num(c.http.timeoutMs, d.http.timeoutMs, 1000, 120000);

  const sources = {};
  for (const [name, s] of Object.entries(c.sources)) {
    if (!isObj(s) || !/^[\w.-]+$/.test(name)) continue;
    sources[name] = normSource(name, s, d.sources?.[name] || {});
  }
  c.sources = sources;

  // aktive Quelle(n): Name oder Liste; unbekannte Namen werden gemeldet, nicht abgerufen
  const want = (Array.isArray(c.source) ? c.source : [c.source]).map((x) => str(x)).filter(Boolean);
  c.sourceErrors = want.filter((n) => !sources[n]).map((n) => `Quelle "${n}" ist nicht definiert`);
  c.source = [...new Set(want.filter((n) => sources[n]))];
  if (!c.source.length && !want.length) c.source = (Array.isArray(d.source) ? d.source : [d.source]).filter((n) => sources[n]);

  // Quellenangabe: aus den aktiven Quellen (Karte, KI)
  const act = c.source.map((n) => sources[n]);
  c.attribution = [...new Set(act.map((s) => s.attribution))].join("; ") || str(c.attribution) || d.attribution;
  c.attributionUrl = act.find((s) => s.attributionUrl)?.attributionUrl || (isUrl(c.attributionUrl) ? str(c.attributionUrl) : "");

  c.classes.rules = (Array.isArray(c.classes.rules) ? c.classes.rules : d.classes.rules)
    .filter((r) => isObj(r) && str(String(r.match ?? "")))
    .map((r) => ({
      match: String(r.match).trim().toLowerCase(),
      label: str(r.label) || String(r.match),
      level: Math.round(num(r.level, 0, 0, 4)),
      color: COLOR.test(str(r.color)) ? str(r.color) : null, // null = Farbe der Stufe
    }));
  c.classes.defaultColor = COLOR.test(str(c.classes.defaultColor)) ? str(c.classes.defaultColor) : d.classes.defaultColor;
  const cols = Array.isArray(c.classes.colors) ? c.classes.colors : d.classes.colors;
  c.classes.colors = [0, 1, 2, 3, 4].map((i) => (COLOR.test(str(cols[i])) ? str(cols[i]) : d.classes.colors[i]));

  c.area.useWeatherArea = c.area.useWeatherArea !== false;
  c.area.marginKm = num(c.area.marginKm, d.area.marginKm, 0, 100);
  const b = c.area.bbox;
  c.area.bbox = Array.isArray(b) && b.length === 4 && b.every((x) => Number.isFinite(Number(x))) && +b[0] < +b[2] && +b[1] < +b[3]
    ? b.map(Number) : null;

  c.trend.historyHours = num(c.trend.historyHours, d.trend.historyHours, 1, 72);
  c.trend.windowMinutes = num(c.trend.windowMinutes, d.trend.windowMinutes, 15, 720);
  c.trend.steadyCm = num(c.trend.steadyCm, d.trend.steadyCm, 0, 100);
  c.trend.steadyFlowPct = num(c.trend.steadyFlowPct, d.trend.steadyFlowPct, 0, 100);
  c.trend.risingFlowPct = num(c.trend.risingFlowPct, d.trend.risingFlowPct, 1, 1000);
  c.display.value = c.display.value === "level" ? "level" : "flow"; // Kartenbeschriftung: Abfluss (m³/s) oder Wasserstand (cm)
  c.catchment.enabled = c.catchment.enabled !== false;
  c.ai.enabled = c.ai.enabled !== false;
  c.ai.includeInSituation = c.ai.includeInSituation !== false;
  c.ai.includeInSimulation = c.ai.includeInSimulation === true;
  return c;
}

const defaults = JSON.parse(fs.readFileSync(DEFAULTS_FILE, "utf8"));
export const pegelDefaults = () => structuredClone(strip(defaults));
export const effectivePegelConfig = raw => normalizePegelConfig(raw, defaults);
export async function readUserPegelConfig() { return strip(await configStore.get()); }
export async function getPegelConfig() {
  const raw=await readUserPegelConfig();
  if(typeof raw?.enabled!=="boolean"||!isObj(raw.ai)||["enabled","includeInSituation","includeInSimulation"].some(k=>typeof raw.ai[k]!=="boolean"))
    throw Object.assign(Error("Pegel-Konfiguration ungültig"),{status:503,code:"EINFO_DATABASE_UNAVAILABLE"});
  return effectivePegelConfig(raw);
}
export async function updatePegelConfig(transform, actor) {
  return configStore.update(current=>transform(strip(current)), actor);
}
