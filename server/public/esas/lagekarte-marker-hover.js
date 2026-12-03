/* ESAS – Hoverinformationen über den bestehenden, nicht interaktiven WMS-Punkten. */
(function () {
  "use strict";

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function content(marker) {
    var lines = [];
    if (marker.kind === "vehicle") {
      lines.push("<strong>" + esc(marker.label) + "</strong>");
      if (marker.unit) lines.push(esc(marker.unit));
      if (marker.personnel != null) lines.push("Mannschaft: " + esc(marker.personnel));
      if (marker.assignment) lines.push("Zuordnung: " + esc(marker.assignment));
      var source = { gps: "GPS", manual: "Manuell", orbit: "Bei Einsatzkachel" }[marker.source];
      if (source) lines.push("Position: " + source);
    } else {
      var kind = { incident: "Einsatz", section: "Abschnitt", area: "Bereich" }[marker.cardKind] || "Einsatz";
      lines.push("<strong>" + kind + (marker.humanId ? ": " + esc(marker.humanId) : "") + "</strong>");
      if (marker.label) lines.push(esc(marker.label));
      if (marker.location) lines.push(esc(marker.location));
      if (marker.status === "neu") lines.push("Status: Neu");
      if (marker.status === "in-bearbeitung") lines.push("Status: In Bearbeitung");
    }
    return lines.join("<br>");
  }

  window.__esasCreateMarkerHover = function (map, isVisible) {
    var markers = [], tooltip = null, current = null, generation = 0, disposed = false;
    var request = null, moving = false, lastCursor = null;

    function hide() {
      if (tooltip) { map.removeLayer(tooltip); tooltip = null; }
      current = null;
    }

    function refresh() {
      if (disposed) return;
      var seq = ++generation;
      if (request) request.abort();
      request = null;
      markers = [];
      hide();
      if (!isVisible("incident") && !isVisible("vehicle")) { lastCursor = null; return; }
      request = new AbortController();
      return fetch("/api/lagekarte/markers", {
        credentials: "include", cache: "no-store", signal: request.signal
      }).then(function (response) {
        if (!response.ok) throw new Error("HTTP " + response.status);
        return response.json();
      }).then(function (data) {
        if (disposed || seq !== generation) return;
        markers = (Array.isArray(data.markers) ? data.markers : []).filter(function (marker) {
          return marker && (marker.kind === "incident" || marker.kind === "vehicle") &&
            Number.isFinite(marker.lat) && Number.isFinite(marker.lng);
        });
        if (lastCursor && !moving) onMouseMove({ containerPoint: lastCursor });
      }).catch(function () {
        if (seq !== generation || disposed) return;
        markers = [];
        hide();
      }).finally(function () {
        if (seq === generation) request = null;
      });
    }

    function onMouseMove(event) {
      if (moving || !event.containerPoint) { leave(); return; }
      lastCursor = event.containerPoint;
      var cursor = lastCursor, best = null, distance = Infinity;
      markers.forEach(function (marker) {
        if (!isVisible(marker.kind)) return;
        var pixel = map.latLngToContainerPoint([marker.lat, marker.lng]);
        var dx = cursor.x - pixel.x, dy = cursor.y - pixel.y;
        var d2 = dx * dx + dy * dy;
        var radius = marker.kind === "vehicle" ? 7 : 8;
        // Nächster sichtbarer Punkt; bei Gleichstand liegt das Fahrzeug über dem Einsatz.
        if (d2 <= radius * radius && (d2 < distance || (d2 === distance && marker.kind === "vehicle"))) {
          best = marker;
          distance = d2;
        }
      });
      if (!best) { hide(); return; }
      if (best === current) return;
      hide();
      current = best;
      tooltip = L.tooltip({ direction: "top", offset: [0, -7], opacity: 0.97, interactive: false })
        .setLatLng([best.lat, best.lng]).setContent(content(best)).addTo(map);
    }

    function leave() { lastCursor = null; hide(); }
    function startMove() { moving = true; leave(); }
    function endMove() { moving = false; }
    function dispose() {
      disposed = true;
      ++generation;
      if (request) request.abort();
      markers = [];
      hide();
      map.off("mousemove", onMouseMove);
      map.off("mouseout", leave);
      map.off("movestart", startMove);
      map.off("moveend", endMove);
      map.off("unload", dispose);
    }

    map.on("mousemove", onMouseMove);
    map.on("mouseout", leave);
    map.on("movestart", startMove);
    map.on("moveend", endMove);
    map.on("unload", dispose);
    return { refresh: refresh, hide: hide, dispose: dispose };
  };
})();
