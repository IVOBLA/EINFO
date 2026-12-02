/**
 * Wetter – Gebiet im Admin-Panel festlegen (Karte & Geodaten → Wetter-Gebiet).
 *
 * Zwei Arten:
 *  - "gemeinden": Gemeinden aus PostGIS (einfo.municipalities) wählen. Daraus werden
 *                 area.bbox (umgebendes Rechteck + area.marginKm) und area.gemeindenFilter
 *                 (Warnungen nur für diese Gemeinden) gesetzt.
 *  - "bbox":      Rechteck [West, Süd, Ost, Nord] direkt eingeben (ohne PostGIS möglich);
 *                 der Gemeindefilter wird geleert.
 * Gespeichert wird nur der Abschnitt "area" in server/data/conf/weather.json; alle anderen
 * eigenen Werte bleiben erhalten. Der Wetterdienst übernimmt die Datei beim nächsten Abruf
 * (Änderung der Datei wird erkannt), ein Neustart ist nicht nötig.
 */
import {
  getWeatherConfig, readUserWeatherConfig, writeUserWeatherConfig, weatherDefaults, weatherConfigFile,
} from "./weatherConfig.js";
import { listMunicipalityNames, municipalitiesExtent } from "./weatherAreas.js";
import { makeGrid } from "./weatherGrid.js";

/** Abdeckung der GeoSphere-Rasterdatensätze (INCA/Nowcast/NWP, laut Metadaten) mit kleinem Spielraum. */
export const COVERAGE = { west: 8.1, south: 45.5, east: 17.75, north: 49.5 };
/** Obergrenze Rasterpunkte: bei 25–50 Punkten je Anfrage sonst zu viele Abrufe pro Takt. */
export const MAX_GRID_POINTS = 3000;
const AREA_KEYS = ["name", "bbox", "gridSpacingKm", "marginKm", "gemeindenFilter"];

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);

function areaView(area) {
  return {
    name: area.name,
    bbox: area.bbox,
    gridSpacingKm: area.gridSpacingKm,
    marginKm: area.marginKm,
    gemeindenFilter: area.gemeindenFilter,
    mode: area.gemeindenFilter.length ? "gemeinden" : "bbox",
    gridPoints: makeGrid(area.bbox, area.gridSpacingKm).points.length,
  };
}

/** Aktueller Stand für das Panel (inkl. Gemeindeliste, falls PostGIS verfügbar). */
export async function getAreaAdmin({ listNames = listMunicipalityNames } = {}) {
  const cfg = getWeatherConfig();
  const d = weatherDefaults();
  let user = {};
  let userError = null;
  try { user = readUserWeatherConfig(); } catch (err) { userError = `weather.json fehlerhaft: ${err.message}`; }
  return {
    area: areaView(cfg.area),
    defaults: { name: d.area.name, bbox: d.area.bbox, gridSpacingKm: d.area.gridSpacingKm, marginKm: d.area.marginKm },
    custom: isObj(user.area) && AREA_KEYS.some((k) => user.area[k] !== undefined),
    municipalities: await listNames(), // null = PostGIS/Gemeindegrenzen nicht verfügbar
    limits: { coverage: COVERAGE, maxGridPoints: MAX_GRID_POINTS, gridSpacingKm: [1, 20], marginKm: [0, 30] },
    configFile: weatherConfigFile(),
    configError: userError,
  };
}

function fail(msg) { const e = new Error(msg); e.status = 400; throw e; }

function checkBbox(b) {
  if (!Array.isArray(b) || b.length !== 4 || !b.every((x) => Number.isFinite(Number(x)))) fail("Rechteck: vier Zahlen (West, Süd, Ost, Nord) angeben");
  const [w, s, e, n] = b.map(Number);
  if (!(w < e && s < n)) fail("Rechteck: West muss kleiner als Ost und Süd kleiner als Nord sein");
  if (w < COVERAGE.west || e > COVERAGE.east || s < COVERAGE.south || n > COVERAGE.north) {
    fail(`Rechteck liegt außerhalb der GeoSphere-Daten (Länge ${COVERAGE.west}–${COVERAGE.east}, Breite ${COVERAGE.south}–${COVERAGE.north})`);
  }
  return [w, s, e, n].map((x) => Math.round(x * 1e4) / 1e4);
}

function numIn(v, [min, max], label) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) fail(`${label}: Wert zwischen ${min} und ${max} angeben`);
  return n;
}

/**
 * Gebiet speichern. body: { reset } oder
 *   { mode: "gemeinden", name, gemeinden: [Name], marginKm, gridSpacingKm }
 *   { mode: "bbox",      name, bbox: [W,S,O,N], gridSpacingKm }
 */
export async function saveAreaAdmin(body = {}, { extent = municipalitiesExtent } = {}) {
  let user;
  try { user = readUserWeatherConfig(); }
  catch (err) { fail(`weather.json ist fehlerhaft und wird nicht überschrieben: ${err.message}`); }
  if (!isObj(user)) user = {};
  const area = isObj(user.area) ? { ...user.area } : {};

  if (body.reset === true) {
    for (const k of AREA_KEYS) delete area[k];
  } else {
    const name = String(body.name ?? "").trim().slice(0, 80);
    if (!name) fail("Bezeichnung des Gebiets angeben (z. B. „Bezirk Feldkirchen“)");
    const gridSpacingKm = numIn(body.gridSpacingKm, [1, 20], "Rasterweite (km)");
    let bbox;
    let gemeindenFilter = [];
    let marginKm = area.marginKm;

    if (body.mode === "gemeinden") {
      const names = [...new Set((Array.isArray(body.gemeinden) ? body.gemeinden : []).map((x) => String(x).trim()).filter(Boolean))];
      if (!names.length) fail("Mindestens eine Gemeinde auswählen");
      marginKm = numIn(body.marginKm, [0, 30], "Rand (km)");
      let ext;
      try { ext = await extent(names, marginKm); }
      catch (err) { fail(`PostGIS nicht erreichbar: ${err.message}`); }
      if (!ext) fail("Gemeindegrenzen fehlen in PostGIS (einfo.municipalities) – Rechteck verwenden");
      const missing = names.filter((n) => !ext.found.some((f) => f.toLowerCase() === n.toLowerCase()));
      if (missing.length || !ext.bbox) fail(`Gemeinde(n) nicht gefunden: ${missing.join(", ") || names.join(", ")}`);
      bbox = checkBbox(ext.bbox);
      gemeindenFilter = ext.found;
    } else if (body.mode === "bbox") {
      bbox = checkBbox(body.bbox);
    } else {
      fail("Art des Gebiets fehlt (gemeinden oder bbox)");
    }

    const points = makeGrid(bbox, gridSpacingKm).points.length;
    if (points > MAX_GRID_POINTS) fail(`Zu viele Rasterpunkte (${points}, höchstens ${MAX_GRID_POINTS}) – Rasterweite erhöhen oder Gebiet verkleinern`);
    if (points < 1) fail("Gebiet zu klein für die Rasterweite");

    Object.assign(area, { name, bbox, gridSpacingKm, gemeindenFilter });
    if (marginKm !== undefined) area.marginKm = marginKm;
    // Eigene Warn-Abfragepunkte (Liste) hätten Vorrang vor dem neuen Gebiet -> wieder automatisch
    // (Gemeinden im Gebiet aus PostGIS bzw. Abtastung des Rechtecks)
    delete area.warningPoints;
  }

  const next = { ...user };
  if (Object.keys(area).length) next.area = area; else delete next.area;
  writeUserWeatherConfig(next);
  return areaView(getWeatherConfig().area);
}
