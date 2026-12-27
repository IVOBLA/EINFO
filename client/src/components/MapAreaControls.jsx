// client/src/components/MapAreaControls.jsx
// Flächen in der ESAS-Karte: alle Flächen anzeigen, für die geöffnete Kachel zeichnen, ändern und entfernen.
// Gespeichert wird die Verknüpfung der Kachel mit ihrer Fläche (/api/lagekarte/links). Dadurch erscheint
// dieselbe Fläche auch in der Lagekarte, und dort gezeichnete Flächen erscheinen hier.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import MapboxDraw from "@mapbox/mapbox-gl-draw";
import "@mapbox/mapbox-gl-draw/dist/mapbox-gl-draw.css";
import maplibregl from "../utils/maplibre.js";
import { DRAW_STYLES } from "./mapDrawStyles.js";
import { fetchBoard, fetchMapAreas, linkLagekarteObject, removeMapArea, updateMapArea } from "../api";
import { newLifecycleRequestId as newLinkId, sameOperationalScope } from "../utils/operationalScope.js";
import { changesBoard, createLiveRefresh, subscribeOperationalRefresh } from "../utils/liveSocket.js";
import { areaFeatureCollection, esasAreaStyle, geometryBounds, geometryFromDraw, isAreaGeometry, KIND_LABEL, parseApiError } from "../utils/mapAreas.js";

// Tastatur (Entf, Esc) des Zeichenwerkzeugs auch mit MapLibre
MapboxDraw.constants.classes.CANVAS = "maplibregl-canvas";
const SOURCE = "esas-areas";
const DRAWING_CLASS = "esas-area-drawing"; // Markierungen fangen beim Zeichnen keine Klicks ab (index.css)

