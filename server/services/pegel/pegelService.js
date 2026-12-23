import {createHash} from "node:crypto";
import { inAiBbox, validAiBbox } from "../aiGeographicScope.mjs";
import { checkRegionalRefresh, isRegionalRefreshCancelled } from "../../utils/regionalRefreshCancellation.mjs";
/**
 * Pegel-Dienst: lädt die aktuellen Pegelstände aus der/den aktiven Quelle(n) (sources/: Land Kärnten,
 * allgemeines GeoJSON, WFS eHYD …) für das Gebiet, ordnet sie den Einzugsgebieten zu, berechnet den
 * Trend aus dem Verlauf (von der Quelle mitgeliefert + eigene Abrufe) und den Gebietsniederschlag
 * oberhalb des Pegels (Wetter-Raster). Ablage unter server/data/pegel/:
 *   pegel_cache.json – letzter Stand + Verlauf (überbrückt Neustart und Internetausfall)
 *   pegel_ai.json    – Zusammenfassung für die KI (Chatbot liest diese Datei)
 * KEINE Abflussprognose – nur gemessene Werte, unverändert mit Quelle.
 */
import fs from "node:fs/promises";
import path from "node:path";
import {
  initPegelConfig, getPegelConfig, pegelConfigFile, pegelConfigError, effectivePegelConfig, pegelDefaults, readUserPegelConfig, updatePegelConfig,
} from "./pegelConfig.js";
import { inBbox } from "./pegelClient.js";
import { loadSource, rawSource } from "./sources/index.js";
import { initPegelAreas, gaugeCatchments } from "./pegelAreas.js";
import { deepMerge, getWeatherConfig } from "../weather/weatherConfig.js";
import { getWeatherGrid } from "../weather/weatherService.js";
import { writeFileAtomic } from "../../utils/atomicFile.mjs";

const TICK_MS = 60 * 1000;
const RETRY_AFTER_ERROR_MS = 10 * 60 * 1000;
const CATCHMENT_REFRESH_MS = 24 * 3600 * 1000;

let dir = "";
let timer = null;
let busy = null;
let retryAfterMaintenance = false;
let started = false;
let runBackground = fn => fn();

const emptyState = () => ({
  updatedAt: null, attemptAt: null, error: null, sources: {},
  gauges: [], history: {}, catchments: {}, catchKey: "", catchAt: 0, disabled: false,
});
let state = emptyState();

const nowIso = () => new Date().toISOString();
const r1 = (v) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 10) / 10);

/** Gebiet: eigenes Rechteck oder das Wetter-Gebiet, jeweils mit Rand. */
export function pegelBbox(cfg, weatherBbox) {
  const b = cfg.area.bbox || (cfg.area.useWeatherArea ? weatherBbox : null);
  if (!b) return null;
  const [w, s, e, n] = b;
  const dLat = cfg.area.marginKm / 111.32;
  const dLon = cfg.area.marginKm / (111.32 * Math.cos((((s + n) / 2) * Math.PI) / 180));
  return [w - dLon, s - dLat, e + dLon, n + dLat];
}

/**
 * Verlauf ergänzen und auf historyHours kürzen. Punkte: der mitgelieferte Verlauf der Quelle (g.series)
 * und der aktuelle Wert. Gleicher Zeitpunkt = ein Eintrag (fehlende Werte werden ergänzt).
 */
export function addHistory(history, gauges, { historyHours, now = Date.now() }) {
  const next = {};
  const keep = now - historyHours * 3600e3;
  for (const g of gauges) {
    const byTime = new Map((history[g.id] || []).map((x) => [x[0], [...x]]));
    const pts = [...(g.series || [])];
    if (g.level !== null || g.flow !== null) pts.push([g.time || new Date(now).toISOString(), g.level, g.flow]);
    for (const [t, lv, fl] of pts) {
      const row = byTime.get(t) || [t, null, null];
      if (lv !== null && lv !== undefined) row[1] = lv;
      if (fl !== null && fl !== undefined) row[2] = fl;
      byTime.set(t, row);
    }
    next[g.id] = [...byTime.values()].filter((x) => Date.parse(x[0]) >= keep).sort((a, b) => a[0].localeCompare(b[0]));
  }
  return next;
}

