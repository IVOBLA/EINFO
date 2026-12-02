/**
 * Wetter-Konfiguration.
 *  - Standardwerte: weather.defaults.json (wird mit dem Code ausgeliefert/aktualisiert)
 *  - Eigene Werte:  server/data/conf/weather.json (nicht in git, bleibt bei Updates erhalten)
 *                   oder Pfad aus WEATHER_CONFIG_FILE
 * Eigene Werte überschreiben nur die angegebenen Schlüssel (tiefes Zusammenführen).
 * Änderungen an der Datei werden ohne Neustart beim nächsten Abruf übernommen.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULTS_FILE = path.join(__dirname, "weather.defaults.json");

let userFile = process.env.WEATHER_CONFIG_FILE || "";
let cached = null;
let cachedStamp = "";
let lastError = null;

export function initWeatherConfig(dataDir) {
  if (!process.env.WEATHER_CONFIG_FILE && dataDir) {
    userFile = path.join(dataDir, "conf", "weather.json");
  }
  cached = null;
}

export function weatherConfigFile() { return userFile; }
export function weatherConfigError() { return lastError; }

function isPlainObject(v) { return v && typeof v === "object" && !Array.isArray(v); }

/** Tiefes Zusammenführen: Arrays und Werte aus `over` ersetzen, Objekte werden gemischt. */
export function deepMerge(base, over) {
  if (!isPlainObject(over)) return over === undefined ? base : over;
  const out = isPlainObject(base) ? { ...base } : {};
  for (const [k, v] of Object.entries(over)) {
    if (k.startsWith("_")) continue; // Kommentarschlüssel
    out[k] = isPlainObject(v) && isPlainObject(out[k]) ? deepMerge(out[k], v) : v;
  }
  return out;
}

function stripComments(obj) {
  if (!isPlainObject(obj)) return obj;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k.startsWith("_")) continue;
    out[k] = isPlainObject(v) ? stripComments(v) : v;
  }
  return out;
}

function num(v, def, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.min(Math.max(n, min), max);
}

function cleanUrl(v, def) {
  const s = String(v || "").trim().replace(/\/+$/, "");
  return /^https?:\/\//i.test(s) ? s : def;
}

function cleanPath(v, def) {
  const s = String(v || "").trim();
  if (!s) return def;
  return s.startsWith("/") ? s : "/" + s;
}

// ---------------------------------------------------------------------------
// Wetter: Anbieter (siehe providers/index.js)
// ---------------------------------------------------------------------------
const GRID_ROLES = ["measured", "nowcast", "forecast"];
const GRID_NAMES = ["geosphere", "openmeteo", "none"];
const WARN_NAMES = ["geosphere", "none"];
const STATION_SOURCE_TYPES = ["geojson"];

