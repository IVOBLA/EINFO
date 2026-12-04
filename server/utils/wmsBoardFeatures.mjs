import fsp from "node:fs/promises";
import path from "node:path";
import { configCatalogs } from "../services/configCatalogs.mjs";
import { cardKind } from "./boardResources.mjs";

// Gemeinsame Positionslogik für WMS-Punkte und Lagekarten-Tooltips.
const ORBIT_RADIUS_M = 10;
const ORBIT_STEP_DEG = 50;
const norm = (s) => String(s || "").trim().toLowerCase();

// Offset (Meter/Bearing) -> Lat/Lng (wie MapModal)
function offsetLatLng(origin, meters, bearingDeg) {
  const R = 6371000; // m
  const br = (bearingDeg * Math.PI) / 180;
  const lat1 = (origin.lat * Math.PI) / 180;
  const lng1 = (origin.lng * Math.PI) / 180;
  const dr = meters / R;

  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(dr) +
      Math.cos(lat1) * Math.sin(dr) * Math.cos(br)
  ) * 180 / Math.PI;

  const lng2 = (lng1 + Math.atan2(
    Math.sin(br) * Math.sin(dr) * Math.cos(lat1),
    Math.cos(dr) - Math.sin(lat1) * Math.sin((lat2 * Math.PI) / 180)
  )) * 180 / Math.PI;

  return { lat: lat2, lng: lng2 };
}

/* ---------- IO ---------- */
async function readJson(file, fallback) {
  try {
    const txt = await fsp.readFile(file, "utf8");
    return JSON.parse(txt);
  } catch {
    return fallback;
  }
}

/* ---------- Datenaufbereitung (MapModal-kompatibel) ---------- */
export async function readLegacyWmsSnapshot(dataDir,readUnitTemplates=configCatalogs.unitTemplates) {
  const BOARD_FILE = path.join(dataDir, "board.json");
  const VEH_EXTRA = path.join(dataDir, "vehicles-extra.json");
  const GPS_FILE = path.join(dataDir, "vehicles_gps.json");
  const OVERRIDES = path.join(dataDir, "vehicles-overrides.json");
  const board = await readJson(BOARD_FILE, { columns: { "neu": { items: [] }, "in-bearbeitung": { items: [] }, "erledigt": { items: [] } } });
  const vehiclesA = await readUnitTemplates();
  const vehiclesB = await readJson(VEH_EXTRA, []);
  const vehicles = [...vehiclesA, ...vehiclesB];

  const gpsList = await readJson(GPS_FILE, []); // [{ realname, lat, lng }, ...]
  const overrides = await readJson(OVERRIDES, {}); // { [id]: {lat,lng,source,incidentId?,ts} }

  return {board,vehicles,gpsList,overrides};
}

// The renderer doesn't know where the authoritative snapshot came from.
export function prepareWmsData({board,vehicles,gpsList,overrides}) {
  // Einsätze wie im Modal: nur "neu" + "in-bearbeitung"
  const activeCards = ["neu", "in-bearbeitung"].flatMap(status =>
    (board?.columns?.[status]?.items || []).map(card => ({ ...card, status }))
  );
  const incidents = activeCards.filter(c => Number.isFinite(c?.latitude) && Number.isFinite(c?.longitude));

  const incidentPos = new Map(incidents.map(c => [String(c.id), { lat: Number(c.latitude), lng: Number(c.longitude) }]));

  // Zuordnung vehicleId -> incidentId
  const assignedById = new Map();
  for (const c of incidents) {
    for (const vid of (c.assignedVehicles || [])) assignedById.set(String(vid), String(c.id));
  }

  // GPS-Index wie im Modal: key = norm(`${label} ${ort}`) ⇄ realname
  const gpsByKey = new Map(
    gpsList
      // vehicles_gps.json liefert lat/lng als Strings ("46.72192330") -> erst umwandeln,
      // sonst wird JEDE GPS-Position verworfen (wie in MapModal.jsx: Number(...)).
      .filter(g => Number.isFinite(Number(g?.lat)) && Number.isFinite(Number(g?.lng)) && g?.realname)
      .map(g => [norm(g.realname), { lat: Number(g.lat), lng: Number(g.lng) }])
  );

  return { activeCards, incidents, incidentPos, vehicles, assignedById, gpsByKey, overrides };
}