/**
 * Trend des Wasserstands über windowMinutes: { deltaCm, minutes, direction } oder null.
 * Der Verlauf wird als Treppe gelesen: Wert zu Fensterbeginn = letzter bekannter Wert davor. Das passt zu
 * komprimierten Verläufen (Land Kärnten speichert nur Änderungen sowie Anfang/Ende gleichbleibender
 * Strecken) ebenso wie zu den eigenen Abrufen. Liegt kein Wert vor dem Fensterbeginn, zählt der älteste
 * Wert, wenn er mindestens das halbe Fenster zurückliegt.
 */
export function trendOf(list, { windowMinutes, steadyCm }) {
  const d = stepDelta(list, 1, windowMinutes);
  if (!d) return null;
  const deltaCm = r1(d.last - d.ref);
  const direction = Math.abs(deltaCm) < steadyCm ? "gleichbleibend" : deltaCm > 0 ? "steigend" : "fallend";
  return { deltaCm, minutes: d.minutes, direction };
}

/** Wert am Ende und zu Fensterbeginn (Treppe) einer Spalte des Verlaufs: { last, ref, minutes } oder null. */
function stepDelta(list, col, windowMinutes) {
  const pts = (list || []).filter((x) => x[col] !== null && x[col] !== undefined);
  if (pts.length < 2) return null;
  const last = pts.at(-1);
  const tLast = Date.parse(last[0]);
  const target = tLast - windowMinutes * 60e3;
  let ref = null;
  for (const x of pts.slice(0, -1)) if (Date.parse(x[0]) <= target) ref = x;
  let refTime = target;
  if (!ref) {
    ref = pts[0];
    refTime = Date.parse(ref[0]);
    if (tLast - refTime < (windowMinutes / 2) * 60e3) return null;
  }
  return { last: last[col], ref: ref[col], minutes: Math.round((tLast - refTime) / 60e3) };
}

/**
 * Trend des Abflusses über windowMinutes (gleiche Treppen-Logik wie trendOf, Spalte Abfluss):
 * { deltaFlow (m³/s), deltaPct, minutes, direction } oder null. Gleichbleibend unter steadyFlowPct % des Ausgangswerts.
 */
export function flowTrendOf(list, { windowMinutes, steadyFlowPct = 5 }) {
  const d = stepDelta(list, 2, windowMinutes);
  if (!d) return null;
  const deltaFlow = Math.round((d.last - d.ref) * 1000) / 1000;
  const deltaPct = d.ref > 0 ? Math.round((deltaFlow / d.ref) * 1000) / 10 : null;
  const steady = deltaPct === null ? Math.abs(deltaFlow) < 0.001 : Math.abs(deltaPct) < steadyFlowPct;
  return { deltaFlow, deltaPct, minutes: d.minutes, direction: steady ? "gleichbleibend" : deltaFlow > 0 ? "steigend" : "fallend" };
}

/** Abfluss lesbar runden: unter 1 m³/s zwei, unter 10 eine Nachkommastelle, sonst ganze Zahl. */
export function fmtFlow(q) {
  if (q === null || q === undefined || !Number.isFinite(q)) return null;
  return Math.abs(q) < 1 ? Math.round(q * 100) / 100 : Math.abs(q) < 10 ? Math.round(q * 10) / 10 : Math.round(q);
}

/** Nächster Hochwasser-Kennwert über dem aktuellen Wert: { label: "HQ1", value, unit } oder null. */
export function nextThreshold(g) {
  const th = g.thresholds;
  if (!th) return null;
  const cur = th.basis === "level" ? g.level : g.flow;
  if (cur === null || cur === undefined) return null;
  const next = Object.entries(th.values).map(([n, v]) => [Number(n), v]).sort((a, b) => a[0] - b[0]).find(([, v]) => v > cur);
  return next ? { label: `${th.prefix}${next[0]}`, value: next[1], unit: th.basis === "level" ? "cm" : "m³/s" } : null;
}

