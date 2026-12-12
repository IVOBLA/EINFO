// server/utils/mapGeometry.mjs
// Prüft und normalisiert Geometrien, die aus der Lagekarte (lagekarte.info) mit einer ESAS-Kachel
// verknüpft werden. Speicherung als GeoJSON in EPSG:4326 (WGS84, [Länge, Breite]) in der Core-
// Datenbank – bewusst ohne PostGIS, weil Core auch ohne Geo-Datenbank lauffähig sein muss.
// Keine externe Abhängigkeit; alle Prüfungen sind in der Laufzeit begrenzt (MAX_VERTICES).
import {createHash} from "node:crypto";

export const MAX_VERTICES = 5000;
const PRECISION = 1e7; // ca. 1 cm – genauer als jede Zeichnung in der Lagekarte
const fail = (message, status = 400) => Object.assign(new Error(message), {status});
const round = v => Math.round(v * PRECISION) / PRECISION;

function position(p, label) {
  if (!Array.isArray(p) || p.length < 2) throw fail(`${label}: Koordinate ungültig`);
  const lon = Number(p[0]), lat = Number(p[1]);
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90)
    throw fail(`${label}: Koordinate außerhalb des zulässigen Bereichs`);
  return [round(lon), round(lat)];
}
const same = (a, b) => a[0] === b[0] && a[1] === b[1];

function ringArea(ring) {
  let s = 0;
  for (let i = 0; i < ring.length - 1; i++) s += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  return s / 2;
}
function orient(a, b, c) {
  const v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  return v > 0 ? 1 : v < 0 ? -1 : 0;
}
function onSegment(a, b, c) {
  return Math.min(a[0], b[0]) <= c[0] && c[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= c[1] && c[1] <= Math.max(a[1], b[1]);
}
function segmentsIntersect(p1, p2, p3, p4) {
  const d1 = orient(p3, p4, p1), d2 = orient(p3, p4, p2), d3 = orient(p1, p2, p3), d4 = orient(p1, p2, p4);
  if (d1 !== d2 && d3 !== d4) return true;
  return (d1 === 0 && onSegment(p3, p4, p1)) || (d2 === 0 && onSegment(p3, p4, p2)) ||
    (d3 === 0 && onSegment(p1, p2, p3)) || (d4 === 0 && onSegment(p1, p2, p4));
}
/** Prüft, ob sich nicht benachbarte Kanten eines geschlossenen Rings schneiden. */
export function ringSelfIntersects(ring) {
  const n = ring.length - 1; // letzter Punkt = erster Punkt
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[i + 1];
    const minX = Math.min(a[0], b[0]), maxX = Math.max(a[0], b[0]), minY = Math.min(a[1], b[1]), maxY = Math.max(a[1], b[1]);
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue; // benachbarte Kanten teilen einen Punkt
      const c = ring[j], d = ring[j + 1];
      if (Math.max(c[0], d[0]) < minX || Math.min(c[0], d[0]) > maxX || Math.max(c[1], d[1]) < minY || Math.min(c[1], d[1]) > maxY) continue;
      if (segmentsIntersect(a, b, c, d)) return true;
    }
  }
  return false;
}

function ring(raw, label) {
  if (!Array.isArray(raw)) throw fail(`${label} ungültig`);
  const pts = raw.map(p => position(p, label));
  // Leaflet liefert geschlossene Ringe; offene Ringe werden geschlossen.
  if (pts.length && !same(pts[0], pts[pts.length - 1])) pts.push([...pts[0]]);
  // Unmittelbar doppelte Punkte (z. B. Doppelklick beim Zeichnen) entfernen.
  const clean = pts.filter((p, i) => i === 0 || !same(p, pts[i - 1]));
  if (clean.length < 4) throw fail(`${label}: Fläche braucht mindestens drei verschiedene Eckpunkte`);
  if (ringSelfIntersects(clean)) throw fail(`${label}: Umrandung überschneidet sich selbst`);
  if (Math.abs(ringArea(clean)) === 0) throw fail(`${label}: Fläche hat keinen Inhalt`);
  return clean;
}

function polygon(rings, label) {
  if (!Array.isArray(rings) || !rings.length) throw fail(`${label} ungültig`);
  return rings.map((r, i) => ring(r, i === 0 ? label : `${label} (Aussparung ${i})`));
}

function countVertices(g) {
  if (g.type === "Point") return 1;
  if (g.type === "Polygon") return g.coordinates.reduce((s, r) => s + r.length, 0);
  return g.coordinates.reduce((s, p) => s + p.reduce((t, r) => t + r.length, 0), 0);
}

/**
 * Normalisiert eine GeoJSON-Geometrie (Point, Polygon, MultiPolygon).
 * @param {object} raw GeoJSON-Geometrie oder Feature
 * @param {{allowPoint?: boolean, allowArea?: boolean}} opts
 * @returns {{geometry: object, hash: string, point: {latitude: number, longitude: number}, area: boolean}}
 */
// Eckpunkte zählen, BEVOR irgendetwas normalisiert oder auf Selbstschnitt geprüft wird (quadratischer
// Aufwand): zu große Eingaben werden sofort abgewiesen, über alle Ringe und Teilflächen gemeinsam.
function rawVertexBudget(g) {
  let n = 0;
  const count = (rings) => {
    if (!Array.isArray(rings)) return;
    for (const r of rings) { n += Array.isArray(r) ? r.length : 0; if (n > MAX_VERTICES) throw fail(`Geometrie hat zu viele Eckpunkte (höchstens ${MAX_VERTICES})`); }
  };
  if (g.type === "Polygon") count(g.coordinates);
  else if (g.type === "MultiPolygon" && Array.isArray(g.coordinates)) {
    if (g.coordinates.length > MAX_VERTICES) throw fail(`Geometrie hat zu viele Teilflächen`);
    for (const p of g.coordinates) count(p);
  }
}