function normalizeProviders(c, d, raw) {
  const p = isPlainObject(c.providers) ? c.providers : {};
  const dp = d.providers;
  const pick = (v, allowed, def) => (allowed.includes(String(v ?? "").trim()) ? String(v).trim() : def);
  c.providers = { warnings: pick(p.warnings, WARN_NAMES, dp.warnings) };
  for (const k of GRID_ROLES) c.providers[k] = pick(p[k], GRID_NAMES, dp[k]);

  c.geosphere.label = String(c.geosphere.label || d.geosphere.label).trim();
  c.geosphere.attribution = String(c.geosphere.attribution || d.geosphere.attribution).trim();

  const om = c.openmeteo;
  om.label = String(om.label || d.openmeteo.label).trim();
  om.attribution = String(om.attribution || d.openmeteo.attribution).trim();
  om.baseUrl = cleanUrl(om.baseUrl, d.openmeteo.baseUrl);
  om.apiKey = String(om.apiKey || "").trim();
  om.models = /^[\w,.-]*$/.test(String(om.models || "")) ? String(om.models || "") : "";
  om.maxPointsPerRequest = num(om.maxPointsPerRequest, d.openmeteo.maxPointsPerRequest, 1, 1000);
  om.timeoutMs = Number(om.timeoutMs) > 0 ? num(om.timeoutMs, 0, 1000, 120000) : 0;

  // weitere Stationsquellen (GeoJSON); ungültige bekommen error und werden nicht abgerufen
  const srcs = {};
  for (const [name, s] of Object.entries(isPlainObject(c.stationSources) ? c.stationSources : {})) {
    if (!isPlainObject(s) || !/^[\w.-]{1,40}$/.test(name) || name === "geosphere") continue;
    const x = structuredClone(s);
    x.type = String(x.type || "geojson").trim().toLowerCase();
    x.label = String(x.label || name).trim();
    x.attribution = String(x.attribution || `Messwerte: ${name}`).trim();
    x.url = /^https?:\/\/\S+$/i.test(String(x.url || "").trim()) ? String(x.url).trim() : "";
    x.sourceCrs = /^(auto|EPSG:\d{4,5})$/i.test(String(x.sourceCrs || "")) ? String(x.sourceCrs) : "auto";
    x.fields = isPlainObject(x.fields) ? Object.fromEntries(Object.entries(x.fields).map(([k, v]) => [k, String(v ?? "").trim()])) : {};
    x.stepMinutes = num(x.stepMinutes, 15, 1, 1440);
    x.series = isPlainObject(x.series) && String(x.series.precip || "").trim()
      ? { precip: String(x.series.precip).trim(), time: String(x.series.time || "date"), value: String(x.series.value || "value"), compressed: x.series.compressed === true }
      : null;
    x.extra = (Array.isArray(x.extra) ? x.extra : [])
      .filter((e) => isPlainObject(e) && String(e.path || "").trim())
      .map((e) => ({ label: String(e.label || e.path).trim(), path: String(e.path).trim(), unit: String(e.unit || "").trim() }));
    x.timeoutMs = Number(x.timeoutMs) > 0 ? num(x.timeoutMs, 0, 1000, 120000) : 0;
    x.error = !STATION_SOURCE_TYPES.includes(x.type) ? `unbekannter Typ „${x.type}“ (möglich: ${STATION_SOURCE_TYPES.join(", ")})`
      : !x.url ? "keine gültige Adresse (url)" : null;
    srcs[name] = x;
  }
  c.stationSources = srcs;
  const want = (Array.isArray(p.stations) ? p.stations : [p.stations]).map((x) => String(x ?? "").trim()).filter(Boolean);
  c.providers.stations = [...new Set(want.filter((n) => n === "geosphere" || srcs[n]))];
  c.providerErrors = want.filter((n) => n !== "geosphere" && !srcs[n]).map((n) => `Stationsquelle „${n}“ ist nicht definiert`);

  // Quellenangabe aus den aktiven Anbietern (eigener Wert in weather.json hat Vorrang)
  if (!(isPlainObject(raw) && typeof raw.attribution === "string" && raw.attribution.trim())) {
    const names = [c.warnings.enabled ? c.providers.warnings : null, ...GRID_ROLES.filter((k) => c.datasets[k].enabled).map((k) => c.providers[k]),
      ...(c.stations.enabled ? c.providers.stations : [])].filter((n) => n && n !== "none");
    const attr = [...new Set(names.map((n) => (n === "geosphere" ? c.geosphere.attribution : n === "openmeteo" ? om.attribution : srcs[n]?.attribution)).filter(Boolean))];
    c.attribution = attr.join("; ") || d.attribution;
  }
}