function catchmentPrecip(c, grid) {
  if (!c?.indices?.length || !grid) return null;
  const mean = (key) => {
    const vals = c.indices.map((i) => grid.values?.[key]?.[i]).filter((v) => v !== null && v !== undefined && Number.isFinite(v));
    return vals.length ? r1(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
  };
  const coverage = c.catchmentKm2 ? Math.min(1, (c.indices.length * grid.spacingKm ** 2) / c.catchmentKm2) : null;
  return { precip24h: mean("precip24h"), precip3h: mean("precip3h"), precip48h: mean("precip48h"), coverage: coverage === null ? null : Math.round(coverage * 100) / 100 };
}

const fmtTime = (iso) => {
  if (!iso) return "?";
  try { return new Date(iso).toLocaleString("de-AT", { timeZone: "Europe/Vienna", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); }
  catch { return iso; }
};
const v = (x, unit) => (x === null || x === undefined ? "–" : `${x} ${unit}`);
const where = (g) => [g.water, g.kind === "See" ? "See" : null].filter(Boolean).join(", ");

/** Fehlertext, wenn eine erreichbare Quelle keinen Pegel im Gebiet liefert (sonst null). */
export function pegelAreaError(loaded, inArea) {
  if (inArea > 0) return null;
  return loaded > 0
    ? `keine der ${loaded} Messstellen liegt im eingestellten Gebiet – Pegelquelle/Bundesland bzw. Gebiet prüfen`
    : "Quelle lieferte keine Messstellen";
}

/** Zusammenfassung (für Karte, Status und KI). */
export function buildPegelSummary(st, cfg, grid = null, now = new Date()) {
  const gauges = st.gauges.map((g) => {
    const c = st.catchments[g.id] || null;
    return {
      ...g,
      trend: trendOf(st.history[g.id], cfg.trend),
      flowTrend: flowTrendOf(st.history[g.id], cfg.trend), // Trend des Abflusses (m³/s)
      display: cfg.display.value === "flow" && g.flow !== null && g.flow !== undefined ? "flow" : "level", // Kartenbeschriftung
      next: nextThreshold(g),
      catchmentKm2: c?.catchmentKm2 ?? null,
      basinWater: c?.basinWater ?? null,
      precip: catchmentPrecip(c, grid),
      ageMinutes: g.time ? Math.round((now - new Date(g.time)) / 60e3) : null,
    };
  }).sort((a, b) => (b.cls.level - a.cls.level) || String(a.water || "").localeCompare(String(b.water || ""), "de") || a.name.localeCompare(b.name, "de"));

  const hints = [];
  for (const g of gauges) {
    const w = where(g);
    // Starker Anstieg des Abflusses (m³/s, relativ) – auch bei bereits erhöhter Wasserführung melden
    const flowRise = g.flowTrend?.direction === "steigend" && g.flowTrend.deltaPct !== null && g.flowTrend.deltaPct >= cfg.trend.risingFlowPct
      ? `Abfluss steigt um ${fmtFlow(g.flowTrend.deltaFlow)} m³/s (+${Math.round(g.flowTrend.deltaPct)} %) in ${g.flowTrend.minutes} min auf ${fmtFlow(g.flow)} m³/s`
      : "";
    if (g.cls.level >= 1) {
      hints.push(`Pegel ${g.name}${w ? ` (${w})` : ""}: Wasserführung ${g.cls.label}${g.trend ? `, ${g.trend.direction}` : ""}${flowRise ? `; ${flowRise}` : ""}`);
    } else if (flowRise) {
      hints.push(`Pegel ${g.name}${w ? ` (${w})` : ""}: ${flowRise}`);
    } else if (g.trend?.direction === "steigend" && g.trend.deltaCm >= 10) hints.push(`Pegel ${g.name}${w ? ` (${w})` : ""}: steigt um ${g.trend.deltaCm} cm in ${g.trend.minutes} min`);
  }

  const active = cfg.source.map((n) => cfg.sources[n]).filter(Boolean);
  const lines = [];
  lines.push(`PEGEL (${cfg.attribution}; Abruf ${fmtTime(st.updatedAt)})`);
  if (st.error) lines.push(`ACHTUNG: letzter Abruf fehlgeschlagen (${st.error}) – angezeigt wird der letzte erfolgreiche Stand.`);
  if (!gauges.length) lines.push("Keine Pegel im Gebiet (oder noch keine Daten).");
  if (hints.length) { lines.push("Hinweise:"); for (const h of hints) lines.push(`- ${h}`); }
  if (gauges.length) {
    lines.push("Pegel im Gebiet (Abfluss mit Mittelwert und Trend; Wasserstand mit Trend; Wasserführung, nächster Kennwert; Messzeit; Einzugsgebiet oberhalb; Gebietsniederschlag oberhalb 24 h gemessen / 3 h / 48 h):");
    const sign = (x) => (x > 0 ? "+" : "");
    for (const g of gauges) {
      const lt = g.trend ? `${g.trend.direction} (${sign(g.trend.deltaCm)}${g.trend.deltaCm} cm in ${g.trend.minutes} min)` : "Trend –";
      const ft = g.flowTrend ? `${g.flowTrend.direction} (${sign(g.flowTrend.deltaFlow)}${fmtFlow(g.flowTrend.deltaFlow)} m³/s${g.flowTrend.deltaPct !== null ? `, ${sign(g.flowTrend.deltaPct)}${g.flowTrend.deltaPct} %` : ""} in ${g.flowTrend.minutes} min)` : "Trend –";
      const pr = g.precip ? `${v(g.precip.precip24h, "mm")} / ${v(g.precip.precip3h, "mm")} / ${v(g.precip.precip48h, "mm")}` : "–";
      const old = g.ageMinutes === null || g.ageMinutes > 180 ? ` – ACHTUNG Messung ${g.ageMinutes === null ? "ohne Zeit" : `vor ${Math.round(g.ageMinutes / 60)} h`}, nicht aktuell` : "";
      const mean = g.mean ? ` (${g.mean.label} ${g.mean.value} ${g.thresholds?.basis === "level" ? "cm" : "m³/s"})` : "";
      const nx = g.next ? `, ${g.next.label} bei ${g.next.value} ${g.next.unit}` : "";
      const w = where(g);
      const hasFlow = g.flow !== null && g.flow !== undefined;
      // Flusspegel: Abfluss zuerst (Bezug der HQ-Stufe); Seepegel: nur Wasserstand
      const vals = hasFlow
        ? `Abfluss ${v(fmtFlow(g.flow), "m³/s")}${g.thresholds?.basis === "level" ? "" : mean}, ${ft}; Wasserstand ${v(g.level, "cm")}, ${lt}`
        : `Wasserstand ${v(g.level, "cm")}${g.thresholds?.basis === "level" ? mean : ""}, ${lt}`;
      lines.push(`- ${g.name}${w ? ` (${w})` : ""}: ${vals}; ${g.cls.label || "–"}${nx}; ${fmtTime(g.time)}` +
        `; ${g.catchmentKm2 ? `${g.catchmentKm2} km²` : "–"}; ${pr}${old}`);
    }
  }
  lines.push(`Hinweis: ${cfg.disclaimer}`);
  for (const h of [...new Set(active.map((s) => s.hint).filter(Boolean))]) lines.push(h);

  return {
    generatedAt: new Date(now).toISOString(),
    attribution: cfg.attribution, attributionUrl: cfg.attributionUrl,
    sources: cfg.source,
    updatedAt: st.updatedAt, error: st.error,
    gauges: gauges.map(({ series, ...g }) => g), hints, text: lines.join("\n"),
  };
}

// ---------------------------------------------------------------------------
// Ablage
// ---------------------------------------------------------------------------
async function loadCache() {
  try {
    const raw = JSON.parse(await fs.readFile(path.join(dir, "pegel_cache.json"), "utf8"));
    if (raw && typeof raw === "object") state = { ...emptyState(), ...raw, sources: raw.sources && typeof raw.sources === "object" ? raw.sources : {} };
    // Cache aus der Zeit vor den Quellen (ohne source je Pegel) verwerfen – Kennungen haben sich geändert
    if (state.gauges.some((g) => !g.source)) { state.gauges = []; state.history = {}; state.catchments = {}; state.catchKey = ""; }
  } catch { /* noch kein Cache */ }
}

function catchmentKey(gauges,grid,enabled){
  return createHash("sha256").update(JSON.stringify([gauges.map(g=>[g.id,g.lon,g.lat]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))),
    grid?.points||[],grid?.spacingKm||0,enabled])).digest("hex");
}

