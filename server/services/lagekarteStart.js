/**
 * Lagekarte – Startansicht: wohin die Lagekarte beim Öffnen springt.
 *
 * Die Lagekarte (lagekarte.info) öffnet ohne angemeldetes Konto immer am Bodensee (47,48° N / 9,76° O).
 * ESAS stellt hier die gewünschte Ansicht bereit; server/public/esas/lagekarte-start.js setzt sie beim
 * Öffnen, solange die Karte noch auf ihrer Ausgangsansicht steht (ein geladenes Projekt oder eine
 * Verschiebung durch den Benutzer hat Vorrang).
 *
 * Einstellung: server/data/conf/lagekarte.json → "start" (im Admin-Panel unter Karte & Geodaten):
 *   mode: "area"      = Wetter-Gebiet (Admin-Panel → Wetter-Gebiet, z. B. Bezirk Feldkirchen) – Standard
 *         "incidents" = aktive Einsatzstellen (Board), ohne Einsätze das Wetter-Gebiet
 *         "bbox"      = eigenes Rechteck [West, Süd, Ost, Nord]
 *         "off"       = Lagekarte wie bisher (keine Startansicht)
 *   bbox, maxZoom (höchstens so nah heranzoomen, z. B. bei einer einzelnen Einsatzstelle)
 */
import fs from "node:fs";
import path from "node:path";
import { getWeatherConfig } from "./weather/weatherConfig.js";
import { readActiveIncidents } from "./weather/weatherIncidents.js";

export const MODES = ["area", "incidents", "bbox", "off"];
const DEFAULTS = { mode: "area", bbox: null, maxZoom: 14, incidentColumns: ["neu", "in-bearbeitung"] };
const FALLBACK = { name: "Bezirk Feldkirchen", bbox: [13.8, 46.6, 14.3, 46.92] };

let confFile = "";
let boardFile = "";

export function initLagekarteStart(dataDir) {
  confFile = path.join(dataDir, "conf", "lagekarte.json");
  boardFile = path.join(dataDir, "board.json");
}

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);

export function validBbox(b) {
  if (!Array.isArray(b) || b.length !== 4) return null;
  if (b.some((x) => x === null || x === undefined || (typeof x === "string" && !x.trim()))) return null; // leer ≠ 0
  const n = b.map(Number);
  const [w, s, e, nn] = n;
  return n.every(Number.isFinite) && w < e && s < nn && w >= -180 && e <= 180 && s >= -90 && nn <= 90 ? n : null;
}

/** Einstellung prüfen; ungültige Werte -> Standard. */
export function normalizeStart(raw) {
  const r = isObj(raw) ? raw : {};
  const bbox = validBbox(r.bbox);
  let mode = MODES.includes(r.mode) ? r.mode : DEFAULTS.mode;
  if (mode === "bbox" && !bbox) mode = DEFAULTS.mode;
  const z = Number(r.maxZoom);
  const cols = Array.isArray(r.incidentColumns) ? r.incidentColumns.map(String).filter((x) => /^[\w-]{1,40}$/.test(x)) : [];
  return { mode, bbox, maxZoom: Number.isFinite(z) ? Math.min(Math.max(Math.round(z), 5), 19) : DEFAULTS.maxZoom, incidentColumns: cols.length ? cols : DEFAULTS.incidentColumns };
}

function readFileConf() {
  if (!confFile) return {};
  try { return JSON.parse(fs.readFileSync(confFile, "utf8")); }
  catch (err) { if (err?.code === "ENOENT") return {}; throw err; }
}

export function getStartConfig() {
  let file = {};
  let error = null;
  try { file = readFileConf(); } catch (err) { error = `lagekarte.json fehlerhaft: ${err.message}`; }
  return { start: normalizeStart(file.start), configFile: confFile, configError: error };
}

/** Einstellung speichern (nur Abschnitt "start"; übrige Schlüssel der Datei bleiben). */
export function saveStartConfig(start) {
  if (!confFile) throw new Error("Pfad der Lagekarte-Konfiguration unbekannt");
  const s = isObj(start) ? start : {};
  if (s.mode !== undefined && !MODES.includes(s.mode)) { const e = new Error(`Modus muss einer von ${MODES.join(", ")} sein`); e.status = 400; throw e; }
  if (s.mode === "bbox" && !validBbox(s.bbox)) { const e = new Error("Rechteck: vier Zahlen West < Ost, Süd < Nord angeben"); e.status = 400; throw e; }
  if (s.maxZoom !== undefined && (s.maxZoom === null || s.maxZoom === "" || !Number.isFinite(Number(s.maxZoom)))) {
    const e = new Error("Zoomstufe: Zahl zwischen 5 und 19 angeben"); e.status = 400; throw e;
  }
  let file;
  try { file = readFileConf(); } catch (err) { const e = new Error(`lagekarte.json ist fehlerhaft und wird nicht überschrieben: ${err.message}`); e.status = 400; throw e; }
  const next = { ...(isObj(file) ? file : {}), start: normalizeStart(s) };
  fs.mkdirSync(path.dirname(confFile), { recursive: true });
  const tmp = `${confFile}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, confFile);
  return getStartConfig();
}

function weatherArea() {
  try {
    const a = getWeatherConfig().area;
    const bbox = validBbox(a?.bbox);
    if (bbox) return { name: a.name || "Wetter-Gebiet", bbox };
  } catch { /* Wetter-Konfiguration nicht lesbar */ }
  return FALLBACK;
}

/**
 * Startansicht für die Lagekarte: { enabled, mode, source, name, bbox: [W,S,O,N], maxZoom, count? }.
 * source = woher das Rechteck tatsächlich stammt (incidents ohne Einsätze -> area).
 */
export async function getStartView() {
  const { start } = getStartConfig();
  if (start.mode === "off") return { enabled: false, mode: "off" };
  const base = { enabled: true, mode: start.mode, maxZoom: start.maxZoom };
  if (start.mode === "bbox") return { ...base, source: "bbox", name: "eigenes Rechteck", bbox: start.bbox };
  if (start.mode === "incidents" && boardFile) {
    const inc = await readActiveIncidents(boardFile, { columns: start.incidentColumns, max: 500 });
    if (inc.length) {
      const lons = inc.map((x) => x.lon), lats = inc.map((x) => x.lat);
      return { ...base, source: "incidents", name: `${inc.length} aktive Einsatzstelle(n)`, count: inc.length,
        bbox: [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)] };
    }
  }
  const a = weatherArea();
  return { ...base, source: "area", name: a.name, bbox: a.bbox };
}
