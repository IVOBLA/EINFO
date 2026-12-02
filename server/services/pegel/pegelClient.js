/**
 * Pegel – Abruf beim WFS „Aktuelle Pegelstände Österreich“ (BMLUK / eHYD).
 * Adresse, Parameter, Attributnamen und Klassen kommen aus der Konfiguration (pegelConfig.js).
 * Die Attributnamen werden – wenn nicht fest eingestellt – an den Daten erkannt (Kandidatenlisten).
 */
import proj4 from "proj4";

// MGI / Austria Lambert (Koordinatensystem der österreichischen Geodienste)
proj4.defs("EPSG:31287", "+proj=lcc +lat_0=47.5 +lon_0=13.3333333333333 +lat_1=49 +lat_2=46 +x_0=400000 +y_0=400000 +ellps=bessel +towgs84=577.326,90.129,463.919,5.137,1.474,5.297,2.4232 +units=m +no_defs +type=crs");

export function wfsUrl(cfg) {
  const u = new URL(cfg.wfs.url);
  for (const [k, v] of Object.entries(cfg.wfs.params)) u.searchParams.set(k, v);
  return u.toString();
}

/** GeoJSON vom WFS laden. */
export async function fetchWfs(cfg) {
  let res;
  try {
    res = await fetch(wfsUrl(cfg), {
      headers: { "User-Agent": cfg.http.userAgent || "ESAS", Accept: "application/json, application/geo+json" },
      signal: AbortSignal.timeout(cfg.http.timeoutMs),
    });
  } catch (err) {
    const why = err?.name === "TimeoutError" ? "Zeitüberschreitung" : (err?.cause?.code || err?.message || String(err));
    throw new Error(`WFS nicht erreichbar (${why})`);
  }
  const text = await res.text();
  if (!res.ok) throw new Error(`WFS HTTP ${res.status}: ${text.slice(0, 200)}`);
  let data;
  try { data = JSON.parse(text); }
  catch { throw new Error(`WFS liefert kein JSON (OUTPUTFORMAT prüfen): ${text.slice(0, 160).replace(/\s+/g, " ")}`); }
  if (!Array.isArray(data?.features)) throw new Error("WFS-Antwort ohne features");
  return data;
}

const lc = (s) => String(s).toLowerCase();

/** Attributnamen bestimmen: fest eingestellt, sonst erster Kandidat, der in den Daten vorkommt. */
export function resolveFields(cfg, features) {
  const keys = new Map();
  for (const f of features.slice(0, 50)) for (const k of Object.keys(f?.properties || {})) keys.set(lc(k), k);
  const out = {};
  for (const role of ["id", "name", "water", "time", "level", "flow", "class"]) {
    const fixed = cfg.fields[role];
    if (fixed) { out[role] = keys.get(lc(fixed)) || fixed; continue; }
    out[role] = (cfg.fields.candidates[role] || []).map((c) => keys.get(lc(c))).find(Boolean) || null;
  }
  return out;
}

/** Zahl aus Text („123,4“, „123.4 cm“); null wenn keine. */
export function toNumber(v) {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const m = String(v).replace(",", ".").match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

/** Zeitpunkt aus ISO oder „TT.MM.JJJJ HH:MM“ (Ortszeit Wien). */
export function toIso(v) {
  if (!v) return null;
  const s = String(v).trim();
  const m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})[ T](\d{1,2}):(\d{2})/);
  if (m) {
    const asUtc = Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]);
    const probe = new Date(asUtc);
    const vienna = new Date(probe.toLocaleString("en-US", { timeZone: "Europe/Vienna" }));
    const utc = new Date(probe.toLocaleString("en-US", { timeZone: "UTC" }));
    return new Date(asUtc - (vienna - utc)).toISOString();
  }
  const d = new Date(s);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

/** Koordinaten nach WGS84 (Grad). Meterwerte werden als EPSG:31287 gedeutet (sourceCrs "auto"). */
export function toLonLat(coords, sourceCrs = "auto") {
  if (!Array.isArray(coords) || coords.length < 2) return null;
  let [x, y] = coords.map(Number);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const crs = sourceCrs === "auto" ? (Math.abs(x) > 180 || Math.abs(y) > 90 ? "EPSG:31287" : "EPSG:4326") : sourceCrs.toUpperCase();
  if (crs !== "EPSG:4326") {
    try { [x, y] = proj4(crs, "EPSG:4326", [x, y]); } catch { return null; }
  } else if (x > 40 && y < 20) {
    [x, y] = [y, x]; // Achsenreihenfolge lat,lon (WFS 2.0 mit urn-CRS)
  }
  return [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5];
}

/** HQ-Zahl -> Stufe (Untergrenze): HQ1 → 1, HQ5 → 2, HQ30 → 3, HQ100 → 4. */
function hqLevel(n) { return n >= 100 ? 4 : n >= 30 ? 3 : n >= 5 ? 2 : n >= 1 ? 1 : 0; }
const HQ_LABEL = ["unter HQ1", "HQ1–HQ5", "HQ5–HQ30", "HQ30–HQ100", "über HQ100"];

/**
 * Klasse (Wasserführung/HQ) einstufen: zuerst die Regeln (Textteil), sonst die erste HQ-Zahl im Text
 * als Untergrenze („HQ30 - HQ100“ → 3); „<“ bzw. „unter“ davor = eine Stufe darunter.
 */
export function classify(cfg, raw) {
  const colorOf = (level) => cfg.classes.colors?.[level] || cfg.classes.defaultColor;
  if (raw === null || raw === undefined || raw === "") return { level: 0, label: null, color: cfg.classes.defaultColor };
  const t = lc(raw).trim();
  const rule = cfg.classes.rules.find((r) => t.includes(r.match) || (Number.isFinite(Number(r.match)) && Number(r.match) === Number(raw)));
  if (rule) return { level: rule.level, label: rule.label, color: rule.color || colorOf(rule.level) };
  const m = t.match(/(<|unter|kleiner)?\s*hq\s*(\d+)/);
  if (m) {
    const level = Math.max(0, hqLevel(Number(m[2])) - (m[1] ? 1 : 0));
    return { level, label: HQ_LABEL[level], color: colorOf(level) };
  }
  return { level: 0, label: String(raw), color: cfg.classes.defaultColor };
}

/** Rohdaten in Pegel umwandeln: [{ id, name, water, lat, lon, time, level, flow, cls, raw }] */
export function normalizeGauges(cfg, fc, fields = resolveFields(cfg, fc.features)) {
  const out = [];
  for (const f of fc.features) {
    const p = f?.properties || {};
    const ll = toLonLat(f?.geometry?.coordinates, cfg.wfs.sourceCrs);
    if (!ll) continue;
    const id = String(p[fields.id] ?? f.id ?? "").trim();
    if (!id) continue;
    const clsRaw = fields.class ? p[fields.class] : null;
    out.push({
      id,
      name: String(p[fields.name] ?? id).trim(),
      water: fields.water ? String(p[fields.water] ?? "").trim() || null : null,
      lon: ll[0], lat: ll[1],
      time: fields.time ? toIso(p[fields.time]) : null,
      level: fields.level ? toNumber(p[fields.level]) : null,
      flow: fields.flow ? toNumber(p[fields.flow]) : null,
      cls: { raw: clsRaw ?? null, ...classify(cfg, clsRaw) },
    });
  }
  return out;
}

/** Pegel im Rechteck [W,S,O,N]. */
export function inBbox(gauges, bbox) {
  const [w, s, e, n] = bbox;
  return gauges.filter((g) => g.lon >= w && g.lon <= e && g.lat >= s && g.lat <= n);
}