async function save(cfg) {
  try {
    await fs.mkdir(dir, { recursive: true });
    await writeFileAtomic(path.join(dir, "pegel_cache.json"), JSON.stringify(state));
    const summary = buildPegelSummary(state, cfg, await safeGrid());
    const ai = { ...cfg.ai, enabled: cfg.enabled && cfg.ai.enabled };
    await writeFileAtomic(path.join(dir, "pegel_ai.json"), JSON.stringify({ ...summary, disabled: !cfg.enabled, ai }, null, 1));
  } catch (err) {
    console.warn("[pegel] Ablage fehlgeschlagen:", err.message);
  }
}

async function safeGrid() { try { return await getWeatherGrid(); } catch { return null; } }

// ---------------------------------------------------------------------------
// Abruf
// ---------------------------------------------------------------------------
async function refresh(cfg) {
  state.attemptAt = nowIso();
  const bbox = pegelBbox(cfg, !cfg.area.bbox && cfg.area.useWeatherArea ? (await getWeatherConfig()).area.bbox : null);
  const ctx = { http: cfg.http, classes: cfg.classes };
  const errors = [...cfg.sourceErrors];
  let gauges = [];
  let anyOk = false, areaErrors = 0;
  for (const name of cfg.source) {
    checkRegionalRefresh();
    const src = cfg.sources[name];
    const st = state.sources[name] || {};
    st.attemptAt = state.attemptAt;
    try {
      if (src.error) throw new Error(src.error);
      const res = await loadSource(name, src, ctx);
      const inArea = bbox ? inBbox(res.gauges, bbox) : res.gauges;
      // A reachable source without any gauge in the configured area is not
      // "green": typically the wrong regional source (e.g. Kärnten source for
      // another Bundesland) or a wrong area. Report it, keep the fetch time.
      const areaError = pegelAreaError(res.gauges.length, inArea.length);
      Object.assign(st, { updatedAt: nowIso(), error: areaError, total: res.total, count: inArea.length, fields: res.fields, variant: res.variant || null });
      if (areaError) { errors.push(`${name}: ${areaError}`); areaErrors++; }
      gauges.push(...inArea);
      anyOk = true;
    } catch (err) {
      checkRegionalRefresh();
      st.error = err.message;
      errors.push(`${name}: ${err.message}`);
      console.warn(`[pegel] ${name}:`, err.message);
      gauges.push(...state.gauges.filter((g) => g.source === name)); // letzter Stand dieser Quelle bleibt
    }
    state.sources[name] = st;
  }
  checkRegionalRefresh();
  // nicht mehr aktive Quellen entfernen
  for (const n of Object.keys(state.sources)) if (!cfg.source.includes(n)) delete state.sources[n];

  state.history = addHistory(state.history, gauges, { historyHours: cfg.trend.historyHours });
  state.gauges = gauges.map(({ series, ...g }) => g); // Verlauf steckt in history
  if (anyOk) state.updatedAt = nowIso();
  state.error = errors.length ? errors.join(" | ") : null;
  // Area/configuration findings do not improve with faster polling; only
  // real fetch/config-source errors use the shortened retry interval.
  state.retryFast = errors.length > areaErrors;
  if (!cfg.source.length && !errors.length) state.error = "keine Pegel-Quelle aktiv";

  // Einzugsgebiete: bei geänderter Pegelliste/Raster, sonst einmal täglich
  try {
    const grid = await safeGrid();
    const pts0 = grid?.points || [];
    const key = catchmentKey(state.gauges,grid,cfg.catchment.enabled);
    if (cfg.catchment.enabled && (key !== state.catchKey || Date.now() - state.catchAt > CATCHMENT_REFRESH_MS)) {
      const pts = pts0.map(([lon, lat]) => ({ lon, lat }));
      state.catchments = Object.fromEntries(await gaugeCatchments(state.gauges, pts));
      state.catchKey = key;
      state.catchAt = Date.now();
    } else if (!cfg.catchment.enabled) {
      state.catchments = {};
    }
  } catch (err) {
    console.warn("[pegel] Einzugsgebiete:", err.message);
  }
}

