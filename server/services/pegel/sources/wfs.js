/**
 * Pegel-Quelle „wfs“: OGC-WFS mit Punkt-Features (GeoJSON oder GML), z. B. BMLUK/eHYD
 * „Aktuelle Pegelstände Österreich“. Attributnamen fest eingestellt oder an den Daten erkannt
 * (Kandidatenlisten). Klasse aus einem Text-Attribut („HQ30 - HQ100“).
 *
 * Konfiguration (sources.<name>):
 *   { type: "wfs", url, params: {SERVICE, VERSION, REQUEST, TYPENAMES, OUTPUTFORMAT, SRSNAME, …},
 *     sourceCrs, autoFallback, fields: { id, name, water, time, level, flow, class, candidates } }
 */
import { httpText, resolveFields, toLonLat, toIso, toNumber, classify, getPath } from "../pegelClient.js";

export function wfsUrl(src, params = src.params) {
  const u = new URL(src.url);
  for (const [k, v] of Object.entries(params || {})) if (v !== null && v !== undefined && v !== "") u.searchParams.set(k, v);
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
    const fm = text.match(/<(?:[\w-]+:)?featureMembers\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?featureMembers>/);
    if (fm) {
      const featRe = /<([\w-]+:[\w-]+)\b[^>]*>([\s\S]*?)<\/\1>/g;
      while ((m = featRe.exec(fm[1]))) blocks.push(m[0]);
    }
  }
  const features = [];
  for (const b of blocks) {
    const inner = b.replace(/^\s*<[^>]+>/, "").replace(/<\/[^>]+>\s*$/, "");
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
        if (epsgOrder && (code === "4326" || code === "31287")) [a, c] = [c, a];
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
    // wgs84: Koordinaten sind bereits umgerechnet – nicht noch einmal projizieren
    if (Object.keys(props).length || coords) features.push({ type: "Feature", geometry: coords ? { type: "Point", coordinates: coords, wgs84: true } : null, properties: props });
  }
  return { type: "FeatureCollection", features };
}

/** Abfragevarianten: konfiguriert, dann (autoFallback) übliche Alternativen bis hin zu GML. */
export function wfsVariants(src) {
  const base = { ...src.params };
  const list = [{ label: "konfiguriert", params: base }];
  if (src.autoFallback === false) return list;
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

const goodVariant = new Map(); // je Quelle: zuletzt erfolgreiche Variante – wird zuerst versucht

async function fetchOnce(src, http, variant) {
  const { status, ok, text } = await httpText(wfsUrl(src, variant.params), http, "application/json, application/geo+json, application/xml;q=0.8, */*;q=0.5");
  const trimmed = text.trimStart();
  if (trimmed.startsWith("{")) {
    let data;
    try { data = JSON.parse(text); } catch { throw new Error(`ungültiges JSON (HTTP ${status})`); }
    if (!Array.isArray(data?.features)) throw new Error("JSON ohne features");
    return data;
  }
  const exc = exceptionText(text);
  if (exc || /ExceptionReport/i.test(text.slice(0, 600))) throw new Error(`Dienst meldet: ${exc || text.slice(0, 160).replace(/\s+/g, " ")}`);
  if (!ok) throw new Error(`HTTP ${status}: ${text.slice(0, 160).replace(/\s+/g, " ")}`);
  if (trimmed.startsWith("<")) {
    const fc = parseGml(text, src.sourceCrs);
    if (!fc.features.length && !/numberReturned="0"|numberOfFeatures="0"/.test(text)) throw new Error(`GML ohne erkennbare Features: ${text.slice(0, 120).replace(/\s+/g, " ")}`);
    return fc;
  }
  throw new Error(`unbekanntes Antwortformat: ${text.slice(0, 120).replace(/\s+/g, " ")}`);
}

/** Features laden: Varianten der Reihe nach, funktionierende merken. Netzfehler brechen sofort ab. */
export async function fetchWfs(src, http, name = "wfs") {
  const all = wfsVariants(src);
  const key = (v) => JSON.stringify(v.params);
  const good = goodVariant.get(name);
  const ordered = good ? [...all.filter((v) => key(v) === good), ...all.filter((v) => key(v) !== good)] : all;
  const errors = [];
  for (const v of ordered) {
    try {
      const fc = await fetchOnce(src, http, v);
      goodVariant.set(name, key(v));
      return Object.assign(fc, { variant: v.label });
    } catch (err) {
      if (err.network) throw err;
      errors.push(`[${v.label}] ${err.message}`);
    }
  }
  goodVariant.delete(name);
  throw new Error(`WFS: keine Abfragevariante erfolgreich – ${errors.slice(0, 3).join(" | ")}${errors.length > 3 ? ` | … (${errors.length} Varianten)` : ""}`);
}

export function resetWfsVariant() { goodVariant.clear(); }

/** Rohdaten in einheitliche Pegel umwandeln (ohne Quellen-Präfix; das setzt sources/index.js). */
export function normalizeWfs(src, fc, classes, fields = resolveFields(src.fields, fc.features)) {
  const out = [];
  for (const f of fc.features) {
    const p = f?.properties || {};
    const ll = toLonLat(f?.geometry?.coordinates, f?.geometry?.wgs84 ? "EPSG:4326" : src.sourceCrs);
    if (!ll) continue;
    const at = (k) => (fields[k] ? getPath(p, fields[k]) : undefined); // auch Pfade wie "station.meta.id"
    const id = String(at("id") ?? f.id ?? "").trim();
    if (!id) continue;
    const clsRaw = fields.class ? at("class") : null;
    out.push({
      stationId: id,
      name: String(at("name") ?? id).trim(),
      water: fields.water ? String(at("water") ?? "").trim() || null : null,
      lon: ll[0], lat: ll[1],
      time: fields.time ? toIso(at("time")) : null,
      level: fields.level ? toNumber(at("level")) : null,
      flow: fields.flow ? toNumber(at("flow")) : null,
      cls: { raw: clsRaw ?? null, basis: "text", ...classify(classes, clsRaw) },
    });
  }
  return out;
}

/** Quelle laden: { gauges, total, fields, variant } */
export async function load(src, { http, classes, name }) {
  const fc = await fetchWfs(src, http, name);
  const fields = resolveFields(src.fields, fc.features);
  const missing = ["id", "level"].filter((k) => !fields[k]);
  if (missing.length) {
    const sample = Object.keys(fc.features[0]?.properties || {}).join(", ");
    throw new Error(`Attribut(e) ${missing.join(", ")} nicht erkannt – in Config-Modul pegel unter sources.${name}.fields eintragen (vorhanden: ${sample || "keine"})`);
  }
  return { gauges: normalizeWfs(src, fc, classes, fields), total: fc.features.length, fields, variant: fc.variant || null };
}

/** Rohdaten zur Kontrolle (Admin). */
export async function raw(src, { http, name }) {
  const fc = await fetchWfs(src, http, name);
  return { url: wfsUrl(src), variant: fc.variant || null, fields: resolveFields(src.fields, fc.features), count: fc.features.length, sample: fc.features.slice(0, 2) };
}
