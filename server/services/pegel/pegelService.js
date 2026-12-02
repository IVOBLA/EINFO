/**
 * Pegel-Dienst: lädt die aktuellen Pegelstände (WFS BMLUK/eHYD) für das Gebiet, ordnet sie den
 * Einzugsgebieten zu, berechnet den Trend aus den eigenen Abrufen und den Gebietsniederschlag
 * oberhalb des Pegels (Wetter-Raster). Ablage unter server/data/pegel/:
 *   pegel_cache.json – letzter Stand + Verlauf (überbrückt Neustart und Internetausfall)
 *   pegel_ai.json    – Zusammenfassung für die KI (Chatbot liest diese Datei)
 * KEINE Abflussprognose – nur gemessene Werte, unverändert mit Quelle.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { initPegelConfig, getPegelConfig, pegelConfigFile, pegelConfigError } from "./pegelConfig.js";
import { fetchWfs, resolveFields, normalizeGauges, inBbox } from "./pegelClient.js";
import { initPegelAreas, gaugeCatchments } from "./pegelAreas.js";
import { getWeatherConfig } from "../weather/weatherConfig.js";
import { getWeatherGrid } from "../weather/weatherService.js";
import { writeFileAtomic } from "../../utils/atomicFile.mjs";

const TICK_MS = 60 * 1000;
const RETRY_AFTER_ERROR_MS = 10 * 60 * 1000;
const CATCHMENT_REFRESH_MS = 24 * 3600 * 1000;

let dir = "";
let timer = null;
let busy = null;
let started = false;

const emptyState = () => ({
  updatedAt: null, attemptAt: null, error: null, fields: null, totalFeatures: 0, wfsVariant: null,
  gauges: [], history: {}, catchments: {}, catchKey: "", catchAt: 0, disabled: false,
});
let state = emptyState();
let summary = null;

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

/** Verlauf ergänzen (nur neue Messzeitpunkte) und auf historyHours kürzen. */
export function addHistory(history, gauges, { historyHours, now = Date.now() }) {
  const next = {};
  const keep = now - historyHours * 3600e3;
  for (const g of gauges) {
    const list = (history[g.id] || []).filter((x) => Date.parse(x[0]) >= keep);
    const t = g.time || new Date(now).toISOString();
    if ((g.level !== null || g.flow !== null) && !list.some((x) => x[0] === t)) list.push([t, g.level, g.flow]);
    list.sort((a, b) => a[0].localeCompare(b[0]));
    next[g.id] = list;
  }
  return next;
}

