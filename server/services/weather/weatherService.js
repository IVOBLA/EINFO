import { scopeWeatherState } from "./weatherAiScope.js";
import {projectWeatherEtb,regionalForecastWindows} from "./weatherEtbObservations.js";
import { checkRegionalRefresh, isRegionalRefreshCancelled } from "../../utils/regionalRefreshCancellation.mjs";
/**
 * Wetterdienst: lädt Warnungen, gemessene Werte, Nowcast, Modellprognose und Messstationen regelmäßig
 * für den konfigurierten Bereich – beim jeweils eingestellten Anbieter (providers/: GeoSphere Austria,
 * Open-Meteo, GeoJSON-Stationsquellen wie Land Kärnten) –, hält sie im Speicher und
 * legt sie unter server/data/weather/ ab:
 *   weather_cache.json – letzter Stand (überbrückt Neustart und Internetausfall)
 *   weather_ai.json    – Zusammenfassung für die KI (Chatbot liest diese Datei)
 * Läuft unabhängig von der KI (auch bei EINFO_AI_ENABLED=0).
 */
import fs from "node:fs/promises";
import path from "node:path";
import { initWeatherConfig, getWeatherConfig, weatherConfigFile } from "./weatherConfig.js";
import { gridProvider, warningProvider, loadStationSource, clearMetaCache, PROVIDER_LABELS } from "./providers/index.js"; // Wetter: Anbieter
import { makeGrid, sameGridPoints, subsetGrid, evalMeasured, evalNowcast, evalForecast, areaBlocks, nearestIndex, shortSeries } from "./weatherGrid.js";
import { gridIndicesInMunicipalities, initWeatherAreas, matchesGemeindenFilter, municipalitiesInBbox, waterMemberships } from "./weatherAreas.js";
import { buildSummary, mergedValues, VALUE_META, collectWarnings, ageMinutes, nowcastFallback } from "./weatherSummary.js";
import { writeFileAtomic } from "../../utils/atomicFile.mjs";
import { readActiveIncidents, incidentWeather } from "./weatherIncidents.js"; // Wetter an den Einsatzstellen

const TICK_MS = 60 * 1000;
const AREA_REFRESH_MS = 24 * 3600 * 1000;    // Gemeinden/Einzugsgebiete einmal täglich neu zuordnen
const RETRY_AFTER_ERROR_MS = 10 * 60 * 1000; // nach Fehler frühestens in 10 min erneut
const WARN_REQUEST_GAP_MS = 150;              // Abstand zwischen Einzelabfragen der Warn-API

let cacheDir = "";
let readBoard; // gemeinsamer operativer Snapshot
let timer = null;
let busy = null;
let retryAfterMaintenance = false;
let started = false;
let runBackground = fn => fn();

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

  stations: { updatedAt: null, attemptAt: null, error: null, items: [], bySource: {} }, // Wetter: Messstationen je Quelle
  summary: null,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nowIso = () => new Date().toISOString();

function geoKeyOf(cfg) {
  const a = cfg.area;
  return JSON.stringify([a.bbox, a.gridSpacingKm, a.warningPoints, a.warningSampleKm, a.gemeindenFilter, a.marginKm, cfg.waters]);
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
  const oldGrid = state.grid;
  let grid = makeGrid(cfg.area.bbox, cfg.area.gridSpacingKm);
  // Gebiet über Gemeinden: nur Rasterzellen über den gewählten Gemeinden (+ Rand), nicht das ganze Rechteck
  if (cfg.area.gemeindenFilter.length) {
    const keep = await gridIndicesInMunicipalities(grid, cfg.area.gemeindenFilter, cfg.area.marginKm);
    if (keep?.length) grid = subsetGrid(grid, keep);
    // Zuschnitt vorübergehend nicht möglich (PostGIS weg): bisheriges Raster desselben Gebiets behalten
    else if (!changed && oldGrid?.points?.length) grid = oldGrid;
  }
  state.grid = grid;
  // Messwerte/Prognosen sind je Rasterindex abgelegt: bei anderen Rasterpunkten verwerfen, auch wenn das Gebiet
  // gleich geblieben ist (z. B. Zuschnitt erstmals möglich)
  const gridChanged = changed || !sameGridPoints(oldGrid, grid);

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
    // Gemeindezuordnung gilt nur für den alten Bereich
    state.places = {};
    state.placesAt = 0;
    state.warnings.byGemeinde = {};
  }
  if (gridChanged) for (const k of ["measured", "nowcast", "forecast"]) state[k] = emptySource();
  state.geoKey = key;
  state.areaAt = Date.now();
  console.log(`[weather] Bereich: ${state.grid.points.length} Rasterpunkte, ${state.candidates.length} Warn-Abfragepunkte, ${state.waters.length} Einzugsgebiete`);
}

