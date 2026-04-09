import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { setVehiclePosition, updateCard } from "../api";
import { MapLayerEditModal } from "./MapLayerEditModal";

const getAssignedVehicles = (card) => {
  if (Array.isArray(card?.assignedVehicles)) return card.assignedVehicles;
  if (Array.isArray(card?.assigned_vehicle_ids)) return card.assigned_vehicle_ids;
  return [];
};

/* ---------------- Map Style (lokaler Caching-Proxy) ---------------- */
const MAP_STYLE = {
  version: 8,
  sources: {
    "base-tiles": {
      type: "raster",
      tiles: [
        window.location.origin +
          "/api/tileproxy/{z}/{x}/{y}.png?url=" +
          encodeURIComponent("https://tile.openstreetmap.org/{z}/{x}/{y}.png"),
      ],
      tileSize: 256,
      maxzoom: 19,
      attribution: "© OpenStreetMap contributors",
    },
  },
  layers: [{ id: "base", type: "raster", source: "base-tiles" }],
};

/* ---------------- Geo Utils ---------------- */
function haversineKm(a, b) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s1 =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) *
      Math.cos((b.lat * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s1));
}

// Offset (Meter/Bearing) -> Lat/Lng
function offsetLatLng(origin, meters, bearingDeg) {
  const R = 6371000; // m
  const br = (bearingDeg * Math.PI) / 180;
  const lat1 = (origin.lat * Math.PI) / 180;
  const lng1 = (origin.lng * Math.PI) / 180;
  const dr = meters / R;

  const lat2 =
    (Math.asin(
      Math.sin(lat1) * Math.cos(dr) +
        Math.cos(lat1) * Math.sin(dr) * Math.cos(br)
    ) *
      180) /
    Math.PI;

  const lng2 =
    ((lng1 +
      Math.atan2(
        Math.sin(br) * Math.sin(dr) * Math.cos(lat1),
        Math.cos(dr) - Math.sin(lat1) * Math.sin((lat2 * Math.PI) / 180)
      )) *
      180) /
    Math.PI;

  return { lat: lat2, lng: lng2 };
}

/* ---------------- Geocoding (Nominatim-Fallback) ---------------- */
async function geocode(address) {
  if (!address) return null;
  // Versuche Server-seitigen Geocode-Endpunkt
  try {
    const res = await fetch(`/api/geocode?q=${encodeURIComponent(address)}`, {
      cache: "no-store",
      credentials: "include",
    });
    if (res.ok) {
      const data = await res.json();
      if (data && Number.isFinite(data.lat) && Number.isFinite(data.lng)) {
        return { lat: Number(data.lat), lng: Number(data.lng), formatted: data.formatted || address };
      }
    }
  } catch (_) {}
  // Nominatim-Fallback
  try {
    const url = new URL("https://nominatim.openstreetmap.org/search");
    url.searchParams.set("format", "json");
    url.searchParams.set("q", address);
    url.searchParams.set("countrycodes", "at");
    url.searchParams.set("limit", "1");
    const res = await fetch(url.toString());
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) {
        return {
          lat: Number(data[0].lat),
          lng: Number(data[0].lon),
          formatted: data[0].display_name || address,
        };
      }
    }
  } catch (_) {}
  return null;
}

const norm = (s) => String(s || "").trim().toLowerCase();
const vehicleGpsKey = (vehicle) => norm(`${vehicle?.label || ""} ${vehicle?.ort || ""}`);