export function normalizeMapGeometry(raw, {allowPoint = true, allowArea = true} = {}) {
  const g = raw?.type === "Feature" ? raw.geometry : raw;
  if (!g || typeof g !== "object" || Array.isArray(g)) throw fail("Geometrie fehlt");
  rawVertexBudget(g);
  let geometry;
  if (g.type === "Point") {
    if (!allowPoint) throw fail("Für diese Kachelart ist eine Fläche erforderlich");
    geometry = {type: "Point", coordinates: position(g.coordinates, "Punkt")};
  } else if (g.type === "Polygon") {
    if (!allowArea) throw fail("Für diese Kachelart ist ein Punkt erforderlich");
    geometry = {type: "Polygon", coordinates: polygon(g.coordinates, "Fläche")};
  } else if (g.type === "MultiPolygon") {
    if (!allowArea) throw fail("Für diese Kachelart ist ein Punkt erforderlich");
    if (!Array.isArray(g.coordinates) || !g.coordinates.length) throw fail("Fläche ungültig");
    geometry = {type: "MultiPolygon", coordinates: g.coordinates.map((p, i) => polygon(p, `Teilfläche ${i + 1}`))};
  } else {
    throw fail("Geometrietyp wird nicht unterstützt (Punkt oder Fläche erforderlich)");
  }
  if (countVertices(geometry) > MAX_VERTICES) throw fail(`Geometrie hat zu viele Eckpunkte (höchstens ${MAX_VERTICES})`);
  return {geometry, hash: geometryHash(geometry), point: representativePoint(geometry), area: geometry.type !== "Point"};
}

export function geometryHash(geometry) {
  return createHash("sha256").update(JSON.stringify(geometry)).digest("hex");
}

function pointInRing(pt, r) {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export function pointInPolygon(pt, rings) {
  if (!pointInRing(pt, rings[0])) return false;
  return !rings.slice(1).some(h => pointInRing(pt, h));
}
function centroid(r) {
  let a = 0, x = 0, y = 0;
  for (let i = 0; i < r.length - 1; i++) {
    const f = r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1];
    a += f; x += (r[i][0] + r[i + 1][0]) * f; y += (r[i][1] + r[i + 1][1]) * f;
  }
  return a ? [x / (3 * a), y / (3 * a)] : r[0];
}
// Waagrechte Linie durch die Mitte: Mitte des breitesten Abschnitts innerhalb der Fläche.
function scanlinePoint(rings) {
  const ys = rings[0].map(p => p[1]);
  const y = (Math.min(...ys) + Math.max(...ys)) / 2;
  const xs = [];
  for (const r of rings) for (let i = 0; i < r.length - 1; i++) {
    const [x1, y1] = r[i], [x2, y2] = r[i + 1];
    if ((y1 > y) !== (y2 > y)) xs.push(x1 + ((y - y1) * (x2 - x1)) / (y2 - y1));
  }
  xs.sort((a, b) => a - b);
  let best = null;
  for (let i = 0; i + 1 < xs.length; i += 2) if (!best || xs[i + 1] - xs[i] > best[1] - best[0]) best = [xs[i], xs[i + 1]];
  return best ? [(best[0] + best[1]) / 2, y] : rings[0][0];
}
/** Repräsentativer Punkt, der garantiert in der (größten) Fläche liegt. */
export function representativePoint(geometry) {
  let pt;
  if (geometry.type === "Point") pt = geometry.coordinates;
  else {
    const polys = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
    const largest = polys.reduce((best, p) => Math.abs(ringArea(p[0])) > Math.abs(ringArea(best[0])) ? p : best);
    const c = centroid(largest[0]);
    pt = pointInPolygon(c, largest) ? c : scanlinePoint(largest);
  }
  return {longitude: round(pt[0]), latitude: round(pt[1])};
}

const COLOR = /^#[0-9a-f]{6}$/i;
/** Nur die Darstellungswerte, die die Lagekarte nativ kennt; alles andere wird verworfen. */
export function normalizeMapStyle(raw) {
  const s = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const out = {};
  if (typeof s.color === "string" && COLOR.test(s.color)) out.color = s.color.toLowerCase();
  if (typeof s.fillColor === "string" && COLOR.test(s.fillColor)) out.fillColor = s.fillColor.toLowerCase();
  const num = (v, min, max) => Number.isFinite(Number(v)) && Number(v) >= min && Number(v) <= max ? Number(v) : undefined;
  const weight = num(s.weight, 0, 50), opacity = num(s.opacity, 0, 1), fillOpacity = num(s.fillOpacity, 0, 1);
  if (weight !== undefined) out.weight = weight;
  if (opacity !== undefined) out.opacity = opacity;
  if (fillOpacity !== undefined) out.fillOpacity = fillOpacity;
  if (typeof s.dashArray === "string" && /^[0-9 ,.]{0,40}$/.test(s.dashArray)) out.dashArray = s.dashArray.trim();
  return out;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** Verknüpfungs-ID aus der Lagekarte: zufällige UUID v4, ohne Bezug zur Kachel-ID. */
export function normalizeLinkId(value) {
  const v = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!UUID.test(v)) throw fail("Verknüpfungs-ID ungültig");
  return v;
}
/** Stabile Kachel-ID für eine Neuanlage aus der Lagekarte (Wiederholung = dieselbe Kachel). */
export function incidentIdForLink(lid) {
  const h = createHash("sha256").update("esas-lagekarte-incident:" + normalizeLinkId(lid)).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