// ---------------------------------------------------------------------------
// Warnungen
// ---------------------------------------------------------------------------

async function refreshWarnings(cfg, { force = false } = {}) {
  const w = state.warnings;
  w.attemptAt = nowIso();
  let lastModified = null;
  const prov = warningProvider(cfg.providers.warnings);
  if (!prov) { w.error = `Warnungen: Anbieter „${cfg.providers.warnings}“ unbekannt`; return true; }
  try { lastModified = await prov.lastModified(cfg); } catch { checkRegionalRefresh(); /* dann voll abfragen, wenn fällig */ }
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
    checkRegionalRefresh();
    try {
      const r = await prov.forPoint(cfg, p.lat, p.lon);
      ok++;
      if (!r.gemeindeId || byGemeinde[r.gemeindeId]) continue;
      const name = r.gemeinde || p.name || r.gemeindeId;
      // Name laut GeoSphere („St. Urban“) oder laut Gemeindeliste des Abfragepunkts („Sankt Urban“)
      if (!matchesGemeindenFilter(cfg.area.gemeindenFilter, r.gemeinde, p.name)) continue;
      const place = places[r.gemeindeId] || { id: r.gemeindeId, name, lat: p.lat, lon: p.lon, geometry: p.geometry || null };
      places[r.gemeindeId] = place;
      byGemeinde[r.gemeindeId] = { ...place, warnings: r.warnings };
    } catch (err) {
      checkRegionalRefresh();
      failed++;
      lastErr = err;
    }
    await sleep(WARN_REQUEST_GAP_MS);
  }
  checkRegionalRefresh();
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
    const storms = prov.thunderstorms ? await prov.thunderstorms(cfg) : {};
    for (const [id, g] of Object.entries(byGemeinde)) g.thunderstorm = storms[id] ?? null;
  } catch { checkRegionalRefresh(); /* optional */ }

  w.byGemeinde = byGemeinde;
  w.updatedAt = nowIso();
  w.lastModified = lastModified;
  w.error = failed ? `${failed} Abfrage(n) fehlgeschlagen (${lastErr.message}) – dort letzter Stand` : null;
  return true;
}

// ---------------------------------------------------------------------------
// Datensätze
// ---------------------------------------------------------------------------
/** Für Tests bzw. nach Änderung der Adressen: Metadaten (GeoSphere) neu laden. */
export function clearWeatherMetaCache() { clearMetaCache(); }

/**
 * Datensatz beim eingestellten Anbieter abrufen und auswerten. Ausfall beim Anbieter (err.outage):
 * „nächste 3 h“ kommen ersatzweise aus der Prognose (nowcastFallback).
 */
