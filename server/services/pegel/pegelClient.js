/**
 * Pegel – Abruf beim WFS „Aktuelle Pegelstände Österreich“ (BMLUK / eHYD).
 * Adresse, Parameter, Attributnamen und Klassen kommen aus der Konfiguration (pegelConfig.js).
 * Die Attributnamen werden – wenn nicht fest eingestellt – an den Daten erkannt (Kandidatenlisten).
 */
import proj4 from "proj4";

// MGI / Austria Lambert (Koordinatensystem der österreichischen Geodienste)
proj4.defs("EPSG:31287", "+proj=lcc +lat_0=47.5 +lon_0=13.3333333333333 +lat_1=49 +lat_2=46 +x_0=400000 +y_0=400000 +ellps=bessel +towgs84=577.326,90.129,463.919,5.137,1.474,5.297,2.4232 +units=m +no_defs +type=crs");

export function wfsUrl(cfg, params = cfg.wfs.params) {
  const u = new URL(cfg.wfs.url);
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== "") u.searchParams.set(k, v);
  return u.toString();
}

const XML_ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unxml = (t) => String(t).replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === "#"
  ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
  : XML_ENT[e.toLowerCase()] ?? m));

/** Lesbarer Text einer OGC-Fehlermeldung (ServiceExceptionReport / ows:ExceptionReport). */
export function exceptionText(xml) {
  const m = String(xml).match(/<(?:[\w-]+:)?(?:ServiceException|ExceptionText)\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?(?:ServiceException|ExceptionText)>/i);
  if (!m) return null;
  return unxml(m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")).replace(/\s+/g, " ").trim().slice(0, 300) || null;
}

/**
 * GML (WFS 1.0/1.1/2.0) mit Punkt-Features in ein GeoJSON-artiges Objekt umwandeln.
 * Attribute = einfache Kind-Elemente des Features; Geometrie aus gml:pos bzw. gml:coordinates.
 * Achsenreihenfolge über srsName (urn/opengis-Form = EPSG-Reihenfolge: 4326 Breite/Länge, 31287 Nord/Ost).
 */
export function parseGml(xml, sourceCrs = "auto") {
  const text = String(xml);
  const blocks = [];
  const memberRe = /<(?:[\w-]+:)?(featureMember|member)\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?\1>/g;
  let m;
  while ((m = memberRe.exec(text))) blocks.push(m[2]);
  if (!blocks.length) {
    // gml:featureMembers: mehrere Features direkt hintereinander
    const fm = text.match(/<(?:[\w-]+:)?featureMembers\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?featureMembers>/);
    if (fm) {
      const featRe = /<([\w-]+:[\w-]+)\b[^>]*>([\s\S]*?)<\/\1>/g;
      while ((m = featRe.exec(fm[1]))) blocks.push(m[0]);
    }
  }
  const features = [];
  for (const b of blocks) {
    const inner = b.replace(/^\s*<[^>]+>/, "").replace(/<\/[^>]+>\s*$/, ""); // äußeres Feature-Element weg
    const geomM = inner.match(/<(?:gml:)?(?:pos|coordinates)\b[^>]*>([^<]+)</);
    const srsM = b.match(/srsName="([^"]+)"/);
    let coords = null;
    if (geomM) {
      const nums = geomM[1].trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
      if (nums.length >= 2) {
        let [a, c] = nums;
        const srs = srsM ? srsM[1] : "";
        const code = (srs.match(/(\d{4,5})\s*$/) || [])[1] || "";
        const epsgOrder = /urn:|opengis\.net\/def\/crs/i.test(srs);
        if (epsgOrder && (code === "4326" || code === "31287")) [a, c] = [c, a]; // Breite/Länge bzw. Nord/Ost -> x/y
        const crs = code ? `EPSG:${code}` : sourceCrs;
        coords = toLonLat([a, c], crs === "EPSG:4326" && !epsgOrder ? "auto" : crs);
      }
    }
    const props = {};
    const noGeom = inner.replace(/<([\w-]+:)?[\w-]+\b[^>]*>\s*<gml:[\s\S]*?<\/\1?[\w-]+>/g, "");
    const propRe = /<((?:[\w-]+:)?([\w-]+))\b[^>]*>([^<]*)<\/\1>/g;
    while ((m = propRe.exec(noGeom))) {
      if (/^gml:/i.test(m[1])) continue;
      props[m[2]] = unxml(m[3]).trim();
    }
    // wgs84: Koordinaten sind bereits umgerechnet – normalizeGauges darf sie nicht noch einmal projizieren
    if (Object.keys(props).length || coords) features.push({ type: "Feature", geometry: coords ? { type: "Point", coordinates: coords, wgs84: true } : null, properties: props });
  }
  return { type: "FeatureCollection", features };
}

/**
 * Abfragevarianten: zuerst die konfigurierten Parameter, dann (wfs.autoFallback) übliche Alternativen –
 * andere JSON-Formatnamen, WFS 1.1.0, Layername ohne Präfix und zuletzt GML (Standardformat jedes WFS).
 */
