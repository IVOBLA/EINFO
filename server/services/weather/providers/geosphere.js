/**
 * Wetter-Anbieter „geosphere“ (GeoSphere Austria): Warnungen, Rasterwerte (INCA gemessen, Nowcast,
 * Modellprognose NWP) und Messstationen (TAWES). Die Bausteine stehen in ../geosphereClient.js und
 * ../weatherStations.js; hier nur die einheitliche Anbieter-Schnittstelle, Metadaten-Cache und
 * Ausfallerkennung (Modelllauf zu alt).
 *
 * Einstellungen: warnings.*, datasets.* (resource, params …) und stations.* in Config-Modul weather.
 */
import * as gs from "../geosphereClient.js";
import { stationsInArea, stationValues } from "../weatherStations.js";

export const id = "geosphere";

// ---------------------------------------------------------------------------
// Warnungen
// ---------------------------------------------------------------------------
export const warnings = {
  /** Zeitstempel der letzten Änderung (günstige Prüfung) oder null. */
  lastModified: (cfg) => gs.warnLastModified(cfg),
  /** { gemeindeId, gemeinde, warnings: [normalisiert] } für einen Punkt. */
  forPoint: (cfg, lat, lon) => gs.warningsForCoords(cfg, lat, lon),
  /** Zusatz je Gemeinde: Gewitter-Intensität (optional). */
  thunderstorms: (cfg) => gs.thunderstorms(cfg),
};

// ---------------------------------------------------------------------------
// Rasterwerte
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

// Metadaten je Datensatz zwischenspeichern (ändern sich selten; der Nowcast-Metadatenabruf ist langsam).
// Fällt der Abruf aus, gilt der letzte Stand bzw. es geht ohne Prüfung weiter.
const META_TTL_MS = 6 * 3600 * 1000;
const metaCache = new Map();
export function clearMetaCache() { metaCache.clear(); }

async function metadataCached(cfg, ds, key, { force = false } = {}) {
  const id = JSON.stringify([cfg.datasets.baseUrl, ds.type, ds.mode, ds.resource]);
  const hit = metaCache.get(id);
  // gemessen: Datenende höchstens 30 min alt verwenden; mit Prüfung des Modelllaufs im Abruftakt erneuern
  const ttl = key === "measured" ? Math.min(META_TTL_MS, 30 * 60e3)
    : key === "nowcast" || ds.maxRunAgeMinutes > 0 ? Math.min(META_TTL_MS, (ds.refreshMinutes || 15) * 60e3) : META_TTL_MS;
  if (!force && hit && Date.now() - hit.at < ttl) return { meta: hit.meta, note: null };
  try {
    const meta = await gs.datasetMetadata(cfg, ds);
    metaCache.set(id, { meta, at: Date.now() });
    return { meta, note: null };
  } catch (err) {
    // gemessen: abgelaufenes Datenende NICHT weiterverwenden – ohne Metadaten endet das Fenster „jetzt“
    const reuse = key === "measured" ? null : hit?.meta || null;
    console.warn(`[weather] ${ds.resource}: Metadaten ${err.message} – ${reuse ? "letzter Stand" : "ohne Metadaten"} weiter`);
    return { meta: reuse, note: `Metadaten ${err.message}` };
  }
}

/**
 * Zeitreihen eines Datensatzes für die Rasterpunkte.
 * Rückgabe: { ts, params, until, note } – ts.series je Punkt mit den Parameternamen aus ds.params;
 * params = Zuordnung Kennwert -> Name (für die Auswertung in weatherGrid.js).
 * Fehler mit err.outage = true: Anbieter liefert keinen neuen Modelllauf (Ersatz verwenden).
 */
export async function fetchDataset(cfg, key, ds, points, { now = new Date(), outage = false } = {}) {
  const { meta, note } = await metadataCached(cfg, ds, key, { force: outage });
  try {
    const available = metaParamNames(meta);
    if (available) {
      const missing = Object.values(ds.params).filter((n) => n && !available.includes(n));
      if (missing.length) throw new Error(`Parameter ${missing.join(", ")} gibt es im Datensatz ${ds.resource} nicht (Config-Modul weather prüfen; vorhanden: ${available.join(", ")})`);
    }
    // liefert GeoSphere keinen neuen Modelllauf (Ausfall beim Anbieter), hängen die Datenabfragen –
    // dann nicht alle Pakete in die Zeitüberschreitung laufen lassen, sondern klar melden
    const lastRun = meta?.last_forecast_reftime ? new Date(meta.last_forecast_reftime) : null;
    if (ds.maxRunAgeMinutes > 0 && lastRun && Number.isFinite(lastRun.getTime())
      && Date.now() - lastRun.getTime() > ds.maxRunAgeMinutes * 60e3) {
      const t = lastRun.toLocaleString("de-AT", { timeZone: "Europe/Vienna", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
      const e = new Error(`GeoSphere liefert seit ${t} keinen neuen Modelllauf (Ausfall beim Anbieter)${key === "nowcast" ? " – nächste 3 h aus der Prognose" : ""}`);
      e.outage = true;
      throw e;
    }
    let ts, until = null;
    if (key === "measured") {
      const metaEndAt = metaEnd(meta);
      const end = metaEndAt && metaEndAt < now ? metaEndAt : now;
      const start = new Date(end.getTime() - ds.hours * 3600e3 + 1000); // genau `hours` Stundenwerte
      ts = await gs.timeseries(cfg, ds, points, { start, end });
      until = ts.timestamps.at(-1) || end.toISOString();
    } else {
      ts = await gs.timeseries(cfg, ds, points);
    }
    if (ts.splits) console.warn(`[weather] ${ds.resource}: ${ts.splits}× Zeitüberschreitung, Paket geteilt (maxPointsPerRequest/timeoutMs prüfen)`);
    return { ts, params: ds.params, until, note, label: ds.resource };
  } catch (err) {
    if (note) err.message += ` (${note})`;
    throw err;
  }
}

/** Bezeichnung des Datensatzes (Status, Fehlertexte). */
export const datasetLabel = (cfg, key, ds) => ds.resource;

// ---------------------------------------------------------------------------
// Messstationen (TAWES)
// ---------------------------------------------------------------------------
const AREA_REFRESH_MS = 24 * 3600 * 1000;

/**
 * Stationen im Gebiet mit aktuellen Werten. cache = { list, listKey, listAt } je Quelle (wird hier gepflegt).
 * Rückgabe: Liste wie stationValues (+ historyError).
 */
export async function loadStations(cfg, _src, bbox, cache) {
  const key = JSON.stringify([bbox, cfg.stations.stationIds, cfg.stations.resource, cfg.stations.mode, cfg.datasets.baseUrl]);
  if (key !== cache.listKey || !cache.list?.length || Date.now() - (cache.listAt || 0) > AREA_REFRESH_MS) {
    cache.list = await stationsInArea(cfg, bbox);
    cache.listKey = key;
    cache.listAt = Date.now();
  }
  const items = await stationValues(cfg, cache.list);
  return Object.assign(items.map((x) => ({ ...x, stepMinutes: 10 })), { historyError: items.historyError || null });
}