async function refreshDataset(cfg, key) {
  const ds = cfg.datasets[key];
  const src = state[key];
  const provName = cfg.providers[key];
  const prov = gridProvider(provName);
  src.attemptAt = nowIso();
  src.provider = provName;
  src.maxRunAgeMinutes = provName === "geosphere" ? ds.maxRunAgeMinutes : 0; // Prüfung Modelllauf nur bei GeoSphere
  const label = provName === "geosphere" ? ds.resource : `${PROVIDER_LABELS[provName] || provName} ${key}`;
  src.resource = label;
  try {
    if (!prov) throw new Error(`Anbieter „${provName}“ unbekannt`);
    const now = new Date();
    const res = await prov.fetchDataset(cfg, key, ds, state.grid.points, { now, outage: src.outage === true });
    const ts = res.ts;
    const dsEval = { ...ds, params: res.params || ds.params };
    let values, blocks;
    if (key === "measured") values = evalMeasured(ts, dsEval);
    else if (key === "nowcast") values = evalNowcast(ts, dsEval, now);
    else {
      values = evalForecast(ts, dsEval, now);
      src.pointBlocks = areaBlocks(ts, dsEval, { now, hours: ds.hours, includePoints: true });
      blocks = src.pointBlocks.map(({points, ...block}) => block);
      src.short = shortSeries(ts, dsEval, now, 12); // Wetter: Ersatz für den Nowcast (nächste 3 h zur Anzeigezeit)
    }
    Object.assign(src, {
      updatedAt: nowIso(), error: null, outage: false, values, until: res.until || null, splits: ts.splits || 0,
      observedAt: key==="measured" ? res.until || ts.timestamps.at(-1) : ts.referenceTime || null,
      etbWindows: key==="measured" ? undefined : regionalForecastWindows(ts,dsEval,key,now),
      referenceTime: ts.referenceTime || null, resource: res.label || label, modelOnly: res.modelOnly === true,
      firstStep: ts.timestamps[0] || null, lastStep: ts.timestamps.at(-1) || null,
      blocks: blocks || src.blocks,
    });
    return true;
  } catch (err) {
    checkRegionalRefresh();
    if (err.outage) src.outage = true; // Ersatz (Prognose) sofort verwenden, nicht erst nach Ablauf der Altersgrenze
    src.error = `${label}: ${err.message}`;
    console.warn("[weather]", src.error);
    return true; // Fehler ist eine Zustandsänderung (Status/KI-Datei aktualisieren)
  }
}

// ---------------------------------------------------------------------------
// Messstationen (TAWES)
// ---------------------------------------------------------------------------
/** Fehlertext je Stationsquelle: Verlauf-Fehler oder keine Station im Wettergebiet (z. B. Landesquelle eines anderen Bundeslands). */
export function stationSourceError(list) {
  if (!list.length) return "keine Messstationen im Wettergebiet – Stationsquelle/Bundesland bzw. Gebiet prüfen";
  return list.historyError || null;
}

async function refreshStations(cfg) {
  const st = state.stations;
  st.attemptAt = nowIso();
  st.bySource = st.bySource || {};
  const errors = [...(cfg.providerErrors || [])];
  const items = [];
  for (const name of cfg.providers.stations) {
    checkRegionalRefresh();
    const b = st.bySource[name] || (st.bySource[name] = { items: [], list: [], listKey: "", listAt: 0 });
    b.attemptAt = st.attemptAt;
    try {
      const list = await loadStationSource(cfg, name, cfg.area.bbox, b);
      Object.assign(b, { items: [...list], updatedAt: nowIso(), error: stationSourceError(list) });
      if (b.error) errors.push(`${name}: ${b.error}`);
    } catch (err) {
      checkRegionalRefresh();
      b.error = err.message;
      errors.push(`${name}: ${err.message}`);
      console.warn(`[weather] Stationen ${name}:`, err.message);
    }
    // bei Fehler bleibt der letzte Stand dieser Quelle (die Messzeit zeigt das Alter)
    items.push(...(b.items || []).map((x) => ({ ...x, source: x.source || name })));
  }
  for (const n of Object.keys(st.bySource)) if (!cfg.providers.stations.includes(n)) delete st.bySource[n];
  // Aktualität nach der neuesten MESSUNG, nicht nach dem Abruf (ein erfolgreicher Abruf kann alte Werte liefern)
  const times = items.map((x) => Date.parse(x.time || "")).filter(Number.isFinite);
  const measuredAt = times.length ? new Date(Math.max(...times)).toISOString() : null;
  const anyOk = Object.values(st.bySource).some((b) => b.updatedAt === st.attemptAt);
  // Empty-area findings are configuration issues: report them, but keep the
  // regular interval instead of the shortened retry after fetch errors.
  const emptyArea = Object.values(st.bySource).filter((b) => b.updatedAt === st.attemptAt && !(b.items || []).length).length;
  Object.assign(st, { items, measuredAt, error: errors.length ? errors.join(" | ") : null, retryFast: errors.length > emptyArea, resource: cfg.providers.stations.join(", ") });
  if (anyOk) st.updatedAt = nowIso();
  return true;
}