function isDue(cfg, now = Date.now()) {
  const ms = (iso) => (iso ? Date.parse(iso) || 0 : 0);
  const active = JSON.stringify(cfg.source);
  if (state.activeKey !== active) return true; // Quelle umgeschaltet -> sofort laden
  if (state.retryFast ?? state.error) return now - ms(state.attemptAt) >= Math.min(cfg.refreshMinutes * 60e3, RETRY_AFTER_ERROR_MS);
  return now - ms(state.updatedAt) >= cfg.refreshMinutes * 60e3;
}

async function runCycle({ force = false } = {}) {
  const cfg = await getPegelConfig();
  if (!cfg.enabled) {
    if (!state.disabled) { state = { ...emptyState(), disabled: true }; await save(cfg); }
    return;
  }
  state.disabled = false;
  if (force || isDue(cfg)) {
    await refresh(cfg);
    checkRegionalRefresh();
    state.activeKey = JSON.stringify(cfg.source);
    await save(cfg);
  }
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
  })).catch((err) => console.warn("[pegel] Abruf fehlgeschlagen:", err.message)).finally(() => { busy = null; });
  return busy;
}

export async function startPegel({ dataDir, runBackground: run = fn => fn(), configStore }) {
  runBackground = run;
  if (started) return;
  started = true;
  dir = path.join(dataDir, "pegel");
  initPegelConfig({store:configStore});
  initPegelAreas(dataDir);
  await loadCache();
  setTimeout(() => tick(), 8000).unref?.();
  timer = setInterval(() => tick(), TICK_MS);
  timer.unref?.();
}

