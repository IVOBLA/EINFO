/**
 * Wetter – Gebiet im Admin-Panel festlegen (Karte & Geodaten → Wetter-Gebiet).
 *
 * Zwei Arten:
 *  - "gemeinden": Gemeinden aus PostGIS (einfo.municipalities) wählen. Daraus werden
 *                 area.bbox (umgebendes Rechteck + area.marginKm) und area.gemeindenFilter
 *                 (Warnungen nur für diese Gemeinden) gesetzt.
 *  - "bbox":      Rechteck [West, Süd, Ost, Nord] direkt eingeben (ohne PostGIS möglich);
 *                 der Gemeindefilter wird geleert.
 * Gespeichert wird nur der Abschnitt "area" in Config-Datenbank (Modul weather); alle anderen
 * eigenen Werte bleiben erhalten. Der Wetterdienst übernimmt die Datei beim nächsten Abruf
 * (Änderung der Datei wird erkannt), ein Neustart ist nicht nötig.
 */
import {
  readWeatherSettings, updateWeatherSettings, normalizeWeatherConfig, weatherDefaults, weatherConfigFile,
} from "./weatherConfig.js";
import { gridIndicesInMunicipalities, listMunicipalityNames, municipalitiesExtent } from "./weatherAreas.js";
import { makeGrid } from "./weatherGrid.js";
import { providerOptions } from "./providers/index.js"; // Wetter: Anbieter je Aufgabe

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
export async function getAreaAdmin({ listNames = listMunicipalityNames, clip = gridIndicesInMunicipalities } = {}) {
  const {custom:user,defaults}=await readWeatherSettings();
  const cfg=normalizeWeatherConfig(user,defaults);
  const d=weatherDefaults(defaults);
  const area = areaView(cfg.area);
  // Gebiet über Gemeinden: tatsächliche Anzahl (nur Zellen über den Gemeinden + Rand), sonst Rechteck
  if (area.gemeindenFilter.length) {
    const keep = await clip(makeGrid(cfg.area.bbox, cfg.area.gridSpacingKm), cfg.area.gemeindenFilter, cfg.area.marginKm);
    if (keep?.length) area.gridPoints = keep.length;
  }
  return {
    area,
    defaults: { name: d.area.name, bbox: d.area.bbox, gridSpacingKm: d.area.gridSpacingKm, marginKm: d.area.marginKm },
    custom: isObj(user.area) && AREA_KEYS.some((k) => user.area[k] !== undefined),
    municipalities: await listNames(), // null = PostGIS/Gemeindegrenzen nicht verfügbar
    limits: { coverage: COVERAGE, maxGridPoints: MAX_GRID_POINTS, gridSpacingKm: [1, 20], marginKm: [0, 30] },
    configFile: weatherConfigFile(),
    configError: null,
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
export async function saveAreaAdmin(body = {}, { extent = municipalitiesExtent, actor } = {}) {
  const result=await updateWeatherSettings(async user=>{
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
  return next;
  },actor);
  return areaView(normalizeWeatherConfig(result.custom,result.defaults).area);
}

// ---------------------------------------------------------------------------
// Wetter – übrige Einstellungen im Admin-Panel (Karte & Geodaten → Wetter-Einstellungen)
// ---------------------------------------------------------------------------

/**
 * Abschnitte, die im Panel geändert werden dürfen. "area" hat ein eigenes Panel (oben),
 * attribution und http.userAgent bleiben fest.
 */
export const SETTINGS_SECTIONS = ["enabled", "http", "providers", "openmeteo", "stationSources", "warnings", "datasets", "stations", "waters", "thresholds", "ai", "incidents", "notify"];
const SETTINGS_BLOCKED = new Set(["http.userAgent"]);
const isBlocked = (p) => SETTINGS_BLOCKED.has(p) || /^stationSources\.[^.]+\.(type|error)$/.test(p); // Wetter: Typ/Fehler der Stationsquellen nicht im Panel

const getPath = (obj, p) => p.split(".").reduce((o, k) => (o && typeof o === "object" ? o[k] : undefined), obj);
function setPath(obj, p, val) {
  const keys = p.split(".");
  let o = obj;
  for (const k of keys.slice(0, -1)) { if (!isObj(o[k])) o[k] = {}; o = o[k]; }
  o[keys.at(-1)] = val;
}
function deletePath(obj, p) {
  const keys = p.split(".");
  const stack = [];
  let o = obj;
  for (const k of keys.slice(0, -1)) { if (!isObj(o?.[k])) return; stack.push([o, k]); o = o[k]; }
  delete o[keys.at(-1)];
  // leere Zwischenobjekte entfernen
  for (let i = stack.length - 1; i >= 0; i--) {
    const [parent, k] = stack[i];
    if (isObj(parent[k]) && !Object.keys(parent[k]).length) delete parent[k];
  }
}
const typeOf = (v) => (Array.isArray(v) ? "array" : v === null ? "null" : typeof v);

/** Pfad darf geändert werden, wenn er im Abschnitt liegt und es den Wert in der gültigen Konfiguration gibt. */
function allowedPath(cfg, p) {
  if (typeof p !== "string" || !/^[\w.-]+$/.test(p) || isBlocked(p)) return false;
  if (p.split(".").some((k) => k.startsWith("_") || k === "__proto__" || k === "constructor" || k === "prototype")) return false;
  if (!SETTINGS_SECTIONS.includes(p.split(".")[0])) return false;
  const cur = getPath(cfg, p);
  return cur !== undefined && !isObj(cur);
}

/** Gültige Werte, eigene Werte (Config-Modul weather) und Standard – das Panel zeigt, was abweicht. */
function settingsView({custom:user,defaults}) {
  const cfg=normalizeWeatherConfig(user,defaults);
  const effective = {};
  for (const s of SETTINGS_SECTIONS) if (cfg[s] !== undefined) effective[s] = cfg[s];
  const custom = {};
  for (const s of SETTINGS_SECTIONS) if (user?.[s] !== undefined) custom[s] = user[s];
  // Wetter: Auswahl je Aufgabe für das Panel (Stationsquellen mit Anzeigenamen)
  const options = providerOptions(cfg);
  const labels = { geosphere: cfg.geosphere?.label || "GeoSphere Austria", openmeteo: cfg.openmeteo?.label || "Open-Meteo", none: "aus" };
  for (const [n, x] of Object.entries(cfg.stationSources || {})) labels[n] = x.label || n;
  // The key is write-only for administrators, including GET and PUT results.
  const apiKeySet=!!effective.openmeteo.apiKey;
  effective.openmeteo={...effective.openmeteo,apiKey:""};
  if(custom.openmeteo?.apiKey!==undefined)custom.openmeteo={...custom.openmeteo,apiKey:""};
  return { effective, custom, defaults: weatherDefaults(defaults), apiKeySet, configFile: weatherConfigFile(), configError: cfg.providerErrors?.join("; ") || null, providerOptions: options, providerLabels: labels };
}

// Complete custom station definition (the ordinary field editor handles later edits).
function validateStationDefinition(value){
  const assert=(condition,message)=>{if(!condition)fail(message);};
  const safeKeys=obj=>Object.keys(obj).every(k=>!k.startsWith("_")&&!["constructor","prototype","__proto__"].includes(k));
  const allowed=["type","label","attribution","url","sourceCrs","fields","stepMinutes","series","extra","timeoutMs"];
  assert(isObj(value)&&safeKeys(value)&&Object.keys(value).every(k=>allowed.includes(k)),"Ungültige Stationsdefinition");
  assert(value.type==="geojson"&&typeof value.url==="string"&&/^https?:\/\/\S+$/i.test(value.url)&&value.url.length<=300,"Stationsquelle benötigt Typ geojson und gültige HTTP-Adresse");
  for(const k of ["label","attribution"])if(value[k]!==undefined)assert(typeof value[k]==="string"&&value[k].length<=300,"Ungültiger Stationsname oder Quellenangabe");
  if(value.sourceCrs!==undefined)assert(typeof value.sourceCrs==="string"&&/^(auto|EPSG:\d{4,5})$/i.test(value.sourceCrs),"Ungültiges Koordinatensystem");
  assert(isObj(value.fields)&&safeKeys(value.fields)&&Object.values(value.fields).every(v=>typeof v==="string"&&v.length<=300),"Stationsfelder müssen Textpfade sein");
  for(const [k,min,max] of [["stepMinutes",1,1440],["timeoutMs",0,120000]])if(value[k]!==undefined)assert(typeof value[k]==="number"&&Number.isFinite(value[k])&&value[k]>=min&&value[k]<=max,"Ungültiger Stations-Zahlenwert");
  if(value.series!=null)assert(isObj(value.series)&&safeKeys(value.series)&&Object.entries(value.series).every(([k,v])=>["precip","time","value"].includes(k)?typeof v==="string"&&v.length<=300:k==="compressed"&&typeof v==="boolean"),"Ungültige Verlaufsdefinition");
  if(value.extra!==undefined)assert(Array.isArray(value.extra)&&value.extra.length<=50&&value.extra.every(e=>isObj(e)&&safeKeys(e)&&Object.keys(e).every(k=>["label","path","unit"].includes(k))&&typeof e.path==="string"&&!!e.path&&Object.values(e).every(v=>typeof v==="string"&&v.length<=300)),"Ungültige Zusatzwerte");
  return structuredClone(value);
}

/**
 * Änderungen speichern: changes = { "thresholds.gustKmh": 90, "ai.includeInSimulation": true, "notify.sound": null, … }
 * null = eigenen Wert entfernen (wieder Standard). Typ muss zum bisherigen Wert passen; Grenzen setzt
 * normalizeWeatherConfig (das Ergebnis enthält die tatsächlich gültigen Werte).
 */
export async function getSettingsAdmin(){return settingsView(await readWeatherSettings());}

export async function saveSettingsAdmin(changes = {},actor) {
  if (!isObj(changes) || !Object.keys(changes).length) fail("Keine Änderungen übergeben");
  const result=await updateWeatherSettings((user,defaults)=>{
  const next = structuredClone(user);
  const sourceKey=p=>/^stationSources\.([A-Za-z0-9_-]{1,40})$/.exec(p)?.[1];
  for(const [p,val] of Object.entries(changes)){
    const name=sourceKey(p);
    if(!name)continue;
    if(["geosphere","constructor","prototype","__proto__"].includes(name)||name.startsWith("_"))fail("Ungültige Stations-ID");
    if(val===null){
      // Reset an installer source, or delete a custom source and its active selection.
      deletePath(next,p);
      if(!Object.hasOwn(defaults.stationSources,name)){
        const current=normalizeWeatherConfig(user,defaults).providers.stations;
        setPath(next,"providers.stations",current.filter(x=>x!==name));
      }
    }else setPath(next,p,validateStationDefinition(val));
  }
  const cfg=normalizeWeatherConfig(next,defaults);
  for (const [p, val] of Object.entries(changes)) {
    if(sourceKey(p))continue;
    if (!allowedPath(cfg, p)) fail(`Einstellung „${p}“ kann hier nicht geändert werden`);
    if (val === null) { deletePath(next, p); continue; }
    const want = typeOf(getPath(cfg, p));
    if (typeOf(val) !== want) fail(`Einstellung „${p}“: ${want === "number" ? "Zahl" : want === "boolean" ? "Ja/Nein" : want === "array" ? "Liste" : "Text"} erwartet`);
    if (want === "number" && !Number.isFinite(val)) fail(`Einstellung „${p}“: gültige Zahl angeben`);
    if (want === "string" && val.length > 300) fail(`Einstellung „${p}“: Text zu lang`);
    if (want === "array" && !val.every((x) => typeof x === "string" && x.length <= 80)) fail(`Einstellung „${p}“: Liste aus Texten erwartet`);
    if (/(baseUrl|\.url)$/.test(p) && !/^https?:\/\/\S+$/i.test(val.trim())) fail(`Einstellung „${p}“: Adresse muss mit http:// oder https:// beginnen`);
    // Wetter: Anbieter nur aus der Auswahl
    if (p.startsWith("providers.")) {
      const opts = providerOptions(cfg)[p.slice(10)] || [];
      const bad = (Array.isArray(val) ? val : [val]).filter((x) => !opts.includes(x));
      if (bad.length) fail(`Anbieter „${bad.join(", ")}“ ist für ${p.slice(10)} nicht möglich (möglich: ${opts.join(", ")})`);
    }
    setPath(next, p, typeof val === "string" ? val.trim() : val);
  }
  return next;
  },actor);
  return settingsView(result);
}