// ---------------------------------------------------------------------------
// Takt
// ---------------------------------------------------------------------------
const msOf = (iso) => (iso ? new Date(iso).getTime() || 0 : 0);

/** Fällig: regulär nach refreshMinutes, nach einem Fehler spätestens nach 10 min erneut. */
export function isDue(src, minutes, now = Date.now()) {
  if (src.retryFast ?? src.error) return now - msOf(src.attemptAt) >= Math.min(minutes * 60e3, RETRY_AFTER_ERROR_MS);
  return now - msOf(src.updatedAt) >= minutes * 60e3;
}

/** Wetter abgeschaltet: gespeicherte Werte leeren, damit Karte und KI nichts Altes mehr zeigen. */
async function applyDisabled(cfg) {
  if (state.disabled) return;
  state.warnings = { updatedAt: null, attemptAt: null, lastModified: null, error: null, byGemeinde: {} };
  for (const k of ["measured", "nowcast", "forecast"]) state[k] = emptySource();
  state.incidents = []; // Wetter: auch die Einsatzstellen-Werte entfernen

  state.stations = { updatedAt: null, attemptAt: null, error: null, items: [], bySource: {} }; // Wetter: Messstationen
  state.disabled = true;
  await saveCache(cfg);
}

async function runCycle({ force = false } = {}) {
  const cfg = (await getWeatherConfig());
  if (!cfg.enabled) { await applyDisabled(cfg); return; }
  state.disabled = false;
  let changed = false;
  if (!state.grid || geoKeyOf(cfg) !== state.geoKey || Date.now() - state.areaAt > AREA_REFRESH_MS) {
    await prepareArea(cfg);
    changed = true;
  }
  if (cfg.providers.warnings === "none" && (Object.keys(state.warnings.byGemeinde || {}).length || state.warnings.error)) {
    state.warnings = { updatedAt: null, attemptAt: null, lastModified: null, error: null, byGemeinde: {} }; // Wetter: Warnungen abgewählt
    changed = true;
  }
  if (cfg.warnings.enabled && cfg.providers.warnings !== "none") {
    const checked = state.warnings.checkedAt ? new Date(state.warnings.checkedAt).getTime() : 0;
    const attempted = state.warnings.attemptAt ? new Date(state.warnings.attemptAt).getTime() : 0;
    if (force || Date.now() - Math.max(checked, attempted) >= cfg.warnings.checkMinutes * 60e3) {
      changed = (await refreshWarnings(cfg, { force })) || changed;
    }
  }
  for (const key of ["measured", "nowcast", "forecast"]) {
    checkRegionalRefresh();
    const ds = cfg.datasets[key];
    // Wetter: Anbieter „none“ bzw. abgeschaltet -> keine Werte (nicht den alten Stand weiter zeigen)
    if (!ds.enabled || cfg.providers[key] === "none") {
      if (state[key].values?.length || state[key].error) { state[key] = emptySource(); changed = true; }
      continue;
    }
    // Wetter: Anbieter umgeschaltet -> alte Werte verwerfen und sofort neu laden
    const switched = state[key].provider && state[key].provider !== cfg.providers[key];
    if (switched) state[key] = emptySource();
    if (force || switched || isDue(state[key], ds.refreshMinutes)) changed = (await refreshDataset(cfg, key)) || changed;
  }
  // Wetter: aktive Einsätze (neu/geändert/erledigt) -> Zusammenfassung für Dialog und KI neu schreiben
  checkRegionalRefresh();
  const incidents = cfg.incidents.enabled
    ? await readActiveIncidents(readBoard, { columns: cfg.incidents.columns, max: cfg.incidents.maxIncidents }) : [];
  if (JSON.stringify(incidents) !== JSON.stringify(state.incidents)) { state.incidents = incidents; changed = true; }

  // Wetter: Messstationen (Quellen aus providers.stations)
  const stKey = JSON.stringify(cfg.providers.stations);
  const stSwitched = state.stations.sourcesKey !== undefined && state.stations.sourcesKey !== stKey; // Quellen umgeschaltet
  state.stations.sourcesKey = stKey;
  if (cfg.stations.enabled && (force || stSwitched || isDue(state.stations, cfg.stations.refreshMinutes))) {
    changed = (await refreshStations(cfg)) || changed;
  } else if (!cfg.stations.enabled && state.stations.items?.length) {
    state.stations = { ...state.stations, items: [], updatedAt: null, error: null };
    changed = true;
  }
  checkRegionalRefresh();
  if (changed || !state.summary) await saveCache(cfg);
}