// Position eines Fahrzeugs nach Modal-Regeln
export function vehiclePosition(v, { assignedById, incidentPos, gpsByKey, overrides }, ringAngleIndexMap) {
  const vid = String(v.id);
  const assignedIncident = assignedById.get(vid);
  const assignedIncidentKey = assignedIncident ? String(assignedIncident) : null;
  const key = norm(`${v?.label || ""} ${v?.ort || ""}`);

  // 1) GPS
  const gps = gpsByKey.get(key);
  if (gps) return { pos: gps, source: "gps", assignedIncident: assignedIncidentKey };

  // 2) Override
  const ov = overrides[vid];
  if (ov && Number.isFinite(ov.lat) && Number.isFinite(ov.lng)) {
    return { pos: { lat: Number(ov.lat), lng: Number(ov.lng) }, source: ov.source || "manual", assignedIncident: assignedIncidentKey };
  }

  // 3) Zugeordnet + keine GPS/Override => Ring um Incident (10 m, 50° Schritt, deterministisch)
  if (assignedIncidentKey && incidentPos.has(assignedIncidentKey)) {
    const arr = ringAngleIndexMap.get(assignedIncidentKey) || [];
    // deterministische Sortierreihenfolge außerhalb: wird beim Aufrufer aufgebaut
    const idx = arr.indexOf(vid);
    const angle = ((idx + 1) * ORBIT_STEP_DEG) % 360;
    const center = incidentPos.get(assignedIncidentKey);
    return { pos: offsetLatLng(center, ORBIT_RADIUS_M, angle), source: "orbit", assignedIncident: assignedIncidentKey };
  }

  // KEIN Rückfall auf den Feuerwehrhaus-Standort (group_locations.json): wie die ESAS-Karte
  // (MapModal.jsx) werden Fahrzeuge ohne GPS, ohne manuelle Position und ohne Zuordnung
  // nicht gezeichnet – sonst zeigte die Lagekarte Fahrzeuge, die ESAS nicht kennt.

  // 5) keine Position
  return { pos: null, source: "none", assignedIncident: assignedIncidentKey };
}

// Nur Karten und Fahrzeuge mit tatsächlich im WMS gezeichneten Positionen.
export async function loadWmsBoardFeatures(dataDir,{readUnitTemplates=configCatalogs.unitTemplates,readSnapshot=()=>readLegacyWmsSnapshot(dataDir,readUnitTemplates)}={}) {
  const data = prepareWmsData(await readSnapshot());
  const { activeCards, incidents, incidentPos, vehicles, assignedById } = data;
  // Für Orbit: pro Incident deterministic ordering (wie MapModal: sort by vehicle id)
  const nonGpsByIncident = new Map(); // incidentId -> [vehicleId...]
  for (const v of vehicles) {
    const vid = String(v.id);
    const ass = assignedById.get(vid);
    if (!ass) continue;
    const assKey = String(ass);
    // Prüfen ob GPS/Override existiert – wenn nein, gehört es in den Orbit-Pool
    const { pos, source } = vehiclePosition(v, data, new Map());
    if (!pos || source === "orbit") {
      const arr = nonGpsByIncident.get(assKey) || [];
      arr.push(vid);
      nonGpsByIncident.set(assKey, arr);
    }
  }
  for (const arr of nonGpsByIncident.values()) arr.sort(); // deterministisch

  const cardLabel = c => [c.humanId, c.content].filter(Boolean).join(" – ") || "Kachel";
  const assignments = new Map();
  for (const card of activeCards) {
    for (const id of (card.assignedVehicles || [])) assignments.set(String(id), cardLabel(card));
  }
  const markers = incidents.map(c => ({
    kind: "incident", id: String(c.id), ...incidentPos.get(String(c.id)),
    cardKind: cardKind(c), label: String(c.content || ""), humanId: String(c.humanId || ""),
    location: String(c.location || c.ort || ""), status: c.status,
  }));
  for (const v of vehicles) {
    const vid = String(v.id);
    const result = vehiclePosition(v, data, nonGpsByIncident);
    if (!result.pos) continue;
    markers.push({
      kind: "vehicle", id: vid, ...result.pos,
      label: String(v.label || v.id || "Fahrzeug"), unit: String(v.ort || ""),
      personnel: Number.isFinite(v.mannschaft) ? v.mannschaft : null,
      assignment: assignments.get(vid) || "",
      source: result.source,
    });
  }
  return markers;
}
