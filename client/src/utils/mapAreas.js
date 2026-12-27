// client/src/utils/mapAreas.js
// Flächen von Abschnitten und freien Bereichen in der ESAS-Karte (reine Funktionen, ohne React – testbar).
// Datenquelle ist dieselbe wie in der Lagekarte (GET /api/lagekarte/links): Eine Fläche gibt es nur einmal,
// egal wo sie gezeichnet wurde.

const DEFAULT_COLOR = "#2563eb"; // wie die Standardfarbe der Kacheln
const VISIBLE_COLUMNS = new Set(["neu", "in-bearbeitung"]); // wie die Markierungen der ESAS-Karte
export const KIND_LABEL = { section: "Abschnitt", area: "Freier Bereich", incident: "Einsatz" };

export const isAreaGeometry = (g) => g?.type === "Polygon" || g?.type === "MultiPolygon";

/** Stil einer in ESAS gezeichneten Fläche: Kachelfarbe, damit Board, ESAS-Karte und Lagekarte gleich aussehen. */
export function esasAreaStyle(color) {
  const c = /^#[0-9a-f]{6}$/i.test(color || "") ? color.toLowerCase() : DEFAULT_COLOR;
  return { color: c, fillColor: c, weight: 3, opacity: 1, fillOpacity: 0.2 };
}

/** Darstellbare Flächen; hiddenLid blendet die gerade bearbeitete aus (die zeigt das Zeichenwerkzeug). */
export function areaFeatureCollection(links, { currentId = null, hiddenLid = null } = {}) {
  const list = (Array.isArray(links) ? links : []).filter((l) => isAreaGeometry(l?.geometry) && l.lid !== hiddenLid &&
    (VISIBLE_COLUMNS.has(l.column) || String(l.incidentId) === String(currentId)));
  return { type: "FeatureCollection", features: list.map((l) => {
    const base = esasAreaStyle(l.color), s = l.style || {};
    return { type: "Feature", geometry: l.geometry, properties: {
      lid: l.lid, title: l.title || "", kind: KIND_LABEL[l.cardKind] || "Kachel", humanId: l.humanId || "",
      color: s.color ?? base.color, fillColor: s.fillColor ?? s.color ?? base.fillColor,
      weight: s.weight ?? base.weight, opacity: s.opacity ?? base.opacity, fillOpacity: s.fillOpacity ?? base.fillOpacity,
    } };
  }) };
}

const rings = (g) => (g.type === "Polygon" ? [g.coordinates] : g.coordinates).flat();
/** [[West, Süd], [Ost, Nord]] oder null */
export function geometryBounds(geometry) {
  if (!isAreaGeometry(geometry)) return null;
  const pts = rings(geometry).flat();
  if (!pts.length) return null;
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const min = (a) => a.reduce((m, v) => Math.min(m, v), Infinity), max = (a) => a.reduce((m, v) => Math.max(m, v), -Infinity);
  return [[min(xs), min(ys)], [max(xs), max(ys)]];
}

/** Ergebnis des Zeichenwerkzeugs als eine Geometrie; null, solange keine Fläche fertig ist. */
export function geometryFromDraw(collection) {
  const polygons = (collection?.features || []).filter((f) => isAreaGeometry(f?.geometry))
    .flatMap((f) => (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates))
    // Vor dem ersten Klick liefert das Werkzeug Ringe mit leeren Punkten
    .filter((p) => Array.isArray(p?.[0]) && p[0].every((pt) => Array.isArray(pt) && pt.length >= 2) && new Set(p[0].map((pt) => pt.join())).size >= 3);
  if (!polygons.length) return null;
  return polygons.length === 1 ? { type: "Polygon", coordinates: polygons[0] } : { type: "MultiPolygon", coordinates: polygons };
}

/** Fehler aus api.js („HTTP 409 {…}“) in Status und lesbaren Text zerlegen. */
export function parseApiError(error) {
  const text = String(error?.message || error || "Unbekannter Fehler");
  const m = /^HTTP (\d{3}) ([\s\S]*)$/.exec(text);
  if (!m) return { status: null, message: text };
  try { return { status: Number(m[1]), message: JSON.parse(m[2])?.error || m[2] }; } catch { return { status: Number(m[1]), message: m[2] }; }
}
