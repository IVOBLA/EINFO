import { regionalFetchSignal } from "../../utils/regionalRefreshCancellation.mjs";
/**
 * Pegel – gemeinsame Hilfsfunktionen für alle Quellen (sources/*.js):
 * Feldzugriff über Pfade, Zahlen/Zeiten/Koordinaten lesen, Wasserführung einstufen, HTTP-Abruf.
 * Die Quellen selbst (Land Kärnten, allgemeines GeoJSON, WFS eHYD …) stehen in sources/.
 */
import proj4 from "proj4";

// MGI / Austria Lambert (österreichweite Geodienste) und MGI / GK M31 (Landesdienste, z. B. Kärnten)
proj4.defs("EPSG:31287", "+proj=lcc +lat_0=47.5 +lon_0=13.3333333333333 +lat_1=49 +lat_2=46 +x_0=400000 +y_0=400000 +ellps=bessel +towgs84=577.326,90.129,463.919,5.137,1.474,5.297,2.4232 +units=m +no_defs +type=crs");
proj4.defs("EPSG:31258", "+proj=tmerc +lat_0=0 +lon_0=13.3333333333333 +k=1 +x_0=450000 +y_0=-5000000 +ellps=bessel +towgs84=577.326,90.129,463.919,5.137,1.474,5.297,2.4232 +units=m +no_defs +type=crs");

const lc = (s) => String(s).toLowerCase();

/** Wert über Pfad lesen: "kennwerte.hq30", "werte.abfluss" (Groß/Klein egal, wenn kein exakter Treffer). */
export function getPath(obj, p) {
  if (!p) return undefined;
  let cur = obj;
  for (const part of String(p).split(".")) {
    if (cur === null || cur === undefined || typeof cur !== "object") return undefined;
    if (part in cur) { cur = cur[part]; continue; }
    const k = Object.keys(cur).find((x) => lc(x) === lc(part));
    cur = k === undefined ? undefined : cur[k];
  }
  return cur;
}

/**
 * Attributnamen bestimmen: fest eingestellt (auch Pfad), sonst erster Kandidat, der in den Daten vorkommt.
 * fields = { id, name, …, candidates: { id: [...], … } }
 */
export function resolveFields(fields, features, roles = ["id", "name", "water", "time", "level", "flow", "class"]) {
  const keys = new Map();
  for (const f of features.slice(0, 50)) for (const k of Object.keys(f?.properties || {})) keys.set(lc(k), k);
  const out = {};
  for (const role of roles) {
    const fixed = fields?.[role];
    if (fixed) { out[role] = fixed.includes(".") ? fixed : keys.get(lc(fixed)) || fixed; continue; }
    out[role] = (fields?.candidates?.[role] || []).map((c) => keys.get(lc(c))).find(Boolean) || null;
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

/** Zeitpunkt aus ISO (mit oder ohne Zeitzone) oder „TT.MM.JJJJ HH:MM“ (Ortszeit Wien). */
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
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5];
}

/** Jährlichkeit -> Stufe (Untergrenze): 1 → 1, 5 → 2, 30 → 3, 100 → 4. */
function hqLevel(n) { return n >= 100 ? 4 : n >= 30 ? 3 : n >= 5 ? 2 : n >= 1 ? 1 : 0; }
const HQ_LABEL = ["unter HQ1", "HQ1–HQ5", "HQ5–HQ30", "HQ30–HQ100", "über HQ100"];
const colorOf = (classes, level) => classes.colors?.[level] || classes.defaultColor;

/**
 * Klasse aus einem Text-Attribut einstufen (z. B. WFS „HQ30 - HQ100“): zuerst die Regeln (Textteil),
 * sonst die erste HQ-Zahl als Untergrenze; „<“ bzw. „unter“ davor = eine Stufe darunter.
 */
export function classify(classes, raw) {
  if (raw === null || raw === undefined || raw === "") return { level: 0, label: null, color: classes.defaultColor };
  const t = lc(raw).trim();
  const rule = classes.rules.find((r) => t.includes(r.match) || (Number.isFinite(Number(r.match)) && Number(r.match) === Number(raw)));
  if (rule) return { level: rule.level, label: rule.label, color: rule.color || colorOf(classes, rule.level) };
  const m = t.match(/(<|unter|kleiner)?\s*hq\s*(\d+)/);
  if (m) {
    const level = Math.max(0, hqLevel(Number(m[2])) - (m[1] ? 1 : 0));
    return { level, label: HQ_LABEL[level], color: colorOf(classes, level) };
  }
  return { level: 0, label: String(raw), color: classes.defaultColor };
}

/**
 * Klasse aus Kennwerten berechnen: aktueller Wert (Abfluss oder Wasserstand) gegen die Hochwasser-Kennwerte
 * der Station. thresholds = { 1: 12.3, 5: 30, 10: …, 30: …, 100: … } (Jährlichkeit -> Grenzwert),
 * prefix "HQ" (Abfluss) bzw. "HW" (Wasserstand). Bezeichnung mit den Nachbar-Kennwerten („HQ5–HQ10“).
 */
export function classifyByThresholds(classes, value, thresholds, prefix = "HQ") {
  const list = Object.entries(thresholds || {})
    .map(([n, v]) => [Number(n), toNumber(v)])
    .filter(([n, v]) => Number.isFinite(n) && n > 0 && v !== null && v > 0)
    .sort((a, b) => a[0] - b[0]);
  if (value === null || value === undefined || !list.length) return null;
  let i = -1;
  for (let k = 0; k < list.length; k++) if (value >= list[k][1]) i = k;
  const level = i < 0 ? 0 : hqLevel(list[i][0]);
  const label = i < 0 ? `unter ${prefix}${list[0][0]}`
    : i === list.length - 1 ? `über ${prefix}${list[i][0]}`
      : `${prefix}${list[i][0]}–${prefix}${list[i + 1][0]}`;
  return { level, label, color: colorOf(classes, level) };
}

/** Pegel im Rechteck [W,S,O,N]. */
export function inBbox(gauges, bbox) {
  const [w, s, e, n] = bbox;
  return gauges.filter((g) => g.lon >= w && g.lon <= e && g.lat >= s && g.lat <= n);
}

/**
 * HTTP-Abruf als Text. Netzfehler bekommen err.network = true (alle weiteren Versuche beim selben Host
 * wären sinnlos).
 */
export async function httpText(url, http, accept = "application/json, application/geo+json, */*;q=0.5") {
  let res;
  try {
    res = await fetch(url, {
      headers: { "User-Agent": http?.userAgent || "ESAS", Accept: accept },
      signal: regionalFetchSignal(http?.timeoutMs || 30000),
    });
  } catch (err) {
    const why = err?.name === "TimeoutError" ? "Zeitüberschreitung" : (err?.cause?.code || err?.message || String(err));
    const host = (() => { try { return new URL(url).host; } catch { return url; } })();
    const e = new Error(`${host} nicht erreichbar (${why})`);
    e.network = true;
    throw e;
  }
  return { status: res.status, ok: res.ok, text: await res.text() };
}