export default function MapAreaControls({ map, card, cardRef, canEdit, onCardSaved, onDirtyChange }) {
  const [data, setData] = useState(null); // Antwort von GET /api/lagekarte/links
  const [mode, setMode] = useState(null); // null | "draw" | "edit"
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null); // {error, text}
  const drawRef = useRef(null);
  const fittedRef = useRef(false);
  // Stand der Fläche, auf dem die offene Zeichnung beruht. Der Abgleich im Hintergrund ändert ihn nicht, damit der
  // Server eine zwischenzeitliche Änderung durch andere erkennt (409) statt sie still zu überschreiben.
  const baseRef = useRef(null);
  const lidRef = useRef(null); // gleiche Kennung bei erneutem Speichern derselben Zeichnung

  const linkIn = useCallback((d) => d?.links?.find((l) => String(l.incidentId) === String(card.id)) ?? null, [card.id]);
  const link = useMemo(() => linkIn(data), [linkIn, data]);
  const hasArea = isAreaGeometry(link?.geometry);
  const editable = canEdit && card.isEditable !== false && data?.canEdit !== false;
  const kind = KIND_LABEL[card.cardKind] || (card.isArea ? "Abschnitt" : "Einsatz");

  const load = useCallback(async () => {
    const next = await fetchMapAreas();
    if (!sameOperationalScope(card, next)) throw new Error("Arbeitsbereich wurde gewechselt. Karte bitte neu öffnen.");
    setData(next);
    return next;
  }, [card]);

  useEffect(() => {
    let closed = false;
    const fail = (e) => { if (!closed) setMessage({ error: true, text: "Flächen konnten nicht geladen werden: " + parseApiError(e).message }); };
    load().catch(fail);
    // Reine Meldungs- und Aufgabenänderungen laden nichts nach
    const refresh = createLiveRefresh(() => load().catch(fail), { delay: 400 });
    const unsubscribe = subscribeOperationalRefresh(refresh.request, { relevant: changesBoard });
    return () => { closed = true; unsubscribe(); refresh.close(); };
  }, [load]);

  // Ebenen einmal anlegen, Hinweis beim Darüberfahren
  useEffect(() => {
    if (!map) return undefined;
    map.addSource(SOURCE, { type: "geojson", data: areaFeatureCollection([]) });
    map.addLayer({ id: SOURCE + "-fill", type: "fill", source: SOURCE, paint: { "fill-color": ["get", "fillColor"], "fill-opacity": ["get", "fillOpacity"] } });
    map.addLayer({ id: SOURCE + "-line", type: "line", source: SOURCE, layout: { "line-join": "round" },
      paint: { "line-color": ["get", "color"], "line-width": ["get", "weight"], "line-opacity": ["get", "opacity"] } });
    const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false });
    const show = (e) => {
      const p = e.features?.[0]?.properties;
      if (!p || drawRef.current) { popup.remove(); return; }
      popup.setLngLat(e.lngLat).setText(`${p.kind}: ${p.title}`).addTo(map);
    };
    const hide = () => popup.remove();
    map.on("mousemove", SOURCE + "-fill", show);
    map.on("mouseleave", SOURCE + "-fill", hide);
    return () => popup.remove(); // Karte samt Ebenen entfernt MapModal
  }, [map]);

  // Flächen und ihre Bezeichnungen darstellen
  useEffect(() => {
    if (!map || !data) return undefined;
    const collection = areaFeatureCollection(data.links, { currentId: card.id, hiddenLid: mode ? link?.lid : null });
    map.getSource(SOURCE)?.setData(collection);
    const labels = collection.features.map((f) => {
      const [[w, , ], [e, n]] = geometryBounds(f.geometry);
      const el = document.createElement("div");
      el.className = "esas-area-label";
      el.style.borderColor = f.properties.color;
      el.textContent = f.properties.title;
      return new maplibregl.Marker({ element: el, anchor: "bottom" }).setLngLat([(w + e) / 2, n]).addTo(map);
    });
    if (!fittedRef.current) {
      fittedRef.current = true;
      if (hasArea) map.fitBounds(geometryBounds(link.geometry), { padding: 60, duration: 0, maxZoom: 18 });
    }
    return () => labels.forEach((m) => m.remove());
  }, [map, data, card.id, mode, link, hasArea]);

  const stopDrawing = useCallback(() => {
    const draw = drawRef.current;
    drawRef.current = null;
    if (draw && map) { try { map.removeControl(draw); } catch { /* Karte bereits geschlossen */ } }
    map?.getContainer()?.classList.remove(DRAWING_CLASS);
    setMode(null);
    onDirtyChange?.(false);
  }, [map, onDirtyChange]);

  useEffect(() => {
    if (!map || !mode) return undefined;
    const draw = new MapboxDraw({ displayControlsDefault: false, styles: DRAW_STYLES });
    drawRef.current = draw;
    map.addControl(draw);
    map.getContainer().classList.add(DRAWING_CLASS);
    const dirty = () => onDirtyChange?.(true);
    // Schon der erste Eckpunkt zählt als ungespeichert, draw.create kommt erst mit dem Abschluss.
    const clicked = () => { if (draw.getMode() === "draw_polygon") dirty(); };
    // Nach dem Abschluss (Doppelklick) sind die Eckpunkte sofort verschiebbar
    const created = (e) => { dirty(); const id = e.features[0].id; setTimeout(() => { if (drawRef.current === draw) draw.changeMode("direct_select", { featureId: id }); }, 0); };
    // Esc oder Entf ohne verbleibende Fläche: neu zeichnen statt eines leeren Werkzeugs
    const restart = () => setTimeout(() => {
      if (drawRef.current === draw && draw.getMode() !== "draw_polygon" && !draw.getAll().features.length) {
        draw.changeMode("draw_polygon");
        onDirtyChange?.(mode === "edit"); // neue Zeichnung verworfen: nichts mehr zu verlieren
      }
    }, 0);
    map.on("click", clicked);
    map.on("draw.create", created);
    map.on("draw.update", dirty);
    map.on("draw.modechange", restart);
    map.on("draw.delete", restart);
    if (mode === "edit" && hasArea) {
      const [id] = draw.add({ type: "Feature", properties: {}, geometry: link.geometry });
      draw.changeMode("direct_select", { featureId: id });
    } else draw.changeMode("draw_polygon");
    return () => {
      map.off("click", clicked);
      map.off("draw.create", created);
      map.off("draw.update", dirty);
      map.off("draw.modechange", restart);
      map.off("draw.delete", restart);
    };
    // Nur beim Wechsel des Modus: Ein Abgleich im Hintergrund darf die laufende Zeichnung nicht ersetzen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, mode]);

  const areaBase = (l) => (isAreaGeometry(l?.geometry) ? { lid: l.lid, mapRevision: l.mapRevision } : null);
  const start = (next) => { setMessage(null); lidRef.current = null; baseRef.current = areaBase(link); setMode(next); };

  // Nach einem Konflikt den aktuellen Stand holen; die Zeichnung bleibt offen und kann erneut gespeichert werden.
  const refreshAfterConflict = async () => {
    const [areas, board] = await Promise.all([load(), fetchBoard()]);
    const current = Object.values(board?.columns || {}).flatMap((c) => c.items || []).find((c) => String(c.id) === String(card.id));
    if (current) onCardSaved?.(current);
    baseRef.current = areaBase(linkIn(areas)); // ab jetzt ersetzt „Fläche speichern“ bewusst diesen Stand
    lidRef.current = null;
  };

  const save = async () => {
    const draw = drawRef.current;
    // Solange noch gezeichnet wird, hängt der letzte Punkt am Mauszeiger und gehört nicht zur Fläche.
    const geometry = draw && draw.getMode() !== "draw_polygon" ? geometryFromDraw(draw.getAll()) : null;
    if (!geometry) { setMessage({ error: true, text: "Noch keine fertige Fläche: Eckpunkte anklicken, mit Doppelklick abschließen." }); return; }
    setBusy(true);
    setMessage(null);
    try {
      let result;
      const base = baseRef.current;
      if (base) result = await updateMapArea(base.lid, { mapRevision: base.mapRevision, geometry }, cardRef.current);
      else {
        lidRef.current ??= newLinkId();
        result = await linkLagekarteObject({ incidentId: card.id, revision: cardRef.current.revision, lid: lidRef.current,
          geometry, style: esasAreaStyle(cardRef.current.areaColor) }, cardRef.current);
      }
      onCardSaved?.(result?.card);
      await load().catch(() => {}); // gespeichert ist gespeichert; der nächste Abgleich holt die Anzeige nach
      stopDrawing();
      setMessage({ text: "Fläche gespeichert. Sie erscheint auch in der Lagekarte." });
    } catch (e) {
      const { status, message: text } = parseApiError(e);
      // 409: geändert, 404: Fläche inzwischen entfernt
      const reloaded = (status === 409 || status === 404) && await refreshAfterConflict().then(() => true, () => false);
      setMessage({ error: true, text: reloaded
        ? `${text}. Der aktuelle Stand ist geladen: „Fläche speichern“ übernimmt Ihre Zeichnung, „Abbrechen“ verwirft sie.`
        : "Fläche konnte nicht gespeichert werden: " + text });
    } finally { setBusy(false); }
  };

  const remove = async () => {
    if (!window.confirm(`Sind Sie sicher? Die Fläche von „${link.title}“ wird aus ESAS und aus der Lagekarte entfernt.\nDie Kachel und ihre Kräfte bleiben bestehen.`)) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await removeMapArea(link.lid, cardRef.current);
      onCardSaved?.(result?.card);
      await load();
      setMessage({ text: "Fläche entfernt." });
    } catch (e) { setMessage({ error: true, text: "Fläche konnte nicht entfernt werden: " + parseApiError(e).message }); }
    finally { setBusy(false); }
  };

  const button = "px-2 py-1 rounded-md border text-sm disabled:opacity-50 ";
  const pointLinked = link && !hasArea;
  return (
    <div className="flex flex-wrap items-center gap-2 mb-1 text-xs text-gray-700" data-testid="map-area-controls">
      {editable && data && !mode && (hasArea ? <>
        <button type="button" className={button + "bg-white hover:bg-gray-50"} disabled={busy || !map} onClick={() => start("edit")} title="Eckpunkte der Fläche verschieben, hinzufügen oder löschen">Fläche bearbeiten</button>
        <button type="button" className={button + "bg-white text-red-700 border-red-200 hover:bg-red-50"} disabled={busy || !map} onClick={remove} title="Fläche aus ESAS und Lagekarte entfernen, die Kachel bleibt">Fläche entfernen</button>
      </> : card.isArea && !pointLinked && (
        <button type="button" className={button + "bg-white hover:bg-gray-50"} disabled={busy || !map} onClick={() => start("draw")} title={`${kind} als Fläche in die Karte zeichnen`}>Fläche zeichnen</button>
      ))}
      {editable && !mode && card.isArea && pointLinked && <span>Diese Kachel ist in der Lagekarte mit einem Symbol verknüpft. Für eine Fläche zuerst in der Einsatz-Info die Verknüpfung aufheben.</span>}
      {mode && <>
        <button type="button" className={button + "bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700"} disabled={busy} onClick={save}>{busy ? "Speichern…" : "Fläche speichern"}</button>
        <button type="button" className={button + "bg-white hover:bg-gray-50"} disabled={busy} onClick={() => { stopDrawing(); setMessage(null); }}>Abbrechen</button>
        <span>{mode === "draw" ? "Eckpunkte anklicken, mit Doppelklick abschließen. Danach lassen sich die Punkte noch verschieben."
          : "Punkte ziehen. Kleine Punkte dazwischen fügen Eckpunkte ein, „Entf“ löscht den gewählten."}</span>
      </>}
      {message && <span role="status" className={message.error ? "text-red-700 font-semibold" : "text-emerald-700"}>{message.text}</span>}
    </div>
  );
}
