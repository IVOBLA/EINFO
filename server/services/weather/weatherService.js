/**
 * Wetterdienst (GeoSphere Austria): lädt Warnungen, gemessene Werte, Nowcast und
 * Modellprognose regelmäßig für den konfigurierten Bereich, hält sie im Speicher und
 * legt sie unter server/data/weather/ ab:
 *   weather_cache.json – letzter Stand (überbrückt Neustart und Internetausfall)
 *   weather_ai.json    – Zusammenfassung für die KI (Chatbot liest diese Datei)
 * Läuft unabhängig von der KI (auch bei EINFO_AI_ENABLED=0).
 */
import fs from "node:fs/promises";
import path from "node:path";
import { initWeatherConfig, getWeatherConfig, weatherConfigFile, weatherConfigError } from "./weatherConfig.js";
import * as gs from "./geosphereClient.js";
import { makeGrid, evalMeasured, evalNowcast, evalForecast, areaBlocks, nearestIndex, shortSeries } from "./weatherGrid.js";
import { initWeatherAreas, municipalitiesInBbox, waterMemberships } from "./weatherAreas.js";
import { buildSummary, mergedValues, VALUE_META, collectWarnings, ageMinutes, nowcastFallback } from "./weatherSummary.js";
import { writeFileAtomic } from "../../utils/atomicFile.mjs";
import { readActiveIncidents, incidentWeather } from "./weatherIncidents.js"; // Wetter an den Einsatzstellen

import { stationsInArea, stationValues } from "./weatherStations.js"; // Wetter: Messstationen (TAWES)

const TICK_MS = 60 * 1000;
const AREA_REFRESH_MS = 24 * 3600 * 1000;    // Gemeinden/Einzugsgebiete einmal täglich neu zuordnen
const RETRY_AFTER_ERROR_MS = 10 * 60 * 1000; // nach Fehler frühestens in 10 min erneut
const WARN_REQUEST_GAP_MS = 150;              // Abstand zwischen Einzelabfragen der Warn-API

let cacheDir = "";
let boardFile = ""; // Wetter: board.json für die Einsatzstellen
let timer = null;
let busy = null;
let started = false;