export function stopPegel() { if (timer) clearInterval(timer); timer = null; started = false; }

export async function refreshPegelNow() {
  if (busy) await busy;
  state.catchAt = 0;
  await getPegelConfig();
  await tick({ force: true });
  return getPegelStatus();
}

// ---------------------------------------------------------------------------
// Abfragen für Routen
// ---------------------------------------------------------------------------
const sourceView = (name, s) => ({ name, type: s.type, label: s.label, url: s.url, kind: s.kind, attribution: s.attribution, error: s.error });

export async function getPegelStatus() {
  const cfg = await getPegelConfig();
  return {
    enabled: cfg.enabled, configFile: pegelConfigFile(), configError: pegelConfigError() || (cfg.sourceErrors.join("; ") || null),
    attribution: cfg.attribution,
    source: cfg.source,
    sources: Object.fromEntries(cfg.source.map((n) => [n, { ...sourceView(n, cfg.sources[n]), ...(state.sources[n] || {}) }])),
    available: Object.entries(cfg.sources).map(([n, s]) => sourceView(n, s)),
    updatedAt: state.updatedAt, attemptAt: state.attemptAt, error: state.error,
    gauges: state.gauges.length,
    withCatchment: Object.keys(state.catchments || {}).length,
    bbox: pegelBbox(cfg, !cfg.area.bbox && cfg.area.useWeatherArea ? (await getWeatherConfig()).area.bbox : null), busy: !!busy,
  };
}