function tick(opts) {
  if (busy) return busy;
  busy = Promise.resolve(runBackground(async () => {
    const cycleOpts = retryAfterMaintenance ? { ...opts, force: true } : opts;
    retryAfterMaintenance = false;
    try { await runCycle(cycleOpts); }
    catch (err) {
      if (!isRegionalRefreshCancelled()) throw err;
      // The scheduler's next admitted cycle refreshes even if the aborted
      // attempt already advanced a provider's attempt timestamp.
      retryAfterMaintenance = true;
    }
  }))
    .catch((err) => console.warn("[weather] Abruf fehlgeschlagen:", err.message))
    .finally(() => { busy = null; });
  return busy;
}

export async function startWeather({ dataDir, runBackground: run = fn => fn(), configStore, readOperationalBoard }) {
  runBackground = run;
  if (started) return;
  started = true;
  cacheDir = path.join(dataDir, "weather");
  readBoard = readOperationalBoard;
  initWeatherConfig({configStore});
  initWeatherAreas(dataDir);
  await loadCache();
  try { state.summary = buildSummary(state, (await getWeatherConfig())); } catch { /* leerer Stand */ }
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
export async function getWeatherStatus() {
  const cfg = (await getWeatherConfig());
  const src = (s) => ({
    updatedAt: s.updatedAt || null, ageMinutes: ageMinutes(s.updatedAt), attemptAt: s.attemptAt || null,
    error: s.error || null, resource: s.resource || null, referenceTime: s.referenceTime || null, provider: s.provider || null,
    splits: s.splits || 0, // Wetter: geteilte Pakete beim letzten Abruf (0 = Paketgröße passt)
  });
  return {
    enabled: cfg.enabled,
    configFile: weatherConfigFile(),
    configError: null,
    attribution: cfg.attribution,
    endpoints: { warnings: cfg.warnings.baseUrl, datasets: cfg.datasets.baseUrl },
    providers: cfg.providers, providerErrors: cfg.providerErrors || [], // Wetter: Anbieter je Aufgabe
    area: { name: cfg.area.name, bbox: cfg.area.bbox, gemeindenFilter: cfg.area.gemeindenFilter.length, /* Wetter: Gebiet aus Admin-Panel */ gridPoints: state.grid?.points.length || 0, spacingKm: cfg.area.gridSpacingKm, gemeinden: Object.keys(state.warnings.byGemeinde).length, waters: state.waters.length },
    sources: { warnings: src(state.warnings), measured: src(state.measured), nowcast: src(state.nowcast), forecast: src(state.forecast),
      stations: { ...src(state.stations), count: state.stations.items?.length || 0,
        bySource: Object.fromEntries(Object.entries(state.stations.bySource || {}).map(([n, b]) => [n, { updatedAt: b.updatedAt || null, error: b.error || null, count: b.items?.length || 0 }])) } }, // Wetter: Messstationen je Quelle
    busy: !!busy,
  };
}

/** Gemeinden mit Warnungen als GeoJSON (Fläche, wenn Gemeindegrenzen bekannt, sonst Punkt). */
export async function getWarningsGeoJSON() {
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
    updatedAt: state.warnings.updatedAt, error: state.warnings.error || null, attribution: (await getWeatherConfig()).attribution,
  };
}

