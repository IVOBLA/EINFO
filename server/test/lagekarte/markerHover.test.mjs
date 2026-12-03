import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { loadWmsBoardFeatures } from "../../utils/wmsBoardFeatures.mjs";

test("WMS and tooltip feature data share GPS, override and deterministic orbit positions", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "lagekarte-marker-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const write = async (file, value) => {
    await fs.mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await fs.writeFile(path.join(dir, file), JSON.stringify(value));
  };
  const card = { id: "e", humanId: "E-1", content: "Brand", ort: "Feldkirchen", latitude: 46.72, longitude: 14.1,
    assignedVehicles: ["z", "a", "gps", "manual"] };
  await write("board.json", { columns: {
    neu: { items: [card, { id: "n", content: "Ohne Position", assignedVehicles: ["gps2"] }] },
    "in-bearbeitung": { items: [
      { id: "s", cardKind: "section", latitude: 46.73, longitude: 14.2 },
      { id: "b", cardKind: "area", content: "Bereitstellung", latitude: 46.74, longitude: 14.3 }
    ] },
    erledigt: { items: [{ id: "done", latitude: 46.7, longitude: 14 }] }
  } });
  const vehicles = [
    { id: "z", label: "Z" }, { id: "a", label: "A" },
    { id: "gps", label: "SLFA", ort: "FF Feldkirchen", mannschaft: 6 },
    { id: "manual", label: "LF" }, { id: "none", label: "Keine Position", ort: "FF Feldkirchen" },
    { id: "gps2", label: "KLF" }
  ];
  await write("conf/vehicles.json", vehicles);
  await write("vehicles_gps.json", [
    { realname: "SLFA FF Feldkirchen", lat: "46.8", lng: "14.2" },
    { realname: "KLF", lat: 46.9, lng: 14.5 }
  ]);
  await write("vehicles-overrides.json", {
    gps: { lat: 1, lng: 2 }, manual: { lat: 46.75, lng: 14.4 }
  });
  await write("group_locations.json", { "FF Feldkirchen": { lat: 46.7, lon: 14.1 } });
  const markers = await loadWmsBoardFeatures(dir);
  const byId = Object.fromEntries(markers.map(m => [m.id, m]));
  assert.deepEqual(markers.filter(m => m.kind === "incident").map(m => m.id), ["e", "s", "b"]);
  assert.equal(byId.e.humanId, "E-1");
  assert.equal(byId.e.location, "Feldkirchen");
  assert.equal(byId.s.cardKind, "section");
  assert.equal(byId.b.cardKind, "area");
  assert.equal(byId.b.status, "in-bearbeitung");
  assert.deepEqual([byId.gps.lat, byId.gps.lng, byId.gps.source], [46.8, 14.2, "gps"]);
  assert.equal(byId.gps.personnel, 6);
  assert.equal(byId.gps.assignment, "E-1 – Brand");
  assert.equal(byId.gps2.assignment, "Ohne Position");
  assert.deepEqual([byId.manual.lat, byId.manual.lng, byId.manual.source], [46.75, 14.4, "manual"]);
  assert.equal(byId.none, undefined);
  assert.equal(byId.a.source, "orbit");
  assert.notDeepEqual([byId.a.lat, byId.a.lng], [byId.z.lat, byId.z.lng]);
  assert.ok(byId.a.lat > card.latitude && byId.z.lat < card.latitude);
  await write("conf/vehicles.json", vehicles.reverse());
  const reordered = await loadWmsBoardFeatures(dir);
  assert.deepEqual(reordered.find(m => m.id === "a"), byId.a);
  assert.deepEqual(reordered.find(m => m.id === "z"), byId.z);
});