export async function getPegelGeoJSON() {
  const cfg = await getPegelConfig();
  const s = buildPegelSummary(cfg.enabled?{...state,gauges:state.gauges.filter(g=>cfg.source.includes(g.source))}:emptyState(), cfg, await safeGrid());
  return {
    type: "FeatureCollection", enabled: cfg.enabled, updatedAt: s.updatedAt, error: s.error,
    attribution: s.attribution, attributionUrl: s.attributionUrl,
    features: s.gauges.map((g) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [g.lon, g.lat] },
      properties: {
        id: g.id, stationId: g.stationId, source: g.source, name: g.name, water: g.water, kind: g.kind,
        // Quellenangabe je Pegel (bei mehreren aktiven Quellen eigener Link je Quelle)
        attribution: cfg.sources[g.source]?.attribution || s.attribution, attributionUrl: cfg.sources[g.source]?.attributionUrl || "",
        time: g.time, level: g.level, flow: g.flow, temp: g.temp ?? null,
        cls: g.cls, mean: g.mean ?? null, next: g.next, trend: g.trend, flowTrend: g.flowTrend, display: g.display,
        catchmentKm2: g.catchmentKm2, precip: g.precip, ageMinutes: g.ageMinutes,
        history: (state.history[g.id] || []).slice(-120),
      },
    })),
  };
}

/** Rohdaten zur Kontrolle der Feldzuordnung (Admin): erste aktive Quelle oder ?source=<name>. */
export async function getPegelRaw(name) {
  const cfg = await getPegelConfig();
  const n = name || cfg.source[0];
  const src = cfg.sources[n];
  if (!src) throw new Error(`Quelle "${n}" ist nicht definiert`);
  return rawSource(n, src, { http: cfg.http, classes: cfg.classes });
}

export async function getScopedPegelSummary(bbox) {
  const cfg=await getPegelConfig();
  if (!validAiBbox(bbox) || !cfg.enabled || !cfg.ai.enabled) return null;
  // Catchment precipitation can contain cells outside the AI area. Recompute
  // with the same raster indices, preserving the original grid alignment.
  const grid=await safeGrid();
  const gauges=state.gauges.filter(g=>cfg.source.includes(g.source)&&inAiBbox(g,bbox));
  const validCatchments=cfg.catchment.enabled && state.catchKey===catchmentKey(state.gauges,grid,true);
  const catchments=Object.fromEntries(gauges.flatMap(g=>{
    const c=state.catchments[g.id];
    if (!c || !grid || !validCatchments) return [];
    return [[g.id,{...c,indices:(c.indices||[]).filter(i=>{const p=grid.points[i];return p&&inAiBbox({lon:p[0],lat:p[1]},bbox);})}]];
  }));
  // Global provider errors may contain totals outside the analysis area.
  const error=state.error?"Pegelabruf fehlgeschlagen oder Daten unvollständig":null;
  return {...buildPegelSummary({...state,gauges,catchments,error},cfg,grid),ai:cfg.ai};
}

export async function getPegelSummary() { const cfg=await getPegelConfig(); return buildPegelSummary(cfg.enabled?{...state,gauges:state.gauges.filter(g=>cfg.source.includes(g.source))}:emptyState(),cfg,await safeGrid()); }

// ---------------------------------------------------------------------------
// Admin: aktive Quelle(n) umschalten
// ---------------------------------------------------------------------------
export async function getPegelSourceAdmin() {
  const cfg = await getPegelConfig();
  return {
    enabled: cfg.enabled,
    source: cfg.source,
    available: Object.entries(cfg.sources).map(([n, s]) => sourceView(n, s)),
    status: Object.fromEntries(Object.entries(state.sources).map(([n, s]) => [n, { updatedAt: s.updatedAt || null, error: s.error || null, count: s.count ?? null }])),
    configFile: pegelConfigFile(), configError: pegelConfigError(),
  };
}

/** body: { source: "name" | ["name", …], enabled? } oder { reset: true } (Standard der Auslieferung). */
export async function setPegelSource(body = {}, actor) {
  const fail = m => { throw Object.assign(new Error(m), {status:400}); };
  await updatePegelConfig(user => {
    const next=structuredClone(user);
    if(body.reset) next.source=pegelDefaults().source;
    else {
      const list = (Array.isArray(body.source) ? body.source : [body.source]).map(x=>String(x??"").trim()).filter(Boolean);
      if(!list.length) fail("mindestens eine Quelle wählen");
      const cfg=effectivePegelConfig(next);
      const unknown=list.filter(n=>!Object.hasOwn(cfg.sources,n));
      if(unknown.length) fail(`unbekannte Quelle: ${unknown.join(", ")}`);
      const broken=list.filter(n=>cfg.sources[n].error);
      if(broken.length) fail(`Quelle fehlerhaft konfiguriert: ${broken.map(n=>`${n} (${cfg.sources[n].error})`).join(", ")}`);
      next.source=list.length===1?list[0]:list;
    }
    if(typeof body.enabled==="boolean")next.enabled=body.enabled;
    return next;
  },actor);
  await refreshPegelNow();
  return getPegelSourceAdmin();
}

