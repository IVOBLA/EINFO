/**
 * Lagekarte – Startansicht: wohin die Lagekarte beim Öffnen springt.
 *
 * Die Lagekarte (lagekarte.info) öffnet ohne angemeldetes Konto immer am Bodensee (47,48° N / 9,76° O).
 * ESAS stellt hier die gewünschte Ansicht bereit; server/public/esas/lagekarte-start.js setzt sie beim
 * Öffnen, solange die Karte noch auf ihrer Ausgangsansicht steht (ein geladenes Projekt oder eine
 * Verschiebung durch den Benutzer hat Vorrang).
 *
 * Einstellung: einfo_config → lagekarteStart (im Admin-Panel unter Karte & Geodaten):
 *   mode: "area"      = Wetter-Gebiet (Admin-Panel → Wetter-Gebiet, z. B. Bezirk Feldkirchen) – Standard
 *         "incidents" = aktive Einsatzstellen (Board), ohne Einsätze das Wetter-Gebiet
 *         "bbox"      = eigenes Rechteck [West, Süd, Ost, Nord]
 *         "off"       = Lagekarte wie bisher (keine Startansicht)
 *   bbox, maxZoom (höchstens so nah heranzoomen, z. B. bei einer einzelnen Einsatzstelle)
 *   linkMetadata: Verknüpfungs-ID verknüpfter Zeichnungen in Lagekarte-Dateien mitführen (Standard: ja)
 */
import {randomUUID} from "node:crypto";
import {withConfigDbClient,configTransaction} from "../db/runtime.mjs";
import { getWeatherConfig } from "./weather/weatherConfig.js";
import { readActiveIncidents } from "./weather/weatherIncidents.js";

export const MODES = ["area", "incidents", "bbox", "off"];
// linkMetadata: Verknüpfungs-ID (options.esasLink.lid) beim Speichern/Exportieren in der Lagekarte-Datei
// mitführen (Standard: ja). Die Darstellung in der Original-Lagekarte hängt nie davon ab.
const DEFAULTS = { mode: "area", bbox: null, maxZoom: 14, incidentColumns: ["neu", "in-bearbeitung"], linkMetadata: true };
const FALLBACK = { name: "Bezirk Feldkirchen", bbox: [13.8, 46.6, 14.3, 46.92] };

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
  return { mode, bbox, maxZoom: Number.isFinite(z) ? Math.min(Math.max(Math.round(z), 5), 19) : DEFAULTS.maxZoom, incidentColumns: cols.length ? cols : DEFAULTS.incidentColumns,
    linkMetadata: r.linkMetadata === false ? false : DEFAULTS.linkMetadata };
}

const unavailable=()=>Object.assign(new Error("Lagekarte-Konfiguration nicht verfügbar"),{status:503});
function validateStart(start) {
  const s = isObj(start) ? start : {};
  if (s.mode !== undefined && !MODES.includes(s.mode)) { const e = new Error(`Modus muss einer von ${MODES.join(", ")} sein`); e.status = 400; throw e; }
  if (s.mode === "bbox" && !validBbox(s.bbox)) { const e = new Error("Rechteck: vier Zahlen West < Ost, Süd < Nord angeben"); e.status = 400; throw e; }
  if (s.linkMetadata !== undefined && typeof s.linkMetadata !== "boolean") { const e = new Error("Verknüpfung mitspeichern: ja oder nein angeben"); e.status = 400; throw e; }
  if (s.maxZoom !== undefined && (s.maxZoom === null || s.maxZoom === "" || !Number.isFinite(Number(s.maxZoom)))) {
    const e = new Error("Zoomstufe: Zahl zwischen 5 und 19 angeben"); e.status = 400; throw e;
  }
  return normalizeStart(s);
}
export function createLagekarteStart({readOperationalBoard,read=withConfigDbClient,transaction=configTransaction}={}){
  const describe=start=>({start,configFile:"einfo_config",configError:null});
  async function getStartConfig(){
    return read(async client=>{
      const row=(await client.query(`SELECT COALESCE(s.settings,d.settings) AS settings FROM public.module_defaults d
        LEFT JOIN public.module_settings s ON s.module=d.module WHERE d.module='lagekarteStart'`)).rows[0];
      if(!isObj(row?.settings))throw unavailable();
      return describe(normalizeStart(row.settings));
    });
  }
  async function saveStartConfig(input,actor){
    const start=validateStart(input);
    // User_store assigns integer IDs; preserve their identity in Config audit.
    if(Number.isSafeInteger(actor)&&actor>0)actor=String(actor);
    if(typeof actor!=="string"||!actor.trim()||actor.length>200)throw Object.assign(new Error("Benutzer-ID fehlt"),{status:401});
    return transaction(async client=>{
      if(!(await client.query("SELECT 1 FROM public.module_defaults WHERE module='lagekarteStart'")).rowCount)throw unavailable();
      const row=(await client.query(`INSERT INTO public.module_settings(module,revision,settings,changed_by)
        VALUES('lagekarteStart',1,$1::jsonb,$2) ON CONFLICT(module) DO UPDATE SET settings=EXCLUDED.settings,
        revision=module_settings.revision+1,changed_by=EXCLUDED.changed_by,changed_at=clock_timestamp()
        RETURNING settings,revision`,[JSON.stringify(start),actor])).rows[0];
      await client.query(`INSERT INTO public.system_audit(actor_id,action,target_role,result,correlation_id,metadata)
        VALUES($1,'lagekarte-start.update','config','completed',$2,$3::jsonb)`,[actor,randomUUID(),JSON.stringify({module:"lagekarteStart",revision:Number(row.revision)})]);
      return describe(row.settings);
    });
  }
  async function getStartView(config){
    const {start}=config??await getStartConfig();
    return {...await computeView(start,readOperationalBoard),linkMetadata:start.linkMetadata!==false};
  }
  return Object.freeze({getStartConfig,saveStartConfig,getStartView});
}

async function weatherArea() {
  try {
    const a = (await getWeatherConfig()).area;
    const bbox = validBbox(a?.bbox);
    if (bbox) return { name: a.name || "Wetter-Gebiet", bbox };
  } catch { /* Wetter-Konfiguration nicht lesbar */ }
  return FALLBACK;
}

/**
 * Startansicht für die Lagekarte: { enabled, mode, source, name, bbox: [W,S,O,N], maxZoom, count? }.
 * source = woher das Rechteck tatsächlich stammt (incidents ohne Einsätze -> area).
 */
async function computeView(start,readOperationalBoard) {
  if (start.mode === "off") return { enabled: false, mode: "off" };
  const base = { enabled: true, mode: start.mode, maxZoom: start.maxZoom };
  if (start.mode === "bbox") return { ...base, source: "bbox", name: "eigenes Rechteck", bbox: start.bbox };
  if (start.mode === "incidents") {
    const inc = await readActiveIncidents(readOperationalBoard, { columns: start.incidentColumns, max: 500 });
    if (inc.length) {
      const lons = inc.map((x) => x.lon), lats = inc.map((x) => x.lat);
      return { ...base, source: "incidents", name: `${inc.length} aktive Einsatzstelle(n)`, count: inc.length,
        bbox: [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)] };
    }
  }
  const a = await weatherArea();
  return { ...base, source: "area", name: a.name, bbox: a.bbox };
}