const emptySource = () => ({ updatedAt: null, attemptAt: null, error: null, values: [] });
const state = {
  geoKey: "",
  areaAt: 0,
  grid: null,
  candidates: [],   // Abfragepunkte für Warnungen (vor der Zuordnung zu Gemeinden)
  places: {},       // gemeindeId -> { id, name, lat, lon, geometry }
  placesAt: 0,
  waters: [],
  warnings: { updatedAt: null, attemptAt: null, lastModified: null, error: null, byGemeinde: {} },
  measured: emptySource(),
  nowcast: emptySource(),
  forecast: emptySource(),
  incidents: [],    // aktive Einsätze mit Koordinaten (aus board.json)

  stations: { updatedAt: null, attemptAt: null, error: null, items: [], list: [], listKey: "", listAt: 0 }, // Wetter: TAWES
  summary: null,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nowIso = () => new Date().toISOString();

function geoKeyOf(cfg) {
  const a = cfg.area;
  return JSON.stringify([a.bbox, a.gridSpacingKm, a.warningPoints, a.warningSampleKm, a.gemeindenFilter, cfg.waters]);
}

// ---------------------------------------------------------------------------
// Ablage (Cache + KI-Datei)
// ---------------------------------------------------------------------------
async function loadCache() {
  try {
    const raw = JSON.parse(await fs.readFile(path.join(cacheDir, "weather_cache.json"), "utf8"));
    if (!raw || typeof raw !== "object") return;
    for (const k of ["geoKey", "areaAt", "grid", "candidates", "places", "placesAt", "waters", "warnings", "measured", "nowcast", "forecast", "stations", "disabled"]) {
      if (raw[k] !== undefined) state[k] = raw[k];
    }
  } catch { /* noch kein Cache */ }
}

async function saveCache(cfg) {
  try {
    await fs.mkdir(cacheDir, { recursive: true });
    const { summary, ...rest } = state;
    await writeFileAtomic(path.join(cacheDir, "weather_cache.json"), JSON.stringify(rest));
    state.summary = buildSummary(state, cfg);
    // Globaler Schalter "enabled" gilt auch für die KI
    const ai = { ...cfg.ai, enabled: cfg.enabled && cfg.ai.enabled };
    await writeFileAtomic(path.join(cacheDir, "weather_ai.json"), JSON.stringify({ ...state.summary, disabled: !cfg.enabled, ai }, null, 1));
  } catch (err) {
    console.warn("[weather] Ablage fehlgeschlagen:", err.message);
  }
}

// ---------------------------------------------------------------------------
// Bereich: Raster, Abfragepunkte für Warnungen, Einzugsgebiete
// ---------------------------------------------------------------------------
async function prepareArea(cfg) {
  const key = geoKeyOf(cfg);
  const changed = key !== state.geoKey;
  state.grid = makeGrid(cfg.area.bbox, cfg.area.gridSpacingKm);

  if (Array.isArray(cfg.area.warningPoints)) {
    state.candidates = cfg.area.warningPoints.map((p) => ({ ...p, geometry: null }));
  } else {
    const munis = await municipalitiesInBbox(cfg.area.bbox);
    state.candidates = munis.length
      ? munis
      : makeGrid(cfg.area.bbox, cfg.area.warningSampleKm).points.map((p) => ({ name: "", lat: p.lat, lon: p.lon, geometry: null }));
  }
  state.waters = cfg.waters.enabled ? await waterMemberships(state.grid.points, cfg.area.bbox, cfg.waters) : [];

  if (changed) {
    // Rasterindizes und Gemeindezuordnung gelten nur für den alten Bereich
    state.places = {};
    state.placesAt = 0;
    state.warnings.byGemeinde = {};
    for (const k of ["measured", "nowcast", "forecast"]) state[k] = emptySource();
  }
  state.geoKey = key;
  state.areaAt = Date.now();
  console.log(`[weather] Bereich: ${state.grid.points.length} Rasterpunkte, ${state.candidates.length} Warn-Abfragepunkte, ${state.waters.length} Einzugsgebiete`);
}

// ---------------------------------------------------------------------------
// Warnungen
// ---------------------------------------------------------------------------
function passesFilter(cfg, name) {
  const f = cfg.area.gemeindenFilter;
  if (!f.length) return true;
  const n = String(name || "").toLowerCase();
  return f.some((x) => x.toLowerCase() === n);
}

async function refreshWarnings(cfg, { force = false } = {}) {
  const w = state.warnings;
  w.attemptAt = nowIso();
  let lastModified = null;
  try { lastModified = await gs.warnLastModified(cfg); } catch { /* dann voll abfragen, wenn fällig */ }
  const age = ageMinutes(w.updatedAt);
  const unchanged = lastModified && lastModified === w.lastModified;
  if (!force && unchanged && age !== null && age < cfg.warnings.forceRefreshMinutes
      && Date.now() - state.placesAt < AREA_REFRESH_MS) {
    w.checkedAt = nowIso();
    return false;
  }

  // Erst alle Abfragepunkte den Gemeinden zuordnen (selten), danach nur noch ein Punkt je Gemeinde
  const resolve = !Object.keys(state.places).length || Date.now() - state.placesAt > AREA_REFRESH_MS;
  const targets = resolve ? state.candidates : Object.values(state.places);
  const byGemeinde = {};
  const places = resolve ? {} : state.places;
  let ok = 0, failed = 0, lastErr = null;
  for (const p of targets) {
    try {
      const r = await gs.warningsForCoords(cfg, p.lat, p.lon);
      ok++;
      if (!r.gemeindeId || byGemeinde[r.gemeindeId]) continue;
      const name = r.gemeinde || p.name || r.gemeindeId;
      if (!passesFilter(cfg, name)) continue;
      const place = places[r.gemeindeId] || { id: r.gemeindeId, name, lat: p.lat, lon: p.lon, geometry: p.geometry || null };
      places[r.gemeindeId] = place;
      byGemeinde[r.gemeindeId] = { ...place, warnings: r.warnings };
    } catch (err) {
      failed++;
      lastErr = err;
    }
    await sleep(WARN_REQUEST_GAP_MS);
  }
  if (!ok) {
    w.error = `Warnungen nicht abrufbar: ${lastErr?.message || "unbekannt"}`;
    return true; // Fehler ist eine Zustandsänderung (Status/KI-Datei aktualisieren)
  }
  // Teilweise fehlgeschlagen: Gemeinden ohne neue Antwort behalten ihren letzten Stand
  // (sonst verschwände eine aktive Warnung bis zum nächsten erfolgreichen Abruf)
  if (failed) {
    for (const [id, old] of Object.entries(w.byGemeinde || {})) {
      if (!byGemeinde[id]) byGemeinde[id] = { ...old, stale: true };
      if (!places[id] && state.places[id]) places[id] = state.places[id];
    }
  }
  if (resolve) {
    state.places = places;
    // Unvollständige Zuordnung bald wiederholen, nicht erst in 24 h
    state.placesAt = failed ? Date.now() - AREA_REFRESH_MS + RETRY_AFTER_ERROR_MS : Date.now();
  }

  try {
    const storms = await gs.thunderstorms(cfg);
    for (const [id, g] of Object.entries(byGemeinde)) g.thunderstorm = storms[id] ?? null;
  } catch { /* optional */ }

  w.byGemeinde = byGemeinde;
  w.updatedAt = nowIso();
  w.lastModified = lastModified;
  w.error = failed ? `${failed} Abfrage(n) fehlgeschlagen (${lastErr.message}) – dort letzter Stand` : null;
  return true;
}

// ---------------------------------------------------------------------------
// Datensätze
// ---------------------------------------------------------------------------
function metaParamNames(meta) {
  const p = meta?.parameters;
  if (Array.isArray(p)) return p.map((x) => (typeof x === "string" ? x : x?.name)).filter(Boolean);
  if (p && typeof p === "object") return Object.keys(p);
  return null;
}

function metaEnd(meta) {
  const t = meta?.end_time || meta?.available_end || meta?.end;
  const d = t ? new Date(t) : null;
  return d && Number.isFinite(d.getTime()) ? d : null;
}

// Wetter: Metadaten je Datensatz zwischenspeichern (ändern sich selten; der Nowcast-Metadatenabruf ist langsam
// und ließ vorher den ganzen Abruf scheitern). Fällt der Abruf aus, gilt der letzte Stand bzw. es geht ohne Prüfung weiter.
const META_TTL_MS = 6 * 3600 * 1000;
const metaCache = new Map();
/** Für Tests bzw. nach Änderung der Adressen: Metadaten neu laden. */
export function clearWeatherMetaCache() { metaCache.clear(); }

async function datasetMetadataCached(cfg, ds, key, { force = false } = {}) {
  const id = JSON.stringify([cfg.datasets.baseUrl, ds.type, ds.mode, ds.resource]);
  const hit = metaCache.get(id);
  // gemessen: Ende der Daten aus den Metadaten -> höchstens 30 min alt verwenden;
  // Nowcast: letzter Modelllauf wird geprüft -> so oft wie abgerufen wird (erkennt Ausfall und Wiederkehr)
  // Mit Prüfung des Modelllaufs (maxRunAgeMinutes): im Abruftakt erneuern, damit Ausfall und Wiederkehr erkannt werden
  const ttl = key === "measured" ? Math.min(META_TTL_MS, 30 * 60e3)
    : key === "nowcast" || ds.maxRunAgeMinutes > 0 ? Math.min(META_TTL_MS, (ds.refreshMinutes || 15) * 60e3) : META_TTL_MS;
  if (!force && hit && Date.now() - hit.at < ttl) return { meta: hit.meta, note: null };
  try {
    const meta = await gs.datasetMetadata(cfg, ds);
    metaCache.set(id, { meta, at: Date.now() });
    return { meta, note: null };
  } catch (err) {
    // gemessen: abgelaufenes Datenende NICHT weiterverwenden – sonst würde immer wieder dasselbe alte Fenster
    // abgefragt und als aktuell ausgegeben; ohne Metadaten endet das Fenster „jetzt“
    const reuse = key === "measured" ? null : hit?.meta || null;
    console.warn(`[weather] ${ds.resource}: Metadaten ${err.message} – ${reuse ? "letzter Stand" : "ohne Metadaten"} weiter`);
    return { meta: reuse, note: `Metadaten ${err.message}` };
  }
}

async function refreshDataset(cfg, key) {
  const ds = cfg.datasets[key];
  const src = state[key];
  src.attemptAt = nowIso();
  src.resource = ds.resource;
  let metaNote = null;
  try {
    // nach einem erkannten Ausfall bei jedem (Wieder-)Versuch frische Metadaten -> Wiederkehr sofort erkennen
    const { meta, note } = await datasetMetadataCached(cfg, ds, key, { force: src.outage === true });
    src.maxRunAgeMinutes = ds.maxRunAgeMinutes; // für die Ersatz-Entscheidung (nowcastFallback)
    metaNote = note;
    const available = metaParamNames(meta);
    if (available) {
      const missing = Object.values(ds.params).filter((n) => n && !available.includes(n));
      if (missing.length) throw new Error(`Parameter ${missing.join(", ")} gibt es im Datensatz ${ds.resource} nicht (weather.json prüfen; vorhanden: ${available.join(", ")})`);
    }
    // Wetter: liefert GeoSphere keinen neuen Modelllauf (Ausfall beim Anbieter), hängen die Datenabfragen –
    // dann nicht 14 Pakete in die Zeitüberschreitung laufen lassen, sondern klar melden (Ersatz: Prognose)
    const lastRun = meta?.last_forecast_reftime ? new Date(meta.last_forecast_reftime) : null;
    if (ds.maxRunAgeMinutes > 0 && lastRun && Number.isFinite(lastRun.getTime())
      && Date.now() - lastRun.getTime() > ds.maxRunAgeMinutes * 60e3) {
      const t = lastRun.toLocaleString("de-AT", { timeZone: "Europe/Vienna", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
      src.outage = true; // Ersatz (Prognose) sofort verwenden, nicht erst nach Ablauf der Altersgrenze
      throw new Error(`GeoSphere liefert seit ${t} keinen neuen Modelllauf (Ausfall beim Anbieter)${key === "nowcast" ? " – nächste 3 h aus der Prognose" : ""}`);
    }
    const points = state.grid.points;
    const now = new Date();
    let ts, values, until = null, blocks;
    if (key === "measured") {
      const metaEndAt = metaEnd(meta);
      const end = metaEndAt && metaEndAt < now ? metaEndAt : now;
      const start = new Date(end.getTime() - ds.hours * 3600e3 + 1000); // genau `hours` Stundenwerte
      ts = await gs.timeseries(cfg, ds, points, { start, end });
      values = evalMeasured(ts, ds);
      until = ts.timestamps.at(-1) || end.toISOString();
    } else if (key === "nowcast") {
      ts = await gs.timeseries(cfg, ds, points);
      values = evalNowcast(ts, ds, now);
    } else {
      ts = await gs.timeseries(cfg, ds, points);
      values = evalForecast(ts, ds, now);
      blocks = areaBlocks(ts, ds, { now, hours: ds.hours });
      src.short = shortSeries(ts, ds, now, 12); // Wetter: Ersatz für den Nowcast (nächste 3 h zur Anzeigezeit)
    }
    // Wetter: Pakete mussten wegen Zeitüberschreitung geteilt werden -> Hinweis für Status/Log
    if (ts.splits) console.warn(`[weather] ${ds.resource}: ${ts.splits}× Zeitüberschreitung, Paket geteilt (maxPointsPerRequest/timeoutMs prüfen)`);
    Object.assign(src, {
      updatedAt: nowIso(), error: null, outage: false, values, until, splits: ts.splits || 0,
      referenceTime: ts.referenceTime || null,
      firstStep: ts.timestamps[0] || null, lastStep: ts.timestamps.at(-1) || null,
      blocks: blocks || src.blocks,
    });
    return true;
  } catch (err) {
    src.error = `${ds.resource}: ${err.message}${metaNote ? ` (${metaNote})` : ""}`;
    console.warn("[weather]", src.error);
    return true; // Fehler ist eine Zustandsänderung (Status/KI-Datei aktualisieren)
  }
}

// ---------------------------------------------------------------------------
// Messstationen (TAWES)
// ---------------------------------------------------------------------------
async function refreshStations(cfg) {
  const st = state.stations;
  st.attemptAt = nowIso();
  try {
    const key = JSON.stringify([cfg.area.bbox, cfg.stations.stationIds, cfg.stations.resource, cfg.stations.mode, cfg.datasets.baseUrl]);
    if (key !== st.listKey || !st.list?.length || Date.now() - (st.listAt || 0) > AREA_REFRESH_MS) {
      if (key !== st.listKey) st.items = []; // anderes Gebiet: alte Stationen nicht weiter zeigen
      st.list = await stationsInArea(cfg, cfg.area.bbox);
      st.listKey = key;
      st.listAt = Date.now();
    }
    const items = await stationValues(cfg, st.list);
    // Aktualität nach der neuesten MESSUNG, nicht nach dem Abruf (ein erfolgreicher Abruf kann alte Werte liefern)
    const times = items.map((x) => Date.parse(x.time || "")).filter(Number.isFinite);
    const measuredAt = times.length ? new Date(Math.max(...times)).toISOString() : null;
    Object.assign(st, { items: [...items], updatedAt: nowIso(), measuredAt, error: items.historyError || null, resource: cfg.stations.resource });
  } catch (err) {
    st.error = `${cfg.stations.resource}: ${err.message}`;
    console.warn("[weather]", st.error);
  }
  return true;
}

// ---------------------------------------------------------------------------
// Takt
// ---------------------------------------------------------------------------
const msOf = (iso) => (iso ? new Date(iso).getTime() || 0 : 0);

/** Fällig: regulär nach refreshMinutes, nach einem Fehler spätestens nach 10 min erneut. */
export function isDue(src, minutes, now = Date.now()) {
  if (src.error) return now - msOf(src.attemptAt) >= Math.min(minutes * 60e3, RETRY_AFTER_ERROR_MS);
  return now - msOf(src.updatedAt) >= minutes * 60e3;
}

/** Wetter abgeschaltet: gespeicherte Werte leeren, damit Karte und KI nichts Altes mehr zeigen. */
async function applyDisabled(cfg) {
  if (state.disabled) return;
  state.warnings = { updatedAt: null, attemptAt: null, lastModified: null, error: null, byGemeinde: {} };
  for (const k of ["measured", "nowcast", "forecast"]) state[k] = emptySource();
  state.incidents = []; // Wetter: auch die Einsatzstellen-Werte entfernen

  state.stations = { updatedAt: null, attemptAt: null, error: null, items: [], list: [], listKey: "", listAt: 0 }; // Wetter: TAWES
  state.disabled = true;
  await saveCache(cfg);
}

async function runCycle({ force = false } = {}) {
  const cfg = getWeatherConfig();
  if (!cfg.enabled) { await applyDisabled(cfg); return; }
  state.disabled = false;
  let changed = false;
  if (!state.grid || geoKeyOf(cfg) !== state.geoKey || Date.now() - state.areaAt > AREA_REFRESH_MS) {
    await prepareArea(cfg);
    changed = true;
  }
  if (cfg.warnings.enabled) {
    const checked = state.warnings.checkedAt ? new Date(state.warnings.checkedAt).getTime() : 0;
    const attempted = state.warnings.attemptAt ? new Date(state.warnings.attemptAt).getTime() : 0;
    if (force || Date.now() - Math.max(checked, attempted) >= cfg.warnings.checkMinutes * 60e3) {
      changed = (await refreshWarnings(cfg, { force })) || changed;
    }
  }
  for (const key of ["measured", "nowcast", "forecast"]) {
    const ds = cfg.datasets[key];
    if (!ds.enabled) continue;
    if (force || isDue(state[key], ds.refreshMinutes)) changed = (await refreshDataset(cfg, key)) || changed;
  }
  // Wetter: aktive Einsätze (neu/geändert/erledigt) -> Zusammenfassung für Dialog und KI neu schreiben
  const incidents = cfg.incidents.enabled && boardFile
    ? await readActiveIncidents(boardFile, { columns: cfg.incidents.columns, max: cfg.incidents.maxIncidents }) : [];
  if (JSON.stringify(incidents) !== JSON.stringify(state.incidents)) { state.incidents = incidents; changed = true; }

  // Wetter: Messstationen (TAWES)
  if (cfg.stations.enabled && (force || isDue(state.stations, cfg.stations.refreshMinutes))) {
    changed = (await refreshStations(cfg)) || changed;
  } else if (!cfg.stations.enabled && state.stations.items?.length) {
    state.stations = { ...state.stations, items: [], updatedAt: null, error: null };
    changed = true;
  }
  if (changed || !state.summary) await saveCache(cfg);
}

function tick(opts) {
  if (busy) return busy;
  busy = runCycle(opts)
    .catch((err) => console.warn("[weather] Abruf fehlgeschlagen:", err.message))
    .finally(() => { busy = null; });
  return busy;
}

export async function startWeather({ dataDir }) {
  if (started) return;
  started = true;
  cacheDir = path.join(dataDir, "weather");
  boardFile = path.join(dataDir, "board.json");
  initWeatherConfig(dataDir);
  initWeatherAreas(dataDir);
  await loadCache();
  try { state.summary = buildSummary(state, getWeatherConfig()); } catch { /* leerer Stand */ }
  setTimeout(() => tick(), 5000).unref?.();      // Serverstart nicht verzögern
  timer = setInterval(() => tick(), TICK_MS);
  timer.unref?.();
}

export function stopWeather() {
  if (timer) clearInterval(timer);
  timer = null;
  started = false;
}

/** Sofort neu laden (Admin). Wartet auf das Ende des Abrufs. */
export async function refreshWeatherNow() {
  if (busy) await busy;
  state.areaAt = 0; // Bereich ebenfalls neu zuordnen
  state.placesAt = 0;
  await tick({ force: true });
  return getWeatherStatus();
}

// ---------------------------------------------------------------------------
// Abfragen für Routen
// ---------------------------------------------------------------------------
export function getWeatherStatus() {
  const cfg = getWeatherConfig();
  const src = (s) => ({
    updatedAt: s.updatedAt || null, ageMinutes: ageMinutes(s.updatedAt), attemptAt: s.attemptAt || null,
    error: s.error || null, resource: s.resource || null, referenceTime: s.referenceTime || null,
    splits: s.splits || 0, // Wetter: geteilte Pakete beim letzten Abruf (0 = Paketgröße passt)
  });
  return {
    enabled: cfg.enabled,
    configFile: weatherConfigFile(),
    configError: weatherConfigError(),
    attribution: cfg.attribution,
    endpoints: { warnings: cfg.warnings.baseUrl, datasets: cfg.datasets.baseUrl },
    area: { name: cfg.area.name, bbox: cfg.area.bbox, gemeindenFilter: cfg.area.gemeindenFilter.length, /* Wetter: Gebiet aus Admin-Panel */ gridPoints: state.grid?.points.length || 0, spacingKm: cfg.area.gridSpacingKm, gemeinden: Object.keys(state.warnings.byGemeinde).length, waters: state.waters.length },
    sources: { warnings: src(state.warnings), measured: src(state.measured), nowcast: src(state.nowcast), forecast: src(state.forecast),
      stations: { ...src(state.stations), count: state.stations.items?.length || 0 } }, // Wetter: TAWES
    busy: !!busy,
  };
}

/** Gemeinden mit Warnungen als GeoJSON (Fläche, wenn Gemeindegrenzen bekannt, sonst Punkt). */
export function getWarningsGeoJSON() {
  const now = new Date();
  const features = Object.values(state.warnings.byGemeinde).map((g) => {
    const active = (g.warnings || []).filter((w) => !w.end || new Date(w.end) >= now);
    const maxLevel = active.reduce((m, w) => Math.max(m, w.level || 0), 0);
    return {
      type: "Feature",
      geometry: g.geometry || { type: "Point", coordinates: [g.lon, g.lat] },
      properties: {
        gemeindeId: g.id, gemeinde: g.name, maxLevel, thunderstorm: g.thunderstorm ?? null,
        warnings: active.map((w) => ({ ...w, active: !w.start || new Date(w.start) <= now })),
      },
    };
  });
  return {
    type: "FeatureCollection", features,
    updatedAt: state.warnings.updatedAt, error: state.warnings.error || null, attribution: getWeatherConfig().attribution,
  };
}

/** Raster mit allen Kennwerten (kompakt: je Kennwert ein Array in Rasterreihenfolge). */
export function getWeatherGrid() {
  if (!state.grid) return null;
  const values = mergedValues(state);
  const out = {};
  for (const key of Object.keys(VALUE_META)) out[key] = values.map((v) => v[key] ?? null);
  const meta = {};
  const fb = nowcastFallback(state); // Wetter: Nowcast ausgefallen -> „nächste 3 h“ aus der Prognose
  for (const [key, m] of Object.entries(VALUE_META)) {
    const fromFc = fb && m.source === "nowcast";
    const s = state[fromFc ? "forecast" : m.source];
    meta[key] = {
      ...m, updatedAt: s.updatedAt || null, referenceTime: s.referenceTime || null, error: s.error || null,
      ...(fromFc ? { label: m.label.replace("(Nowcast)", "(Ersatz: Prognose)"), fallback: `Nowcast ausgefallen (${state.nowcast?.error || "veraltet"}) – Ersatz aus Prognose NWP, gröber` } : {}),
    };
  }
  return {
    dLat: state.grid.dLat, dLon: state.grid.dLon, spacingKm: state.grid.spacingKm,
    points: state.grid.points.map((p) => [p.lon, p.lat]),
    values: out, meta, attribution: getWeatherConfig().attribution,
  };
}

/** Werte am nächsten Rasterpunkt + Warnungen der nächstgelegenen Gemeinde. */
export function getWeatherAt(lat, lon) {
  if (!state.grid) return null;
  const i = nearestIndex(state.grid, lat, lon);
  if (i < 0) return { inside: false };
  const all = mergedValues(state);
  const values = all[i];
  // Wetter: Gemeinde über die Fläche (sonst nächster Punkt), wie bei den Einsatzstellen
  const places = Object.values(state.warnings.byGemeinde).filter((g) => Number.isFinite(g.lat));
  const [inc] = incidentWeather([{ lat, lon }], { grid: state.grid, values: all, places });
  const gemeinde = inc?.gemeinde ? places.find((g) => g.name === inc.gemeinde) : null;
  const cfg = getWeatherConfig();
  const src = (k) => ({ updatedAt: state[k]?.updatedAt || null, referenceTime: state[k]?.referenceTime || null, error: state[k]?.error || null });
  return {
    inside: true, point: state.grid.points[i], values,
    gemeinde: gemeinde ? { name: gemeinde.name, warnings: collectWarnings({ x: gemeinde }) } : null,
    meta: VALUE_META,
    sources: { warnings: src("warnings"), measured: { ...src("measured"), until: state.measured?.until || null }, nowcast: src("nowcast"), forecast: src("forecast") },
    attribution: cfg.attribution,
  };
}

/**
 * Wetter: Warnungen für den Hinweis im Stab (klein, für häufiges Abfragen).
 * key = Warnungs-ID (bleibt bei Aktualisierungen gleich) -> der Client merkt sich die gesehene Stufe.
 */
export function getWeatherAlerts(now = new Date()) {
  const cfg = getWeatherConfig();
  const n = cfg.notify;
  const base = { enabled: cfg.enabled && n.enabled, sound: n.sound, minLevel: n.minLevel, pollSeconds: n.pollSeconds, attribution: cfg.attribution };
  if (!base.enabled) return { ...base, warnings: [], updatedAt: null, error: null };
  const warnings = collectWarnings(state.warnings.byGemeinde, now)
    .filter((w) => (w.level || 0) >= n.minLevel && (w.active || n.includeUpcoming))
    .map((w) => ({
      key: w.id || `${w.type}|${w.start}|${w.end}`,
      typeName: w.typeName, level: w.level, levelName: w.levelName, active: w.active,
      start: w.start, end: w.end, gemeinden: w.gemeinden, text: w.text, recommendations: w.recommendations,
    }));
  return { ...base, warnings, updatedAt: state.warnings.updatedAt || null, error: state.warnings.error || null };
}

/** Wetter: Messstationen (TAWES) als GeoJSON für die Lagekarte. */
export function getStationsGeoJSON() {
  const cfg = getWeatherConfig();
  const st = state.stations;
  return {
    type: "FeatureCollection",
    updatedAt: st.updatedAt || null, error: st.error || null, attribution: cfg.attribution, enabled: cfg.enabled && cfg.stations.enabled,
    features: (st.items || []).map((x) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [x.lon, x.lat] },
      properties: { id: x.id, name: x.name, altitude: x.altitude, time: x.time, values: x.values, precip1h: x.precip1h, precipHistory: x.precipHistory, historyHours: cfg.stations.historyHours },
    })),
  };
}

export function getWeatherSummary() {
  return state.summary || buildSummary(state, getWeatherConfig());
}