// Other operator options (including custom providers) remain available through
// the authenticated Admin API rather than an untracked runtime file.
export async function getPegelSettingsAdmin(){return {settings:await readUserPegelConfig(),defaults:pegelDefaults()};}
export async function setPegelSettingsAdmin(settings,actor,replaceSections=[]){
  const fail=m=>{throw Object.assign(new Error(m),{status:400});};
  if(!settings||typeof settings!=="object"||Array.isArray(settings))fail("Ungültige Pegel-Einstellungen");
  const check=value=>{
    if(!value||typeof value!=="object")return;
    for(const [key,child] of Object.entries(value)){
      if(["__proto__","constructor","prototype"].includes(key))fail("Ungültiger Konfigurationsschlüssel");
      check(child);
    }
  };
  check(settings);
  const d=pegelDefaults();
  for(const key of Object.keys(settings))if(!Object.hasOwn(d,key))fail("Unbekannte Pegel-Einstellung: "+key);
  if(!Array.isArray(replaceSections)||replaceSections.some(k=>typeof k!=="string"||!Object.hasOwn(settings,k)||!Object.hasOwn(d,k)))fail("Ungültige zu ersetzende Pegel-Einstellung");
  // Merge with latest persisted state inside the audited transaction.
  await updatePegelConfig(current=>{
    const next=deepMerge(current,settings);
    for(const k of replaceSections)next[k]=structuredClone(settings[k]);
    const effective=effectivePegelConfig(next);
    if(effective.sourceErrors.length||effective.source.some(n=>effective.sources[n].error)||Object.values(effective.sources).some(s=>s.error)&&replaceSections.includes("sources"))fail("Ungültige aktive Pegelquelle");
    // The chatbot view expects explicit booleans, exactly as used by the server.
    next.enabled=effective.enabled;next.ai=effective.ai;
    return next;
  },actor);
  await refreshPegelNow();
  return getPegelSettingsAdmin();
}

export function resetPegelDbCache() {
  state.catchAt = 0; state.catchKey = ""; state.catchments = {};
}

function etbGauges(cfg){
  if(!cfg.enabled||state.disabled)return [];
  return state.gauges.filter(g=>cfg.source.includes(g.source)&&!state.sources[g.source]?.error);
}
function etbGaugeThresholds(g,metric){
  return g.thresholds?.basis===metric?Object.values(g.thresholds.values).filter(Number.isFinite):[];
}
export async function readPegelEtbRuleOptions(){
  const cfg=await getPegelConfig();
  return etbGauges(cfg).map(g=>({key:String(g.id),station:String(g.stationId??g.id),
    name:g.name,water:g.water,provider:g.source,point:[g.lon,g.lat],
    thresholds:Object.fromEntries(["level","flow"].map(metric=>[metric,etbGaugeThresholds(g,metric)]))}));
}
export async function readPegelEtbObservations(){
  const cfg=await getPegelConfig();
  return etbGauges(cfg)
    .flatMap(g=>["level","flow"].filter(metric=>Number.isFinite(g[metric])).map(metric=>{
      const trend=metric==="level"?trendOf(state.history[g.id],cfg.trend):flowTrendOf(state.history[g.id],cfg.trend);
      return {source:"pegel",metric,station:String(g.stationId??g.id),key:String(g.id),name:g.name,water:g.water,
        provider:g.source,value:g[metric],observedAt:g.time,unit:metric==="level"?"cm":"m³/s",
        thresholds:etbGaugeThresholds(g,metric),
        trend,point:[g.lon,g.lat],area:[]};
    }));
}