/** Raster mit allen Kennwerten (kompakt: je Kennwert ein Array in Rasterreihenfolge). */
export async function getWeatherGrid() {
  const cfg=await getWeatherConfig();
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
    values: out, meta, attribution: cfg.attribution,
  };
}

/** Werte am nächsten Rasterpunkt + Warnungen der nächstgelegenen Gemeinde. */
export async function getWeatherAt(lat, lon) {
  if (!state.grid) return null;
  const i = nearestIndex(state.grid, lat, lon);
  if (i < 0) return { inside: false };
  const all = mergedValues(state);
  const values = all[i];
  // Wetter: Gemeinde über die Fläche (sonst nächster Punkt), wie bei den Einsatzstellen
  const places = Object.values(state.warnings.byGemeinde).filter((g) => Number.isFinite(g.lat));
  const [inc] = incidentWeather([{ lat, lon }], { grid: state.grid, values: all, places });
  const gemeinde = inc?.gemeinde ? places.find((g) => g.name === inc.gemeinde) : null;
  const cfg = (await getWeatherConfig());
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
export async function getWeatherAlerts(now = new Date()) {
  const cfg = (await getWeatherConfig());
  const n = cfg.notify;
  const base = { enabled: cfg.enabled && n.enabled, sound: n.sound, minLevel: n.minLevel, pollSeconds: n.pollSeconds, attribution: cfg.attribution };
  if (!base.enabled) return { ...base, warnings: [], updatedAt: null, error: null };
  const warnings = collectWarnings(state.warnings.byGemeinde, now)
    .filter((w) => (w.level || 0) >= n.minLevel && (w.active || n.includeUpcoming))
    .map((w) => ({
      key: w.id || `${w.type}|${w.start}|${w.end}`,
      type:w.type, impacts:w.impacts, meteoText:w.meteoText,
      typeName: w.typeName, level: w.level, levelName: w.levelName, active: w.active,
      start: w.start, end: w.end, gemeinden: w.gemeinden, text: w.text, recommendations: w.recommendations,
    }));
  return { ...base, warnings, updatedAt: state.warnings.updatedAt || null, error: state.warnings.error || null };
}

/** Wetter: Messstationen (TAWES) als GeoJSON für die Lagekarte. */
export async function getStationsGeoJSON() {
  const cfg = (await getWeatherConfig());
  const st = state.stations;
  return {
    type: "FeatureCollection",
    updatedAt: st.updatedAt || null, error: st.error || null, attribution: cfg.attribution, enabled: cfg.enabled && cfg.stations.enabled,
    features: (st.items || []).map((x) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [x.lon, x.lat] },
      properties: { id: x.id, source: x.source || null, name: x.name, altitude: x.altitude, time: x.time, values: x.values, stepMinutes: x.stepMinutes || 10, extra: x.extra || [], precip1h: x.precip1h, precipHistory: x.precipHistory, historyHours: cfg.stations.historyHours },
    })),
  };
}

export function getScopedWeatherSummary(bbox, cfg) {
  if (!bbox || !cfg.enabled || !cfg.ai.enabled) return null;
  const scoped = scopeWeatherState(state.geoKey === geoKeyOf(cfg) ? state : {...state,grid:null,waters:[],warnings:{},measured:{},nowcast:{},forecast:{},stations:{},incidents:[]},bbox);
  const result = buildSummary(scoped,{...cfg,scoped:true, area:{...cfg.area,bbox,name:"KI-Analysebereich"}});
  return {...result, ai:cfg.ai};
}

export async function getWeatherSummary() {
  const cfg=await getWeatherConfig();
  return buildSummary(state,cfg);
}

export function resetWeatherDbCache() {
  state.geoKey = ""; state.areaAt = 0; state.placesAt = 0;
  state.grid = null; state.candidates = []; state.places = {}; state.waters = [];
  state.warnings = { updatedAt: null, attemptAt: null, lastModified: null, error: null, byGemeinde: {} };
  state.summary = null;
}

export async function readWeatherEtbObservations(){return projectWeatherEtb(state,await getWeatherConfig());}