/** Prüft und begrenzt die Werte, damit Tippfehler den Server nicht lahmlegen. */
export function normalizeWeatherConfig(raw, defaults) {
  const d = stripComments(defaults);
  const c = deepMerge(d, isPlainObject(raw) ? raw : {});
  // Abschnitte, die in der eigenen Datei versehentlich kein Objekt sind, auf Standard zurücksetzen
  for (const [k, v] of Object.entries(d)) {
    if (isPlainObject(v) && !isPlainObject(c[k])) c[k] = structuredClone(v);
  }
  for (const [k, v] of Object.entries(d.datasets)) {
    if (isPlainObject(v) && !isPlainObject(c.datasets[k])) c.datasets[k] = structuredClone(v);
  }

  const bbox = Array.isArray(c.area?.bbox) && c.area.bbox.length === 4 && c.area.bbox.every((n) => Number.isFinite(Number(n)))
    ? c.area.bbox.map(Number) : d.area.bbox;
  const [w, s, e, n] = bbox;
  const validBbox = w < e && s < n && w >= -180 && e <= 180 && s >= -90 && n <= 90 ? bbox : d.area.bbox;

  c.enabled = c.enabled !== false;
  c.http.timeoutMs = num(c.http.timeoutMs, d.http.timeoutMs, 1000, 120000);
  c.area.bbox = validBbox;
  c.area.gridSpacingKm = num(c.area.gridSpacingKm, d.area.gridSpacingKm, 1, 20);
  if (Array.isArray(c.area.warningPoints)) {
    c.area.warningPoints = c.area.warningPoints
      .filter((p) => p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lon)))
      .map((p) => ({ name: String(p.name || ""), lat: Number(p.lat), lon: Number(p.lon) }));
    if (!c.area.warningPoints.length) c.area.warningPoints = "auto";
  } else {
    c.area.warningPoints = "auto";
  }
  c.area.warningSampleKm = num(c.area.warningSampleKm, d.area.warningSampleKm, 1, 50);
  c.area.gemeindenFilter = Array.isArray(c.area.gemeindenFilter)
    ? c.area.gemeindenFilter.map((x) => String(x).trim()).filter(Boolean) : [];
  // Wetter: Bezeichnung des Gebiets (Text für Karte/KI) und Rand um die gewählten Gemeinden (Admin-Panel)
  c.area.name = String(c.area.name ?? d.area.name).trim().slice(0, 80) || d.area.name;
  c.area.marginKm = num(c.area.marginKm, d.area.marginKm, 0, 30);

  c.warnings.enabled = c.warnings.enabled !== false;
  c.warnings.baseUrl = cleanUrl(c.warnings.baseUrl, d.warnings.baseUrl);
  c.warnings.statusPath = cleanPath(c.warnings.statusPath, d.warnings.statusPath);
  c.warnings.coordsPath = cleanPath(c.warnings.coordsPath, d.warnings.coordsPath);
  c.warnings.thunderstormPath = c.warnings.thunderstormPath ? cleanPath(c.warnings.thunderstormPath, "") : "";
  c.warnings.checkMinutes = num(c.warnings.checkMinutes, d.warnings.checkMinutes, 1, 120);
  c.warnings.forceRefreshMinutes = num(c.warnings.forceRefreshMinutes, d.warnings.forceRefreshMinutes, 5, 1440);

  c.datasets.baseUrl = cleanUrl(c.datasets.baseUrl, d.datasets.baseUrl);
  c.datasets.maxPointsPerRequest = num(c.datasets.maxPointsPerRequest, d.datasets.maxPointsPerRequest, 1, 1000);
  for (const key of ["measured", "nowcast", "forecast"]) {
    const ds = c.datasets[key] || {};
    const dd = d.datasets[key];
    ds.enabled = ds.enabled !== false;
    ds.type = ["timeseries"].includes(ds.type) ? ds.type : dd.type;
    ds.mode = ["historical", "forecast", "current"].includes(ds.mode) ? ds.mode : dd.mode;
    ds.resource = /^[\w.\-]+$/.test(String(ds.resource || "")) ? String(ds.resource) : dd.resource;
    ds.refreshMinutes = num(ds.refreshMinutes, dd.refreshMinutes, 5, 1440);
    if (dd.hours !== undefined) ds.hours = num(ds.hours, dd.hours, 1, 120);
    ds.params = isPlainObject(ds.params) ? ds.params : dd.params;
    // Wetter: je Datensatz eigenes Zeitlimit/Paketgröße; 0 oder fehlend = allgemeiner Wert
    ds.timeoutMs = Number(ds.timeoutMs) > 0 ? num(ds.timeoutMs, 0, 1000, 120000) : 0;
    ds.maxPointsPerRequest = Number(ds.maxPointsPerRequest) > 0 ? num(ds.maxPointsPerRequest, 0, 1, 1000) : 0;
    // Wetter: Modelllauf älter als maxRunAgeMinutes -> Ausfall beim Anbieter melden statt abzufragen (0 = keine Prüfung)
    ds.maxRunAgeMinutes = Number(ds.maxRunAgeMinutes) > 0 ? num(ds.maxRunAgeMinutes, 0, 15, 10080) : 0;
    c.datasets[key] = ds;
  }

  // Wetter: Messstationen (TAWES)
  c.stations.enabled = c.stations.enabled !== false;
  c.stations.mode = ["current", "historical"].includes(c.stations.mode) ? c.stations.mode : d.stations.mode;
  c.stations.historyMode = ["historical"].includes(c.stations.historyMode) ? c.stations.historyMode : d.stations.historyMode;
  c.stations.resource = /^[\w.\-]+$/.test(String(c.stations.resource || "")) ? String(c.stations.resource) : d.stations.resource;
  c.stations.refreshMinutes = num(c.stations.refreshMinutes, d.stations.refreshMinutes, 5, 1440);
  c.stations.historyHours = num(c.stations.historyHours, d.stations.historyHours, 0, 72);
  c.stations.timeoutMs = Number(c.stations.timeoutMs) > 0 ? num(c.stations.timeoutMs, 0, 1000, 120000) : 0;
  c.stations.stationIds = Array.isArray(c.stations.stationIds)
    ? c.stations.stationIds.map((x) => String(x).trim()).filter((x) => /^[\w-]{1,20}$/.test(x)) : [];
  c.stations.params = isPlainObject(c.stations.params) ? c.stations.params : d.stations.params;
  for (const [k, v] of Object.entries(c.stations.params)) {
    if (v !== "" && !/^[\w.\-]{1,40}$/.test(String(v))) c.stations.params[k] = d.stations.params[k] ?? "";
  }

  normalizeProviders(c, d, raw); // Wetter: Anbieter je Aufgabe (providers/), Open-Meteo, weitere Stationsquellen

  c.waters.enabled = c.waters.enabled !== false;
  c.waters.minCatchmentKm2 = num(c.waters.minCatchmentKm2, d.waters.minCatchmentKm2, 0, 100000);
  c.waters.maxCatchmentKm2 = num(c.waters.maxCatchmentKm2, d.waters.maxCatchmentKm2, 1, 1000000);
  c.waters.maxWaters = num(c.waters.maxWaters, d.waters.maxWaters, 0, 2000);

  // Wetter an den Einsatzstellen
  c.incidents.enabled = c.incidents.enabled !== false;
  c.incidents.columns = Array.isArray(c.incidents.columns)
    ? c.incidents.columns.map((x) => String(x).trim()).filter((x) => /^[\w-]{1,40}$/.test(x)) : d.incidents.columns;
  if (!c.incidents.columns.length) c.incidents.columns = d.incidents.columns;
  c.incidents.maxIncidents = num(c.incidents.maxIncidents, d.incidents.maxIncidents, 0, 200);

  for (const k of Object.keys(d.thresholds)) c.thresholds[k] = num(c.thresholds[k], d.thresholds[k], 0, 10000);
  c.ai.enabled = c.ai.enabled !== false;
  c.ai.includeInSituation = c.ai.includeInSituation !== false;
  c.ai.includeInSimulation = c.ai.includeInSimulation === true;
  c.ai.floodHint = String(c.ai.floodHint ?? d.ai.floodHint).trim().slice(0, 300); // Wetter: Hinweis auf Hochwasserprognosen (Text für die KI)
  // Wetter: Hinweis/Ton im Stab
  c.notify.enabled = c.notify.enabled !== false;
  c.notify.sound = c.notify.sound !== false;
  c.notify.minLevel = Math.round(num(c.notify.minLevel, d.notify.minLevel, 1, 3));
  c.notify.includeUpcoming = c.notify.includeUpcoming !== false;
  c.notify.pollSeconds = num(c.notify.pollSeconds, d.notify.pollSeconds, 15, 600);
  return c;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