export function wfsVariants(cfg) {
  const base = { ...cfg.wfs.params };
  const list = [{ label: "konfiguriert", params: base }];
  if (cfg.wfs.autoFallback === false) return list;
  const typ = base.TYPENAMES || base.TYPENAME || "";
  const typs = [...new Set([typ, typ.includes(":") ? typ.split(":").pop() : null].filter(Boolean))];
  const v2 = (t, fmt) => ({ ...base, VERSION: "2.0.0", TYPENAMES: t, TYPENAME: null, OUTPUTFORMAT: fmt });
  const v11 = (t, fmt) => ({ ...base, VERSION: "1.1.0", TYPENAME: t, TYPENAMES: null, OUTPUTFORMAT: fmt });
  const v10 = (t) => ({ ...base, VERSION: "1.0.0", TYPENAME: t, TYPENAMES: null, OUTPUTFORMAT: null, SRSNAME: null });
  for (const t of typs) {
    for (const fmt of ["application/json; subtype=geojson", "geojson", "json"]) list.push({ label: `2.0.0 ${t} ${fmt}`, params: v2(t, fmt) });
    list.push({ label: `1.1.0 ${t} application/json`, params: v11(t, "application/json") });
    list.push({ label: `2.0.0 ${t} GML`, params: v2(t, null) });
    list.push({ label: `1.1.0 ${t} GML`, params: v11(t, null) });
    list.push({ label: `1.0.0 ${t} GML`, params: v10(t) });
  }
  const seen = new Set();
  return list.filter((v) => { const k = JSON.stringify(v.params); if (seen.has(k)) return false; seen.add(k); return true; });
}

let goodVariant = null; // zuletzt erfolgreiche Variante (Schlüssel) – wird zuerst versucht

async function fetchOnce(cfg, variant) {
  let res;
  try {
    res = await fetch(wfsUrl(cfg, variant.params), {
      headers: { "User-Agent": cfg.http.userAgent || "ESAS", Accept: "application/json, application/geo+json, application/xml;q=0.8, */*;q=0.5" },
      signal: AbortSignal.timeout(cfg.http.timeoutMs),
    });
  } catch (err) {
    const why = err?.name === "TimeoutError" ? "Zeitüberschreitung" : (err?.cause?.code || err?.message || String(err));
    const e = new Error(`WFS nicht erreichbar (${why})`);
    e.network = true;
    throw e;
  }
  const text = await res.text();
  const trimmed = text.trimStart();
  if (trimmed.startsWith("{")) {
    let data;
    try { data = JSON.parse(text); } catch { throw new Error(`ungültiges JSON (HTTP ${res.status})`); }
    if (!Array.isArray(data?.features)) throw new Error("JSON ohne features");
    return data;
  }
  const exc = exceptionText(text);
  if (exc || /ExceptionReport/i.test(text.slice(0, 600))) throw new Error(`Dienst meldet: ${exc || text.slice(0, 160).replace(/\s+/g, " ")}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 160).replace(/\s+/g, " ")}`);
  if (trimmed.startsWith("<")) {
    const fc = parseGml(text, cfg.wfs.sourceCrs);
    if (!fc.features.length && !/numberReturned="0"|numberOfFeatures="0"/.test(text)) throw new Error(`GML ohne erkennbare Features: ${text.slice(0, 120).replace(/\s+/g, " ")}`);
    return fc;
  }
  throw new Error(`unbekanntes Antwortformat: ${text.slice(0, 120).replace(/\s+/g, " ")}`);
}

/**
 * Features vom WFS laden (GeoJSON oder GML). Probiert die Varianten der Reihe nach, merkt sich die
 * funktionierende. Rückgabe: FeatureCollection mit zusätzlichem Feld `variant` (Bezeichnung).
 * Netzfehler brechen sofort ab (alle Varianten gehen an denselben Host).
 */
export async function fetchWfs(cfg) {
  const all = wfsVariants(cfg);
  const key = (v) => JSON.stringify(v.params);
  const ordered = goodVariant ? [...all.filter((v) => key(v) === goodVariant), ...all.filter((v) => key(v) !== goodVariant)] : all;
  const errors = [];
  for (const v of ordered) {
    try {
      const fc = await fetchOnce(cfg, v);
      goodVariant = key(v);
      return Object.assign(fc, { variant: v.label });
    } catch (err) {
      if (err.network) throw err;
      errors.push(`[${v.label}] ${err.message}`);
    }
  }
  goodVariant = null;
  throw new Error(`WFS: keine Abfragevariante erfolgreich – ${errors.slice(0, 3).join(" | ")}${errors.length > 3 ? ` | … (${errors.length} Varianten)` : ""}`);
}

export function resetWfsVariant() { goodVariant = null; }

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
    const ll = toLonLat(f?.geometry?.coordinates, f?.geometry?.wgs84 ? "EPSG:4326" : cfg.wfs.sourceCrs);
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
