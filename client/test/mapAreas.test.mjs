import test from "node:test";
import assert from "node:assert/strict";
import { areaFeatureCollection, esasAreaStyle, geometryBounds, geometryFromDraw, parseApiError } from "../src/utils/mapAreas.js";

const ring = [[14, 46], [14.2, 46], [14.2, 46.1], [14, 46]];
const polygon = { type: "Polygon", coordinates: [ring] };
const link = (more = {}) => ({ lid: "a", incidentId: "1", column: "neu", cardKind: "section", title: "Nord", color: "#c62828", geometry: polygon, style: {}, ...more });

test("zeigt Flächen offener Kacheln und der geöffneten Kachel, keine Punkte", () => {
  const links = [link(), link({ lid: "b", column: "erledigt", incidentId: "2" }), link({ lid: "c", geometry: { type: "Point", coordinates: [14, 46] } })];
  const lids = (o) => areaFeatureCollection(links, o).features.map((f) => f.properties.lid);
  assert.deepEqual(lids(), ["a"]);
  assert.deepEqual(lids({ currentId: 2 }), ["a", "b"]);
  assert.deepEqual(lids({ hiddenLid: "a" }), []);
});
test("Farbe aus der Zeichnung, sonst aus der Kachel", () => {
  const props = (l) => areaFeatureCollection([l]).features[0].properties;
  assert.equal(props(link()).color, "#c62828");
  assert.equal(props(link({ style: { color: "#00ff00", fillOpacity: 0 } })).fillColor, "#00ff00");
  assert.equal(props(link({ style: { fillOpacity: 0 } })).fillOpacity, 0);
  assert.equal(esasAreaStyle("ungültig").color, "#2563eb");
});
test("Grenzen und Ergebnis des Zeichenwerkzeugs", () => {
  assert.deepEqual(geometryBounds(polygon), [[14, 46], [14.2, 46.1]]);
  assert.equal(geometryBounds({ type: "Point", coordinates: [14, 46] }), null);
  const feature = (geometry) => ({ type: "Feature", geometry });
  assert.equal(geometryFromDraw({ features: [] }), null);
  for (const points of [[], [undefined], [[]], [null]])
    assert.equal(geometryFromDraw({ features: [feature({ type: "Polygon", coordinates: [points] })] }), null, "Werkzeug gestartet, noch kein Eckpunkt");
  assert.equal(geometryFromDraw({ features: [feature({ type: "Polygon", coordinates: [[[14, 46], [14.1, 46], [14, 46]]] })] }), null, "unfertige Fläche");
  assert.deepEqual(geometryFromDraw({ features: [feature(polygon)] }), polygon);
  assert.equal(geometryFromDraw({ features: [feature(polygon), feature(polygon)] }).type, "MultiPolygon");
});
test("Serverfehler lesbar", () => {
  assert.deepEqual(parseApiError(new Error('HTTP 409 {"error":"geändert"}')), { status: 409, message: "geändert" });
  assert.deepEqual(parseApiError(new Error("offline")), { status: null, message: "offline" });
});