/** Wetter-Admin: eigene Werte (Inhalt von weather.json) lesen; fehlt die Datei: {}. Fehlerhaft: Exception. */
export function readUserWeatherConfig() {
  if (!userFile) return {};
  try { return readJson(userFile); }
  catch (err) { if (err?.code === "ENOENT") return {}; throw err; }
}

/** Wetter-Admin: weather.json atomar schreiben (tmp + rename). Der Dienst übernimmt sie beim nächsten Abruf. */
export function writeUserWeatherConfig(obj) {
  if (!userFile) throw new Error("Pfad der Wetter-Konfiguration unbekannt");
  fs.mkdirSync(path.dirname(userFile), { recursive: true });
  const tmp = `${userFile}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, userFile);
  cached = null;
}

/** Wetter: Standardwerte (ohne Kommentarschlüssel), z. B. für „auf Standard zurücksetzen“. */
export function weatherDefaults() {
  return stripComments(readJson(DEFAULTS_FILE));
}

/** Aktuelle Konfiguration (neu geladen, wenn sich eine der Dateien geändert hat). */
export function getWeatherConfig() {
  const stamp = [DEFAULTS_FILE, userFile].map((f) => {
    try { const st = fs.statSync(f); return `${st.mtimeMs}:${st.size}`; } catch { return "-"; }
  }).join("|");
  if (cached && stamp === cachedStamp) return cached;

  const defaults = readJson(DEFAULTS_FILE);
  let user = {};
  lastError = null;
  if (userFile) {
    try { user = readJson(userFile); }
    catch (err) {
      if (err?.code !== "ENOENT") {
        lastError = `weather.json fehlerhaft: ${err.message}`;
        console.warn("[weather]", lastError, "– Standardwerte werden verwendet");
      }
      user = {};
    }
  }
  cached = normalizeWeatherConfig(user, defaults);
  cachedStamp = stamp;
  return cached;
}