async function loadMergedVehicles() {
  try {
    const r = await fetch("/api/vehicles", { cache: "no-store", credentials: "include" });
    if (!r.ok) return [];
    const data = await r.json();
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

async function loadBoardData() {
  try {
    const res = await fetch("/api/board", { cache: "no-store", credentials: "include" });
    if (!res.ok) return null;
    const data = await res.json();
    if (data && typeof data === "object") return data;
  } catch (error) {
    console.error("Board fetch failed:", error);
  }
  return null;
}

function mergeVehiclesForMap(contextVehiclesById, mergedVehicles) {
  const result = new Map();

  if (Array.isArray(mergedVehicles)) {
    for (const entry of mergedVehicles) {
      if (!entry || entry.id == null) continue;
      result.set(String(entry.id), { ...entry });
    }
  }

  if (contextVehiclesById && typeof contextVehiclesById === "object") {
    for (const value of Object.values(contextVehiclesById)) {
      if (!value || value.id == null) continue;
      const key = String(value.id);
      const merged = result.get(key) || {};
      result.set(key, { ...merged, ...value });
    }
  }

  return [...result.values()];
}

async function loadGpsList() {
  try {
    const res = await fetch("/api/gps", { cache: "no-store", credentials: "include" });
    if (res.ok) return await res.json();
  } catch (e) {
    console.error("GPS fetch failed:", e);
  }
  return [];
}

function buildIncidentHtml(card) {
  const typ = card?.typ || card?.type || "—";
  const alarmzeitSource = card?.createdAt || card?.timestamp;
  const alarmzeit = alarmzeitSource
    ? new Date(alarmzeitSource).toLocaleString("de-AT", { hour12: false })
    : "—";
  const alerted = card?.alerted ?? "—";
  const desc = card?.description ?? "—";
  const addr = card?.additionalAddressInfo || card?.ort || "—";
  const locParts = [];
  if (card?.location) locParts.push(String(card.location));
  const latOk = Number.isFinite(card?.latitude);
  const lngOk = Number.isFinite(card?.longitude);
  if (latOk && lngOk) locParts.push(`(${card.latitude}, ${card.longitude})`);
  const loc = locParts.length ? locParts.join(" ") : "—";

  return `
    <div style="min-width:280px">
      <div style="font-weight:700;margin-bottom:4px">${card?.content || "Einsatz"}</div>
      <div><b>Typ:</b> ${typ}</div>
      <div><b>Alarmzeit:</b> ${alarmzeit}</div>
      <div><b>Alarmiert:</b> ${alerted}</div>
      <div><b>Beschreibung:</b> ${desc}</div>
      <div><b>Adresse:</b> ${addr}</div>
      <div><b>Location:</b> ${loc}</div>
    </div>
  `;
}

/* ----- Lokale Fahrzeug-Icons (doppelte Größe) ----- */
const ICON_SIZE = 44; // 2x
const ICON_RED_URL = "/vehicle-red.gif";
const ICON_GRAY_URL = "/vehicle-gray.png";
const ICON_DRIVE_URL = "/vehicle-drive.gif"; // Fahr-Icon, wenn >100 m vom Einsatz weg

/* ---------------- Layer Helpers ---------------- */
function buildTileUrl(layer) {
  const params = new URLSearchParams();
  params.set("url", layer.url);
  if (layer.subdomains) params.set("subdomains", layer.subdomains);
  if (layer.tms) params.set("tms", "true");
  return `${window.location.origin}/api/tileproxy/{z}/{x}/{y}.png?${params.toString()}`;
}

async function fetchMapLayers() {
  try {
    const res = await fetch("/api/map-layers", { cache: "no-store", credentials: "include" });
    if (res.ok) return await res.json();
  } catch (_) {}
  return [];
}

async function saveMapLayer(layer) {
  const isNew = !layer.id;
  const res = await fetch(
    isNew ? "/api/map-layers" : `/api/map-layers/${layer.id}`,
    {
      method: isNew ? "POST" : "PUT",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(layer),
    }
  );
  if (!res.ok) throw new Error("Speichern fehlgeschlagen");
  return res.json();
}

async function deleteMapLayer(id) {
  await fetch(`/api/map-layers/${id}`, { method: "DELETE", credentials: "include" });
}

/* ---------------- Component ---------------- */
export function MapModal({ context, address, onClose }) {
  const fallbackAddr = address || context?.card?.ort || context?.address || "";

  const mapRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const persistedGeocodeRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const [layers, setLayers] = useState([]);
  const [layerPanelOpen, setLayerPanelOpen] = useState(false);
  const [editingLayer, setEditingLayer] = useState(null); // null = closed, {} = new, {...} = edit
  const activeLayers = useRef(new Set()); // track which layer ids are currently on the map

  // Load saved layers on mount
  useEffect(() => {
    fetchMapLayers().then(setLayers);
  }, []);

  // Apply/remove a single layer on the live map
  const applyLayerToMap = useCallback((layer, map) => {
    const srcId = `custom-${layer.id}`;
    if (map.getSource(srcId)) {
      map.removeLayer(srcId);
      map.removeSource(srcId);
    }
    // "opacity" field stores Transparenz (0=fully opaque, 100=fully transparent).
    // For "Karte" type the transparency field doesn't apply — always fully opaque.
    const opacity = layer.type === "map" ? 1 : (100 - (layer.opacity ?? 0)) / 100;
    map.addSource(srcId, {
      type: "raster",
      tiles: [buildTileUrl(layer)],
      tileSize: 256,
      maxzoom: layer.maxzoom ?? 19,
      attribution: layer.attribution || "",
    });
    map.addLayer({ id: srcId, type: "raster", source: srcId, paint: { "raster-opacity": opacity } });
    activeLayers.current.add(layer.id);
  }, []);

  const removeLayerFromMap = useCallback((layerId, map) => {
    const srcId = `custom-${layerId}`;
    if (map.getSource(srcId)) {
      map.removeLayer(srcId);
      map.removeSource(srcId);
    }
    activeLayers.current.delete(layerId);
  }, []);

  // When layers state changes, sync with live map
  const syncLayers = useCallback(
    (newLayers) => {
      const map = mapInstanceRef.current;
      if (!map || !map.loaded()) return;
      // Remove layers no longer in list
      for (const id of [...activeLayers.current]) {
        if (!newLayers.find((l) => l.id === id)) {
          removeLayerFromMap(id, map);
        }
      }
      // Add/update existing layers
      for (const layer of newLayers) {
        applyLayerToMap(layer, map);
      }
    },
    [applyLayerToMap, removeLayerFromMap]
  );

  const handleSaveLayer = useCallback(
    async (layerData) => {
      try {
        const saved = await saveMapLayer(layerData);
        setLayers((prev) => {
          const idx = prev.findIndex((l) => l.id === saved.id);
          const next = idx >= 0 ? prev.map((l, i) => (i === idx ? saved : l)) : [...prev, saved];
          syncLayers(next);
          return next;
        });
        setEditingLayer(null);
      } catch (e) {
        alert(e.message);
      }
    },
    [syncLayers]
  );

  const handleDeleteLayer = useCallback(
    async (id) => {
      await deleteMapLayer(id);
      setLayers((prev) => {
        const next = prev.filter((l) => l.id !== id);
        syncLayers(next);
        return next;
      });
    },
    [syncLayers]
  );

  const centerFromCard = useMemo(() => {
    const c = context?.card;
    if (!c) return null;
    if (Number.isFinite(c?.latitude) && Number.isFinite(c?.longitude)) {
      return { lat: Number(c.latitude), lng: Number(c.longitude) };
    }
    return null;
  }, [context]);

  useEffect(() => {
    if (!context?.card || !mapRef.current) return;

    persistedGeocodeRef.current = false;

    let cancelled = false;
    let map;
    const vehicleMarkers = new Map(); // key: vid -> marker
    let gpsPollTimer = null;

    const contextCardId = context?.card?.id != null ? String(context.card.id) : null;
    let boardSnapshot = context?.board;

    const persistGeocodeResult = async (coords, formattedAddress) => {
      if (!contextCardId || persistedGeocodeRef.current) return;
      if (!Number.isFinite(coords?.lat) || !Number.isFinite(coords?.lng)) return;
      try {
        const payload = { latitude: coords.lat, longitude: coords.lng };
        if (formattedAddress && !context?.card?.location) {
          payload.location = formattedAddress;
        }
        await updateCard(contextCardId, payload);
        persistedGeocodeRef.current = true;
      } catch (e) {
        console.error("Geocoding-Persistierung fehlgeschlagen:", e);
      }
    };

    const run = async () => {
      try {
        setBusy(true);
        setError("");

        if (!boardSnapshot || typeof boardSnapshot !== "object" || !boardSnapshot.columns) {
          const fetchedBoard = await loadBoardData();
          if (cancelled) return;
          if (fetchedBoard && typeof fetchedBoard === "object") {
            boardSnapshot = fetchedBoard;
          }
        }

        // 1) Zentrum (Koords oder Geocode)
        let center = centerFromCard;
        if (!center) {
          const geo = await geocode(context.card.ort);
          if (cancelled) return;
          if (geo) {
            center = { lat: geo.lat, lng: geo.lng };
            persistGeocodeResult(center, geo.formatted);
          }
        }
        if (!center) {
          center = { lat: 46.7227, lng: 14.0952 };
          setError("Einsatz-Position unbekannt – zeige Karte mit Default-Zentrum.");
        }

        // 2) Map initialisieren
        if (cancelled || !mapRef.current) return;

        map = new maplibregl.Map({
          container: mapRef.current,
          style: MAP_STYLE,
          center: [center.lng, center.lat],
          zoom: 18,
        });

        await new Promise((resolve) => {
          if (map.loaded()) resolve();
          else map.on("load", resolve);
        });
        if (cancelled) { map.remove(); return; }

        mapInstanceRef.current = map;
        // Apply saved custom layers
        const currentLayers = await fetchMapLayers();
        if (!cancelled) {
          setLayers(currentLayers);
          for (const layer of currentLayers) {
            applyLayerToMap(layer, map);
          }
        }

        // 3) Marker-Helfer (Pins für Einsätze)
        const addPin = (pos, color, title, html, { hover = false } = {}) => {
          const el = document.createElement("div");
          el.style.cursor = "pointer";
          el.innerHTML = `<svg viewBox="0 0 24 24" width="28" height="28" style="filter:drop-shadow(0 1px 2px rgba(0,0,0,0.5))">
            <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"
                  fill="${color}" stroke="#333" stroke-width="0.8"/>
          </svg>`;
          const marker = new maplibregl.Marker({ element: el })
            .setLngLat([pos.lng, pos.lat])
            .addTo(map);
          if (hover && html) {
            const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 15 }).setHTML(html);
            el.addEventListener("mouseenter", () => popup.setLngLat([pos.lng, pos.lat]).addTo(map));
            el.addEventListener("mouseleave", () => popup.remove());
          }
          return marker;
        };

        // 4) Aktueller Einsatz (rot)
        addPin(
          center,
          "#d11a1a",
          context.card.content || "Einsatz",
          buildIncidentHtml(context.card),
          { hover: true }
        );

        // 5) Einsätze (Nur Neu & In Bearbeitung)
        const incidents = [];
        const incidentSeen = new Set();

        const pushIncident = (inc) => {
          if (!inc || inc.id == null) return;
          const key = String(inc.id);
          if (incidentSeen.has(key)) return;
          incidentSeen.add(key);
          incidents.push(inc);
        };

        const boardSource = boardSnapshot || context?.board;
        const boardColumns = boardSource?.columns || {};

        for (const inc of boardColumns?.["neu"]?.items || []) pushIncident(inc);
        for (const inc of boardColumns?.["in-bearbeitung"]?.items || []) pushIncident(inc);
        if (contextCardId) pushIncident(context?.card);

        // Positionen der Einsätze
        const incidentPositions = new Map();
        for (const inc of incidents) {
          const incKey = String(inc.id);
          if (Number.isFinite(inc.latitude) && Number.isFinite(inc.longitude)) {
            incidentPositions.set(incKey, { lat: Number(inc.latitude), lng: Number(inc.longitude) });
          } else if (inc.ort) {
            const geo = await geocode(inc.ort);
            if (geo) incidentPositions.set(incKey, { lat: geo.lat, lng: geo.lng });
          }
        }
        if (contextCardId && center) {
          incidentPositions.set(contextCardId, center);
        }

        // 6) Weitere Einsätze (blau)
        for (const inc of incidents) {
          const incKey = String(inc.id);
          if (contextCardId && incKey === contextCardId) continue;
          const pos = incidentPositions.get(incKey);
          if (!pos) continue;
          addPin(pos, "#1e63d1", inc.content || "Einsatz", buildIncidentHtml(inc), { hover: true });
        }

        // 7) Zuweisungen ermitteln
        const assignedById = new Map(); // vehicleId -> incidentId
        for (const c of incidents) {
          for (const vid of getAssignedVehicles(c)) {
            assignedById.set(String(vid), String(c.id));
          }
        }

        // 8) GPS laden & indizieren
        const gpsList = await loadGpsList();
        const gpsByName = new Map(
          gpsList
            .filter((g) => Number.isFinite(Number(g?.lat)) && Number.isFinite(Number(g?.lng)) && g?.realname)
            .map((g) => [norm(g.realname), { ...g, lat: Number(g.lat), lng: Number(g.lng) }])
        );

        // 9a) Gemergte Fahrzeuge laden
        const mergedVehicles = await loadMergedVehicles();
        const manualPosById = new Map(
          mergedVehicles
            .filter((v) =>
              v &&
              v.source !== "gps" &&
              Number.isFinite(v.latitude) &&
              Number.isFinite(v.longitude)
            )
            .map((v) => [String(v.id), { lat: Number(v.latitude), lng: Number(v.longitude) }])
        );

        // 9b) Fahrzeuge platzieren
        const vehiclesArray = mergeVehiclesForMap(context.vehiclesById, mergedVehicles);
        const baseRadiusM = 10;
        const stepDeg = 50;
        const angleByIncident = new Map();

        // Hilfsfunktion: Icon-URL je Status
        const resolveIconUrl = (isAssigned, gpsPos, assignedIncidentId) => {
          if (!isAssigned) return ICON_GRAY_URL;
          if (!gpsPos || !assignedIncidentId || !incidentPositions.has(assignedIncidentId)) {
            return ICON_RED_URL;
          }
          const incCenter = incidentPositions.get(assignedIncidentId);
          const distKm = haversineKm(gpsPos, incCenter);
          return distKm > 0.1 ? ICON_DRIVE_URL : ICON_RED_URL;
        };

        // Client-seitige Zwischenspeicherung manueller Positionen
        const localManualOverrides = new Map(); // vid -> { lat, lng }

        // Hilfsfunktion: Fahrzeug-Marker erzeugen
        const placeVehicleMarker = (position, isAssigned, title, gpsPos, assignedIncidentId, vid) => {
          const iconUrl = resolveIconUrl(isAssigned, gpsPos, assignedIncidentId);
          const canDrag = !gpsPos;

          const img = document.createElement("img");
          img.src = iconUrl;
          img.width = ICON_SIZE;
          img.height = ICON_SIZE;
          img.alt = title || "";
          img.draggable = false;
          img.style.cursor = canDrag ? "grab" : "pointer";

          const marker = new maplibregl.Marker({ element: img, draggable: canDrag })
            .setLngLat([position.lng, position.lat])
            .addTo(map);

          if (canDrag) {
            marker.on("dragstart", () => console.log(`[MapModal] dragstart vid=${vid}`));
            marker.on("dragend", async () => {
              const { lat, lng } = marker.getLngLat();
              console.log(`[MapModal] dragend vid=${vid} lat=${lat} lng=${lng}`);
              try {
                await setVehiclePosition(vid, lat, lng, assignedIncidentId, "manual");
                localManualOverrides.set(vid, { lat, lng });
              } catch (err) {
                marker.setLngLat([position.lng, position.lat]);
                console.error(`[MapModal] persist FAILED vid=${vid}`, err);
                alert("Position konnte nicht gespeichert werden.");
              }
            });
          }

          marker.__setPosition = (pos) => marker.setLngLat([pos.lng, pos.lat]);
          marker.__setIcon = (assigned, gps, incId) => { img.src = resolveIconUrl(assigned, gps, incId); };

          return marker;
        };

        for (const v of vehiclesArray) {
          const vid = String(v.id);
          const gps = gpsByName.get(vehicleGpsKey(v));
          const assignedIncident = assignedById.get(vid);

          const hasManualOverride = manualPosById.has(vid);
          if (!assignedIncident && !gps && !hasManualOverride) continue;

          let pos = null;
          let gpsPos = null;

          if (gps) {
            gpsPos = { lat: Number(gps.lat), lng: Number(gps.lng) };
            pos = gpsPos;
          } else if (hasManualOverride) {
            pos = manualPosById.get(vid);
          } else if (assignedIncident) {
            const centerPos =
              incidentPositions.get(assignedIncident) ||
              (contextCardId === assignedIncident ? center : null);
            const old = angleByIncident.get(assignedIncident) || 0;
            const next = (old + stepDeg) % 360;
            angleByIncident.set(assignedIncident, next);
            if (centerPos) pos = offsetLatLng(centerPos, baseRadiusM, next);
          }
          if (!pos) continue;

          const isAssigned = !!assignedIncident;
          const marker = placeVehicleMarker(pos, isAssigned, v.label || v.id, gpsPos, assignedIncident, vid);

          // Hover-Popup
          const assignedCard =
            assignedIncident && incidents.find((c) => String(c.id) === assignedIncident);
          const assignedInfo = assignedCard ? `<br/><i>zugeordnet: ${assignedCard.content}</i>` : "";
          const ort = v?.ort || "";
          const popupHtml = `<div style="min-width:220px"><b>${v.label || v.id}</b>${ort ? `<br/>${ort}` : ""}${assignedInfo}</div>`;
          const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 15 }).setHTML(popupHtml);
          const markerEl = marker.getElement();
          markerEl.addEventListener("mouseenter", () => popup.setLngLat(marker.getLngLat()).addTo(map));
          markerEl.addEventListener("mouseleave", () => popup.remove());

          vehicleMarkers.set(vid, marker);
        }

        // 10) Initial fokussieren
        map.setCenter([center.lng, center.lat]);
        map.setZoom(18);

        // 11) Live-Update: alle 5 s GPS + Zuweisungen
        gpsPollTimer = setInterval(async () => {
          const list = await loadGpsList();
          const merged = await loadMergedVehicles();

          if (!boardSnapshot || typeof boardSnapshot !== "object" || !boardSnapshot.columns) {
            const refreshedBoard = await loadBoardData();
            if (cancelled) return;
            if (refreshedBoard && typeof refreshedBoard === "object") {
              boardSnapshot = refreshedBoard;
            }
          }

          const boardSourceNow = boardSnapshot || context?.board;

          const manualPosById = new Map(
            merged
              .filter(
                (v) =>
                  v &&
                  v.source !== "gps" &&
                  Number.isFinite(v.latitude) &&
                  Number.isFinite(v.longitude)
              )
              .map((v) => [String(v.id), { lat: Number(v.latitude), lng: Number(v.longitude) }])
          );
          const idx = new Map(
            list
              .filter((g) => Number.isFinite(Number(g?.lat)) && Number.isFinite(Number(g?.lng)) && g?.realname)
              .map((g) => [norm(g.realname), { ...g, lat: Number(g.lat), lng: Number(g.lng) }])
          );

          const assignedNow = new Map();
          const assignedCards = [
            ...(boardSourceNow?.columns?.["neu"]?.items || []),
            ...(boardSourceNow?.columns?.["in-bearbeitung"]?.items || []),
          ];
          for (const card of assignedCards) {
            const cardIdStr = card?.id != null ? String(card.id) : null;
            if (!cardIdStr) continue;
            for (const vid of getAssignedVehicles(card)) {
              assignedNow.set(String(vid), cardIdStr);
            }
          }
          if (contextCardId) {
            for (const vid of getAssignedVehicles(context.card)) {
              assignedNow.set(String(vid), contextCardId);
            }
          }

          const vehiclesNow = mergeVehiclesForMap(context.vehiclesById, merged);

          // Nicht-GPS Fahrzeuge pro Incident deterministisch anwinkeln
          const nonGpsByIncident = new Map();
          for (const v of vehiclesNow) {
            const vid = String(v.id);
            const assignedIncident = assignedNow.get(vid);
            const hasGpsInIdx = !!idx.get(vehicleGpsKey(v));
            if (assignedIncident && !hasGpsInIdx && !manualPosById.has(vid) && !localManualOverrides.has(vid)) {
              const arr = nonGpsByIncident.get(assignedIncident) || [];
              arr.push(vid);
              nonGpsByIncident.set(assignedIncident, arr);
            }
          }
          for (const arr of nonGpsByIncident.values()) arr.sort();

          const baseRadiusM = 10;
          const stepDeg = 50;

          for (const v of vehiclesNow) {
            const vid = String(v.id);
            const gps = idx.get(vehicleGpsKey(v));
            const assignedIncident = assignedNow.get(vid);
            let gpsPos = null;

            const hasManual = manualPosById.has(vid);
            const hasLocalOverride = localManualOverrides.has(vid);

            const shouldBeVisible = !!assignedIncident || !!gps || !!hasManual || hasLocalOverride;

            let marker = vehicleMarkers.get(vid);
            if (!marker && shouldBeVisible) {
              let pos = null;
              if (gps) {
                gpsPos = { lat: Number(gps.lat), lng: Number(gps.lng) };
                pos = gpsPos;
              } else if (hasManual) {
                pos = manualPosById.get(vid);
              } else if (hasLocalOverride) {
                pos = localManualOverrides.get(vid);
              } else if (assignedIncident) {
                const centerPos =
                  incidentPositions.get(assignedIncident) ||
                  (contextCardId === assignedIncident ? center : null);
                if (centerPos) {
                  const arr = nonGpsByIncident.get(assignedIncident) || [];
                  const idxIn = arr.indexOf(vid);
                  const angle = ((idxIn + 1) * stepDeg) % 360;
                  pos = offsetLatLng(centerPos, baseRadiusM, angle);
                }
              }
              if (pos) {
                const isAssigned = !!assignedIncident;
                marker = new maplibregl.Marker({
                  element: (() => {
                    const img = document.createElement("img");
                    img.src = resolveIconUrl(isAssigned, gpsPos, assignedIncident);
                    img.width = ICON_SIZE;
                    img.height = ICON_SIZE;
                    img.alt = v.label || v.id;
                    img.draggable = false;
                    img.style.cursor = !gpsPos ? "grab" : "pointer";
                    return img;
                  })(),
                  draggable: !gpsPos,
                })
                  .setLngLat([pos.lng, pos.lat])
                  .addTo(map);
                marker.__setPosition = (p) => marker.setLngLat([p.lng, p.lat]);
                marker.__setIcon = (assigned, g, incId) => {
                  marker.getElement().src = resolveIconUrl(assigned, g, incId);
                };
                vehicleMarkers.set(vid, marker);
              }
            }

            if (!marker) continue;

            if (gps) {
              localManualOverrides.delete(vid);
              gpsPos = { lat: Number(gps.lat), lng: Number(gps.lng) };
              marker.__setPosition(gpsPos);
            } else if (manualPosById.has(vid)) {
              localManualOverrides.delete(vid);
              marker.__setPosition(manualPosById.get(vid));
            } else if (localManualOverrides.has(vid)) {
              marker.__setPosition(localManualOverrides.get(vid));
            } else if (assignedIncident) {
              const centerPos =
                incidentPositions.get(assignedIncident) ||
                (contextCardId === assignedIncident ? center : null);
              if (centerPos) {
                const arr = nonGpsByIncident.get(assignedIncident) || [];
                const idxIn = arr.indexOf(vid);
                const angle = ((idxIn + 1) * stepDeg) % 360;
                marker.__setPosition(offsetLatLng(centerPos, baseRadiusM, angle));
              } else {
                vehicleMarkers.get(vid)?.remove?.();
                vehicleMarkers.delete(vid);
                continue;
              }
            } else {
              vehicleMarkers.get(vid)?.remove?.();
              vehicleMarkers.delete(vid);
              continue;
            }

            const isAssigned = !!assignedIncident;
            marker.__setIcon(isAssigned, gpsPos, assignedIncident);
          }
        }, 5000);
      } catch (e) {
        setError(e?.message || "Kartenaufbau fehlgeschlagen.");
      } finally {
        setBusy(false);
      }
    };

    run();

    return () => {
      cancelled = true;
      if (gpsPollTimer) clearInterval(gpsPollTimer);
      for (const m of vehicleMarkers.values()) m?.remove?.();
      vehicleMarkers.clear();
      map?.remove?.();
      mapInstanceRef.current = null;
      activeLayers.current.clear();
    };
  }, [context, centerFromCard, applyLayerToMap]);

  if (!context?.card) return null;

  /* --------------- Vollwertige Map --------------- */
  return (
    <div
      className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-xl shadow-2xl w-full max-w-5xl h-[75vh] p-2"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-between items-center mb-2">
          <h4 className="font-semibold text-sm">
            Karte: {context?.card?.content || "Einsatz"} · weitere Einsätze (Neu & In Bearbeitung)
          </h4>
          <div className="flex items-center gap-2">
            <button
              className="px-2 py-1 rounded-md bg-gray-100 hover:bg-gray-200 text-sm border"
              onClick={() => setLayerPanelOpen((v) => !v)}
            >
              Ebenen {layers.length > 0 ? `(${layers.length})` : ""}
            </button>
            <button
              className="px-2 py-1 rounded-md bg-gray-200 hover:bg-gray-300 text-sm"
              onClick={onClose}
            >
              Schließen
            </button>
          </div>
        </div>

        {layerPanelOpen && (
          <div className="absolute top-12 right-2 z-10 bg-white border rounded-lg shadow-lg p-3 w-72 text-sm">
            <div className="flex justify-between items-center mb-2">
              <span className="font-semibold">Kartenlayer</span>
              <button
                className="px-2 py-0.5 rounded bg-blue-600 text-white text-xs hover:bg-blue-700"
                onClick={() => setEditingLayer({})}
              >
                + Hinzufügen
              </button>
            </div>
            {layers.length === 0 && (
              <p className="text-gray-400 text-xs">Keine eigenen Layer gespeichert.</p>
            )}
            {layers.map((l) => (
              <div key={l.id} className="flex items-center justify-between py-1 border-b last:border-0">
                <div className="truncate flex-1 mr-2">
                  <span className="font-medium">{l.name}</span>
                  <span className="ml-1 text-gray-400 text-xs">{l.type === "overlay" ? "Overlay" : "Karte"}</span>
                </div>
                <div className="flex gap-1">
                  <button
                    className="px-1.5 py-0.5 rounded bg-gray-100 hover:bg-gray-200 text-xs"
                    onClick={() => setEditingLayer(l)}
                  >
                    Bearb.
                  </button>
                  <button
                    className="px-1.5 py-0.5 rounded bg-red-100 hover:bg-red-200 text-xs text-red-700"
                    onClick={() => handleDeleteLayer(l.id)}
                  >
                    Löschen
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div ref={mapRef} className="w-full h-full rounded-lg border" />
        {busy && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="px-3 py-1.5 rounded bg-white shadow text-sm">
              Lade…
            </div>
          </div>
        )}
        {!!error && (
          <div className="absolute bottom-3 left-3 px-2 py-1 rounded bg-red-600 text-white text-xs shadow">
            {error}
          </div>
        )}
      </div>

      {editingLayer !== null && (
        <MapLayerEditModal
          layer={editingLayer.id ? editingLayer : null}
          onSave={handleSaveLayer}
          onClose={() => setEditingLayer(null)}
        />
      )}
    </div>
  );
}