/** Trend des Wasserstands über windowMinutes: { deltaCm, minutes, direction } oder null. */
export function trendOf(list, { windowMinutes, steadyCm }) {
  const pts = (list || []).filter((x) => x[1] !== null && x[1] !== undefined);
  if (pts.length < 2) return null;
  const last = pts.at(-1);
  const target = Date.parse(last[0]) - windowMinutes * 60e3;
  // ältester Wert, der höchstens 1,5 × Fenster zurückliegt und am nächsten am Fensteranfang liegt
  let ref = null, bd = Infinity;
  for (const x of pts.slice(0, -1)) {
    const t = Date.parse(x[0]);
    if (Date.parse(last[0]) - t > windowMinutes * 1.5 * 60e3) continue;
    const d = Math.abs(t - target);
    if (d < bd) { bd = d; ref = x; }
  }
  if (!ref) return null;
  const deltaCm = r1(last[1] - ref[1]);
  const minutes = Math.round((Date.parse(last[0]) - Date.parse(ref[0])) / 60e3);
  const direction = Math.abs(deltaCm) < steadyCm ? "gleichbleibend" : deltaCm > 0 ? "steigend" : "fallend";
  return { deltaCm, minutes, direction };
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

/** Zusammenfassung (für Karte, Status und KI). */
export function buildPegelSummary(st, cfg, grid = null, now = new Date()) {
  const gauges = st.gauges.map((g) => {
    const c = st.catchments[g.id] || null;
    return {
      ...g,
      trend: trendOf(st.history[g.id], cfg.trend),
      catchmentKm2: c?.catchmentKm2 ?? null,
      basinWater: c?.basinWater ?? null,
      precip: catchmentPrecip(c, grid),
      ageMinutes: g.time ? Math.round((now - new Date(g.time)) / 60e3) : null,
    };
  }).sort((a, b) => (b.cls.level - a.cls.level) || String(a.water || "").localeCompare(String(b.water || ""), "de") || a.name.localeCompare(b.name, "de"));

  const hints = [];
  for (const g of gauges) {
    if (g.cls.level >= 1) hints.push(`Pegel ${g.name}${g.water ? ` (${g.water})` : ""}: Wasserführung ${g.cls.label}${g.trend ? `, ${g.trend.direction}` : ""}`);
    else if (g.trend?.direction === "steigend" && g.trend.deltaCm >= 10) hints.push(`Pegel ${g.name}${g.water ? ` (${g.water})` : ""}: steigt um ${g.trend.deltaCm} cm in ${g.trend.minutes} min`);
  }

  const lines = [];
  lines.push(`PEGEL (${cfg.attribution}; Abruf ${fmtTime(st.updatedAt)})`);
  if (st.error) lines.push(`ACHTUNG: letzter Abruf fehlgeschlagen (${st.error}) – angezeigt wird der letzte erfolgreiche Stand.`);
  if (!gauges.length) lines.push("Keine Pegel im Gebiet (oder noch keine Daten).");
  if (hints.length) { lines.push("Hinweise:"); for (const h of hints) lines.push(`- ${h}`); }
  if (gauges.length) {
    lines.push("Pegel im Gebiet (Wasserstand; Trend; Abfluss; Wasserführung; Messzeit; Einzugsgebiet oberhalb; Gebietsniederschlag oberhalb 24 h gemessen / 3 h / 48 h):");
    for (const g of gauges) {
      const tr = g.trend ? `${g.trend.direction} (${g.trend.deltaCm > 0 ? "+" : ""}${g.trend.deltaCm} cm in ${g.trend.minutes} min)` : "Trend –";
      const pr = g.precip ? `${v(g.precip.precip24h, "mm")} / ${v(g.precip.precip3h, "mm")} / ${v(g.precip.precip48h, "mm")}` : "–";
      const old = g.ageMinutes === null || g.ageMinutes > 180 ? ` – ACHTUNG Messung ${g.ageMinutes === null ? "ohne Zeit" : `vor ${Math.round(g.ageMinutes / 60)} h`}, nicht aktuell` : "";
      lines.push(`- ${g.name}${g.water ? ` (${g.water})` : ""}: ${v(g.level, "cm")}; ${tr}; ${v(g.flow, "m³/s")}; ${g.cls.label || "–"}; ${fmtTime(g.time)}` +
        `; ${g.catchmentKm2 ? `${g.catchmentKm2} km²` : "–"}; ${pr}${old}`);
    }
  }
  lines.push("Hinweis: Gemessene Pegelstände (vorläufige Rohdaten), KEINE Abflussprognose. Offizielle Hochwasserprognosen und -warnungen kommen vom Hydrographischen Dienst Kärnten.");

  return {
    generatedAt: new Date(now).toISOString(),
    attribution: cfg.attribution, attributionUrl: cfg.attributionUrl,
    updatedAt: st.updatedAt, error: st.error, fields: st.fields,
    gauges, hints, text: lines.join("\n"),
  };
}

// ---------------------------------------------------------------------------
// Ablage
// ---------------------------------------------------------------------------
async function loadCache() {
  try {
    const raw = JSON.parse(await fs.readFile(path.join(dir, "pegel_cache.json"), "utf8"));
    if (raw && typeof raw === "object") state = { ...emptyState(), ...raw };
  } catch { /* noch kein Cache */ }
}

async function save(cfg) {
  try {
    await fs.mkdir(dir, { recursive: true });
    await writeFileAtomic(path.join(dir, "pegel_cache.json"), JSON.stringify(state));
    summary = buildPegelSummary(state, cfg, safeGrid());
    const ai = { ...cfg.ai, enabled: cfg.enabled && cfg.ai.enabled };
    await writeFileAtomic(path.join(dir, "pegel_ai.json"), JSON.stringify({ ...summary, disabled: !cfg.enabled, ai }, null, 1));
  } catch (err) {
    console.warn("[pegel] Ablage fehlgeschlagen:", err.message);
  }
}

function safeGrid() { try { return getWeatherGrid(); } catch { return null; } }

// ---------------------------------------------------------------------------
// Abruf
// ---------------------------------------------------------------------------
async function refresh(cfg) {
  state.attemptAt = nowIso();
  try {
    const fc = await fetchWfs(cfg);
    const fields = resolveFields(cfg, fc.features);
    const missing = ["id", "level"].filter((k) => !fields[k]);
    if (missing.length) {
      const sample = Object.keys(fc.features[0]?.properties || {}).join(", ");
      throw new Error(`Attribut(e) ${missing.join(", ")} nicht erkannt – in pegel.json unter fields eintragen (vorhanden: ${sample || "keine"})`);
    }
    const bbox = pegelBbox(cfg, getWeatherConfig().area.bbox);
    const all = normalizeGauges(cfg, fc, fields);
    const gauges = bbox ? inBbox(all, bbox) : all;
    state.gauges = gauges;
    state.fields = fields;
    state.totalFeatures = fc.features.length;
    state.wfsVariant = fc.variant || null; // welche Abfragevariante funktioniert hat (JSON/GML, WFS-Version)
    state.history = addHistory(state.history, gauges, { historyHours: cfg.trend.historyHours });
    state.updatedAt = nowIso();
    state.error = null;

    // Einzugsgebiete: bei geänderter Pegelliste/Raster, sonst einmal täglich
    const grid = safeGrid();
    // Schlüssel mit Pegel-Koordinaten und Rasterlage: verschiebt sich das Wetter-Gebiet (gleiche Punktzahl),
    // zeigen die gespeicherten Rasterindizes sonst auf falsche Orte
    const pts0 = grid?.points || [];
    const key = JSON.stringify([gauges.map((g) => [g.id, g.lon, g.lat]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      pts0.length, grid?.spacingKm || 0, pts0[0] || null, pts0.at(-1) || null, cfg.catchment.enabled]);
    if (cfg.catchment.enabled && (key !== state.catchKey || Date.now() - state.catchAt > CATCHMENT_REFRESH_MS)) {
      const pts = (grid?.points || []).map(([lon, lat]) => ({ lon, lat }));
      state.catchments = Object.fromEntries(await gaugeCatchments(gauges, pts));
      state.catchKey = key;
      state.catchAt = Date.now();
    } else if (!cfg.catchment.enabled) {
      state.catchments = {};
    }
  } catch (err) {
    state.error = err.message;
    console.warn("[pegel]", err.message);
  }
}

function isDue(cfg, now = Date.now()) {
  const ms = (iso) => (iso ? Date.parse(iso) || 0 : 0);
  if (state.error) return now - ms(state.attemptAt) >= Math.min(cfg.wfs.refreshMinutes * 60e3, RETRY_AFTER_ERROR_MS);
  return now - ms(state.updatedAt) >= cfg.wfs.refreshMinutes * 60e3;
}

async function runCycle({ force = false } = {}) {
  const cfg = getPegelConfig();
  if (!cfg.enabled) {
    if (!state.disabled) { state = { ...emptyState(), disabled: true }; await save(cfg); }
    return;
  }
  state.disabled = false;
  if (force || isDue(cfg)) { await refresh(cfg); await save(cfg); }
  else summary = buildPegelSummary(state, cfg, safeGrid()); // Niederschlag des Wetters laufend nachführen (nur im Speicher)
}

function tick(opts) {
  if (busy) return busy;
  busy = runCycle(opts).catch((err) => console.warn("[pegel] Abruf fehlgeschlagen:", err.message)).finally(() => { busy = null; });
  return busy;
}

export async function startPegel({ dataDir }) {
  if (started) return;
  started = true;
  dir = path.join(dataDir, "pegel");
  initPegelConfig(dataDir);
  initPegelAreas(dataDir);
  await loadCache();
  try { summary = buildPegelSummary(state, getPegelConfig(), safeGrid()); } catch { /* leer */ }
  setTimeout(() => tick(), 8000).unref?.();
  timer = setInterval(() => tick(), TICK_MS);
  timer.unref?.();
}

export function stopPegel() { if (timer) clearInterval(timer); timer = null; started = false; }

export async function refreshPegelNow() {
  if (busy) await busy;
  state.catchAt = 0;
  await tick({ force: true });
  return getPegelStatus();
}

// ---------------------------------------------------------------------------
// Abfragen für Routen
// ---------------------------------------------------------------------------
export function getPegelStatus() {
  const cfg = getPegelConfig();
  return {
    enabled: cfg.enabled, configFile: pegelConfigFile(), configError: pegelConfigError(),
    attribution: cfg.attribution, wfs: cfg.wfs.url, typeNames: cfg.wfs.params.TYPENAMES || null,
    updatedAt: state.updatedAt, attemptAt: state.attemptAt, error: state.error,
    fields: state.fields, totalFeatures: state.totalFeatures, gauges: state.gauges.length, wfsVariant: state.wfsVariant,
    withCatchment: Object.keys(state.catchments || {}).length,
    bbox: pegelBbox(cfg, getWeatherConfig().area.bbox), busy: !!busy,
  };
}

export function getPegelGeoJSON() {
  const cfg = getPegelConfig();
  const s = summary || buildPegelSummary(state, cfg, safeGrid());
  return {
    type: "FeatureCollection", enabled: cfg.enabled, updatedAt: s.updatedAt, error: s.error,
    attribution: s.attribution, attributionUrl: s.attributionUrl,
    features: s.gauges.map((g) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [g.lon, g.lat] },
      properties: {
        id: g.id, name: g.name, water: g.water, time: g.time, level: g.level, flow: g.flow,
        cls: g.cls, trend: g.trend, catchmentKm2: g.catchmentKm2, precip: g.precip, ageMinutes: g.ageMinutes,
        history: (state.history[g.id] || []).slice(-48),
      },
    })),
  };
}

/** Rohdaten zur Kontrolle der Attributnamen (Admin): erkannte Felder + erstes Feature. */
export async function getPegelRaw() {
  const cfg = getPegelConfig();
  const fc = await fetchWfs(cfg);
  return { url: cfg.wfs.url, variant: fc.variant || null, fields: resolveFields(cfg, fc.features), count: fc.features.length, sample: fc.features.slice(0, 2) };
}

export function getPegelSummary() { return summary || buildPegelSummary(state, getPegelConfig(), safeGrid()); }