const hoverScript = await fs.readFile(new URL("../../public/esas/lagekarte-marker-hover.js", import.meta.url), "utf8");
function browserHarness() {
  const events = new Map(), visible = { incident: true, vehicle: true };
  const loads = [];
  const map = {
    active: null,
    on(e, fn) { events.set(e, fn); },
    off(e, fn) { if (events.get(e) === fn) events.delete(e); },
    removeLayer(layer) { if (this.active === layer) this.active = null; },
    latLngToContainerPoint([lat, lng]) { return { x: lng, y: lat }; }
  };
  const L = { tooltip(options) {
    return { options, setLatLng(p) { this.latlng = p; return this; },
      setContent(html) { this.html = html; return this; },
      addTo(m) { m.active = this; return this; } };
  } };
  const window = {};
  vm.runInNewContext(hoverScript, { window, L, AbortController,
    fetch(url, opts) { return new Promise(resolve => loads.push({ url, opts, resolve })); }
  });
  const hover = window.__esasCreateMarkerHover(map, kind => visible[kind]);
  const emit = (event, data) => events.get(event)?.(data);
  const mouse = (x, y) => emit("mousemove", { containerPoint: { x, y } });
  const respond = (load, markers, ok = true) => load.resolve({ ok, status: ok ? 200 : 401, json: async () => ({ markers }) });
  return { map, visible, loads, hover, emit, mouse, respond, events };
}
const incident = { kind: "incident", id: "e", lat: 100, lng: 100, humanId: "B-1", cardKind: "area", label: "<img src=x>", location: "Feldkirchen", status: "neu" };
const vehicle = { kind: "vehicle", id: "v", lat: 100, lng: 130, label: "SLFA", unit: "FF Feldkirchen", personnel: 6, assignment: "B-1", source: "gps" };

test("hover shows escaped incident and vehicle information without click handling or per-move requests", async () => {
  const h = browserHarness();
  const p = h.hover.refresh();
  assert.equal(h.loads[0].url, "/api/lagekarte/markers");
  assert.equal(h.loads[0].opts.credentials, "include");
  h.respond(h.loads[0], [incident, vehicle]);
  await p;
  h.mouse(100, 100);
  assert.match(h.map.active.html, /Bereich: B-1/);
  assert.match(h.map.active.html, /&lt;img src=x&gt;/);
  assert.equal(h.map.active.options.interactive, false);
  h.mouse(130, 100);
  assert.match(h.map.active.html, /SLFA/);
  assert.match(h.map.active.html, /FF Feldkirchen/);
  assert.match(h.map.active.html, /Mannschaft: 6/);
  assert.match(h.map.active.html, /Position: GPS/);
  h.mouse(150, 100);
  assert.equal(h.map.active, null);
  h.mouse(130, 100);
  h.emit("mouseout");
  assert.equal(h.map.active, null);
  assert.equal(h.loads.length, 1);
  assert.equal(h.events.has("click"), false);
});

test("visibility, movement, refresh and unload clear stale hover information", async () => {
  const h = browserHarness();
  const pending = h.hover.refresh();
  const next = h.hover.refresh();
  assert.equal(h.loads[0].opts.signal.aborted, true);
  h.respond(h.loads[1], [incident, { ...vehicle, lng: 100 }]);
  await next;
  h.respond(h.loads[0], [vehicle]);
  await pending;
  h.mouse(100, 100);
  assert.match(h.map.active.html, /SLFA/);
  h.visible.vehicle = false;
  h.mouse(100, 100);
  assert.match(h.map.active.html, /Bereich/);
  h.emit("movestart");
  h.mouse(100, 100);
  assert.equal(h.map.active, null);
  h.emit("moveend");
  h.mouse(100, 100);
  assert.ok(h.map.active);
  const refresh = h.hover.refresh();
  assert.equal(h.map.active, null);
  h.respond(h.loads[2], [{ ...incident, label: "Aktualisiert" }]);
  await refresh;
  assert.match(h.map.active.html, /Aktualisiert/);
  const failed = h.hover.refresh();
  h.respond(h.loads[3], [], false);
  await failed;
  h.mouse(100, 100);
  assert.equal(h.map.active, null);
  h.visible.incident = false;
  h.hover.refresh();
  assert.equal(h.loads.length, 4);
  h.visible.incident = true;
  const unloaded = h.hover.refresh();
  h.emit("unload");
  assert.equal(h.loads[4].opts.signal.aborted, true);
  h.respond(h.loads[4], [incident]);
  await unloaded;
  assert.equal(h.events.size, 0);
  assert.equal(h.map.active, null);
});
