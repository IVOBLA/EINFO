/* ESAS – Lagekarte-Integration
 * Wird vom Asset-Proxy in die (proxied) Lagekarte eingehängt. Zwei Funktionen:
 *
 *  1) WMS-Overlays "lage:incidents" (Einsätze) und "lage:vehicles" (Fahrzeuge)
 *     aus dem ESAS-WMS fest in die Hauptkarte einbinden (über /api/wms).
 *  1b) Zusatz-Layer "Einzugsgebiete" (GeoJSON aus /api/hydro, INSPIRE-Daten in
 *      PostGIS). Ein-/Ausschalten im ESAS-Bedienfeld, Klick auf ein Teilgebiet
 *      zeigt das gesamte oberliegende Einzugsgebiet.
 *  2) Automatischer Export: fängt den Datei-Download der Lagekarte-Export-
 *     Funktion ab und schickt ihn an ESAS, wo EINE feste Datei überschrieben
 *     wird. Zusätzlich optional alle 5 Minuten automatisch ausgelöst.
 *
 * Es wird NICHTS an der Lagekarte-main.js geändert – das Skript hängt sich
 * zur Laufzeit an window.L.Map.addInitHook (Leaflet ist global) und überlebt
 * damit jede Cache-Aktualisierung der main.js.
 */
(function () {
  "use strict";
  if (window.__esasIntegration) return;
  window.__esasIntegration = true;

  // ---------------------------------------------------------------------------
  // Konfiguration
  // ---------------------------------------------------------------------------
  // ACHTUNG: Diese Layer (lage:incidents/lage:vehicles) über Standard-WMS-GetMap
  // liefert nur die VOLLE Variante "wms-board.mjs". Die Lite-Variante
  // "wms-board-lite.mjs" kennt nur Einsatz/FZG und antwortet auf GetMap mit 400.
  // Auf dem Zielsystem muss daher wms-board.mjs (Port 8090) laufen.
  var WMS_URL = "/api/wms";                 // ESAS-WMS über den Hauptserver (same-origin)
  var WMS_REFRESH_MS = 30000;               // Overlays alle 30 s neu laden (Board ändert sich)
  var EXPORT_ENDPOINT = "/api/lagekarte/export";
  var AUTO_EXPORT_MS = 5 * 60 * 1000;       // alle 5 Minuten
  var LS_AUTO = "esas_auto_export";         // "1" = Auto-Export an
  // Format, das die Auto-Sicherung wählt. Muss einem Wert der Format-Auswahl im
  // Export-Dialog entsprechen (Lagekarte / GeoJSON / GPX / KML).
  // "Lagekarte" = natives Format (alle Symbole/Stile, per "Daten importieren" wieder einlesbar);
  // die Lagekarte speichert es als lagekarte.json.
  var AUTO_FORMAT = "Lagekarte";
  var HYDRO_API = "/api/hydro";
  var LS_HYDRO = "esas_hydro_layer";        // "1" = Layer Einzugsgebiete an
  var LS_INC = "esas_layer_incidents";      // "0" = Einsätze (WMS) ausgeblendet, sonst sichtbar
  var LS_VEH = "esas_layer_vehicles";       // "0" = Fahrzeuge (WMS) ausgeblendet, sonst sichtbar
  var LS_PANEL_MIN = "esas_panel_min";      // "1" = ESAS-Panel minimiert
  var LS_PANEL_POS = "esas_panel_pos";      // {"left":..,"top":..} = verschobene Position
  var HYDRO_MIN_ZOOM = 9;                   // darunter keine Teilgebiete laden (Datenmenge)
  var KEEPALIVE_MS = 5 * 60 * 1000;         // ESAS-Sitzung halten (Server-Leerlauf-Timeout 15 min)

  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function log() { try { console.log.apply(console, ["[ESAS]"].concat([].slice.call(arguments))); } catch (e) {} }

  // ---------------------------------------------------------------------------
  // 1) WMS-Overlays fest einbinden
  // ---------------------------------------------------------------------------
  // localStorage kann in manchen Kontexten werfen (privater Modus, gesperrte Cookies)
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  var wms = { map: null, incidents: null, vehicles: null, hover: null };
  function wmsVisible(key) { return lsGet(key) !== "0"; }   // Standard: sichtbar

  // Einsätze/Fahrzeuge ein- oder ausblenden (Layer entfernen statt transparent:
  // ausgeblendete Ebenen laden dann auch keine Kacheln -> weniger Netzlast)
  function applyWmsState() {
    if (!wms.map) return;
    [[wms.incidents, LS_INC], [wms.vehicles, LS_VEH]].forEach(function (pair) {
      var layer = pair[0];
      if (!layer) return;
      var on = wmsVisible(pair[1]);
      if (on && !wms.map.hasLayer(layer)) layer.addTo(wms.map);
      if (!on && wms.map.hasLayer(layer)) wms.map.removeLayer(layer);
    });
    // Fahrzeuge immer über den Einsätzen (wie im WMS gezeichnet): ein erneut eingeblendeter
    // Einsatz-Layer würde sonst im gemeinsamen overlayPane hinten angehängt und überdecken.
    if (wms.vehicles && wms.map.hasLayer(wms.vehicles)) {
      try { wms.vehicles.bringToFront(); } catch (e) {}
    }
    if (wms.hover) wms.hover.refresh();
  }

  function addWmsOverlays(map) {
    if (map.__esasWms) return;
    map.__esasWms = true;
    var common = {
      format: "image/png",
      transparent: true,
      version: "1.3.0",
      uppercase: true,
      maxZoom: 22,
      pane: "overlayPane"
    };
    var incidents = L.tileLayer.wms(WMS_URL, Object.assign({ layers: "lage:incidents" }, common));
    var vehicles  = L.tileLayer.wms(WMS_URL, Object.assign({ layers: "lage:vehicles" }, common));
    wms.map = map;
    wms.incidents = incidents;
    wms.vehicles = vehicles;
    var hover = typeof window.__esasCreateMarkerHover === "function"
      ? window.__esasCreateMarkerHover(map, function (kind) {
        return map.hasLayer(kind === "vehicle" ? vehicles : incidents);
      }) : null;
    wms.hover = hover;
    applyWmsState();
    log("WMS-Overlays Einsätze + Fahrzeuge eingebunden");

    // Periodisch neu laden, damit neue Einsätze/Fahrzeuge erscheinen (nur sichtbare Ebenen)
    var refreshTimer = setInterval(function () {
      var ts = Date.now();
      [incidents, vehicles].forEach(function (l) {
        try { if (map.hasLayer(l)) l.setParams({ _ts: ts }); } catch (e) {}
      });
      if (hover) hover.refresh();
    }, WMS_REFRESH_MS);
    map.on("unload", function () {
      clearInterval(refreshTimer);
      if (wms.map === map) wms = { map: null, incidents: null, vehicles: null, hover: null };
    });
  }

  function hookMap() {
    if (!(window.L && L.Map && L.Map.addInitHook)) return false;
    // addInitHook läuft bei jeder Map-Erstellung; main.js erstellt die Hauptkarte
    // erst nach DOM-Ready, also NACH diesem Skript -> der Hook greift.
    L.Map.addInitHook(function () {
      var map = this;
      map.whenReady(function () {
        try {
          var id = map._container && map._container.id;
          if (id === "map") {                    // nur Hauptkarte, nicht Modal/Übersicht
            addWmsOverlays(map);
            setupHydroLayer(map);
            // Einhängepunkt für Zusatz-Layer in eigenen Dateien (z. B. weather-layer.js)
            window.__esasMap = map;
            try { window.dispatchEvent(new CustomEvent("esas:map", { detail: { map: map } })); } catch (e) {}
          }
        } catch (e) { console.error("[ESAS] WMS-Hook:", e); }
      });
    });
    return true;
  }

  // ---------------------------------------------------------------------------
  // 1b) Layer "Einzugsgebiete" (GeoJSON, unabhängig vom WMS)
  // ---------------------------------------------------------------------------
  var hydro = { map: null, basins: null, upstream: null, water: null, timer: null, ctrl: null, lastKey: "" };

  function hydroStatus(text) {
    if (hydro.ctrl) hydro.ctrl.textContent = text || "";
  }

  function hydroFetch(url) {
    return fetch(url, { credentials: "include" }).then(function (r) {
      if (r.status === 401) throw new Error("Nicht in ESAS angemeldet – bitte anmelden und Karte neu laden");
      if (r.status === 503) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (j && j.error === "hydro_data_missing")
            throw new Error("Einzugsgebiete nicht importiert (Tabelle einfo.hydro_basins fehlt)");
          throw new Error("Geo-Datenbank nicht erreichbar (Installation bzw. Datenbankdienst prüfen)");
        });
      }
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
  }

  function hydroEnabled() { return localStorage.getItem(LS_HYDRO) === "1"; }

  function showUpstream(basinId) {
    var map = hydro.map;
    hydroStatus("Einzugsgebiet wird berechnet …");
    hydroFetch(HYDRO_API + "/basins/" + encodeURIComponent(basinId) + "/upstream").then(function (f) {
      if (!hydroEnabled()) return;           // inzwischen ausgeschaltet -> nichts anzeigen
      if (hydro.upstream) { map.removeLayer(hydro.upstream); hydro.upstream = null; }
      var p = f.properties || {};
      hydro.upstream = L.geoJSON(f, {
        pane: "esasHydro",
        style: { color: "#0b3d91", weight: 2.5, fillColor: "#1f6fd1", fillOpacity: 0.18 }
      }).addTo(map);
      var waterLine = p.water_name
        ? "Gewässer: <b>" + esc(p.water_name) + "</b><br>" +
          (p.basin_name ? "<small>" + esc(p.basin_name) + "</small><br>" : "")
        : "";
      var waterLink = p.water_key
        ? '<a href="#" data-esas-hydro-wcatch="' + esc(p.water_key) + '">Gesamtes Einzugsgebiet von ' + esc(p.water_name) + "</a><br>" +
          '<a href="#" data-esas-hydro-water="' + esc(p.water_key) + '">Nur Teilgebiete am Gewässer ' + esc(p.water_name) + "</a><br>"
        : "";
      hydro.upstream.bindPopup(
        "<b>Oberliegendes Einzugsgebiet</b><br>" + waterLine +
        "Fläche: " + p.catchment_area_km2 + " km²<br>" +
        "Teilgebiete: " + p.upstream_basin_count + " (inkl. Ausgangsgebiet)<br>" +
        "<small>Gilt am Auslauf des Teilgebiets " + p.basin_id + ".<br>" +
        "Statische INSPIRE-Daten – keine Pegel/Prognose.</small><br>" +
        waterLink +
        '<a href="#" data-esas-hydro-clear="1">Ausblenden</a>'
      ).openPopup();
      hydroStatus("");
    }).catch(function (e) { hydroStatus(e.message); });
  }

  function clearWater() {
    if (hydro.water) { hydro.map.removeLayer(hydro.water); hydro.water = null; }
  }

  function ensureHydroOn() {
    if (hydroEnabled()) return;
    localStorage.setItem(LS_HYDRO, "1");
    var cb = document.querySelector("input[data-esas-hydro]");
    if (cb) cb.checked = true;
    applyHydroState();
  }

  function addWaterLayer(data, style, popupHtml) {
    var map = hydro.map;
    clearWater();
    hydro.water = L.geoJSON(data, { pane: "esasHydro", style: style }).addTo(map);
    hydro.water.bindPopup(popupHtml);
    try { map.fitBounds(hydro.water.getBounds(), { maxZoom: 13 }); } catch (e) {}
    hydro.water.openPopup();
  }

  // Teilgebiete, die direkt am Gewässer liegen (ohne Zubringer)
  function showWater(key) {
    if (!hydro.map) return;
    ensureHydroOn();
    hydroStatus("Gewässer wird geladen …");
    hydroFetch(HYDRO_API + "/waters/basins?key=" + encodeURIComponent(key)).then(function (fc) {
      if (!hydroEnabled()) return;
      var p = fc.properties || {};
      addWaterLayer(fc, { color: "#00838f", weight: 2, fillColor: "#26c6da", fillOpacity: 0.22 },
        "<b>" + esc(p.water_name) + "</b><br>" +
        "Teilgebiete am Gewässer: " + p.basin_count + " (" + p.area_km2 + " km²)<br>" +
        "<small>Ohne Zubringer.</small><br>" +
        '<a href="#" data-esas-hydro-wcatch="' + esc(p.water_key) + '">Gesamtes Einzugsgebiet anzeigen</a><br>' +
        '<a href="#" data-esas-hydro-clear="1">Ausblenden</a>');
      hydroStatus("");
    }).catch(function (e) { hydroStatus(e.message); });
  }

  // Gesamtes Einzugsgebiet an der Mündung (amtliche HZB-Gewässerordnung, inkl. Zubringer)
  function showWaterCatchment(key) {
    if (!hydro.map) return;
    ensureHydroOn();
    hydroStatus("Einzugsgebiet wird berechnet …");
    hydroFetch(HYDRO_API + "/waters/catchment?key=" + encodeURIComponent(key)).then(function (f) {
      if (!hydroEnabled()) return;
      var p = f.properties || {};
      addWaterLayer(f, { color: "#0b3d91", weight: 2.5, fillColor: "#1f6fd1", fillOpacity: 0.2 },
        "<b>Einzugsgebiet " + esc(p.water_name) + "</b><br>" +
        "Fläche an der Mündung: " + p.catchment_area_km2 + " km²<br>" +
        "Teilgebiete: " + p.upstream_basin_count + "<br>" +
        "<small>Nach HZB-Gewässerordnung (INSPIRE, statisch) – keine Pegel/Prognose.</small><br>" +
        '<a href="#" data-esas-hydro-water="' + esc(p.water_key) + '">Nur Teilgebiete am Gewässer</a><br>' +
        '<a href="#" data-esas-hydro-clear="1">Ausblenden</a>');
      hydroStatus("");
    }).catch(function (e) { hydroStatus(e.message); });
  }

  // Gewässersuche im ESAS-Panel
  var waterSearchTimer = null;
  function searchWater(q, out) {
    clearTimeout(waterSearchTimer);
    q = String(q || "").trim();
    if (q.length < 2) { out.innerHTML = ""; return; }
    waterSearchTimer = setTimeout(function () {
      hydroFetch(HYDRO_API + "/waters?q=" + encodeURIComponent(q) + "&limit=8").then(function (j) {
        var list = (j && j.data) || [];
        out.innerHTML = list.length
          ? list.map(function (w) {
              return '<a href="#" data-esas-hydro-wcatch="' + esc(w.water_key) + '" ' +
                'style="display:block;color:#fff;margin-top:3px;text-decoration:none">' +
                "▸ " + esc(w.water_name) + " – " + w.catchment_area_km2 + " km²" +
                (w.outlet_name ? '<br><small style="opacity:.75">' + esc(w.outlet_name) + "</small>" : "") +
                "</a>";
            }).join("")
          : '<small style="opacity:.8">Kein Gewässer gefunden</small>';
      }).catch(function (e) { out.innerHTML = '<small>' + esc(e.message) + "</small>"; });
    }, 300);
  }

  function loadBasins() {
    var map = hydro.map;
    if (!map || !hydroEnabled()) return;
    if (map.getZoom() < HYDRO_MIN_ZOOM) {
      if (hydro.basins) hydro.basins.clearLayers();
      hydro.lastKey = "";
      hydroStatus("Einzugsgebiete: näher zoomen");
      return;
    }
    var b = map.getBounds();
    var bbox = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].map(function (n) { return n.toFixed(3); }).join(",");
    if (bbox === hydro.lastKey) return;
    hydro.lastKey = bbox;
    hydroFetch(HYDRO_API + "/basins?bbox=" + bbox + "&limit=800").then(function (fc) {
      if (!hydroEnabled() || hydro.lastKey !== bbox) return;   // ausgeschaltet oder veraltete Antwort
      hydro.basins.clearLayers();
      hydro.basins.addData(fc);
      hydroStatus(fc && fc.features && fc.features.length ? "" : "Keine Einzugsgebiete in diesem Ausschnitt (Daten: Kärnten)");
    }).catch(function (e) { hydro.lastKey = ""; hydroStatus(e.message); });
  }

  function applyHydroState() {
    var map = hydro.map;
    if (!map) return;
    if (hydroEnabled()) {
      if (!map.hasLayer(hydro.basins)) hydro.basins.addTo(map);
      loadBasins();
    } else {
      if (map.hasLayer(hydro.basins)) map.removeLayer(hydro.basins);
      if (hydro.upstream) { map.removeLayer(hydro.upstream); hydro.upstream = null; }
      clearWater();
      hydro.lastKey = "";
      hydroStatus("");
    }
  }

  function setupHydroLayer(map) {
    if (map.__esasHydro) return;
    map.__esasHydro = true;
    hydro.map = map;
    // Eigene Ebene unter den WMS-Overlays (overlayPane = 400) und unter Markern
    var pane = map.createPane("esasHydro");
    pane.style.zIndex = 380;
    hydro.basins = L.geoJSON(null, {
      pane: "esasHydro",
      renderer: L.canvas({ pane: "esasHydro" }),
      style: { color: "#2b7bb9", weight: 1, fillColor: "#7fb8e6", fillOpacity: 0.06 },
      onEachFeature: function (f, layer) {
        var p = f.properties || {};
        layer.bindTooltip(
          (p.water_name ? esc(p.water_name) + " – " : "") +
          "Teileinzugsgebiet " + esc(p.basin_id) + " – " + p.area_km2 + " km²",
          { sticky: true }
        );
        layer.on("click", function () { showUpstream(p.basin_id); });
      }
    });
    map.on("moveend", function () {
      clearTimeout(hydro.timer);
      hydro.timer = setTimeout(loadBasins, 400);
    });
    document.addEventListener("click", function (ev) {
      var c = ev.target && ev.target.closest ? ev.target.closest("[data-esas-hydro-wcatch]") : null;
      if (c) {
        ev.preventDefault();
        map.closePopup();
        showWaterCatchment(c.getAttribute("data-esas-hydro-wcatch"));
        return;
      }
      var w = ev.target && ev.target.closest ? ev.target.closest("[data-esas-hydro-water]") : null;
      if (w) {
        ev.preventDefault();
        map.closePopup();
        showWater(w.getAttribute("data-esas-hydro-water"));
        return;
      }
      var a = ev.target && ev.target.closest ? ev.target.closest("[data-esas-hydro-clear]") : null;
      if (!a) return;
      ev.preventDefault();
      if (hydro.upstream) { map.removeLayer(hydro.upstream); hydro.upstream = null; }
      clearWater();
      map.closePopup();
    });
    applyHydroState();
    log("Layer Einzugsgebiete bereit");
  }

  // ---------------------------------------------------------------------------
  // 2) Export abfangen und an ESAS schicken (eine Datei überschreiben)
  // ---------------------------------------------------------------------------
  function extFromName(name, blobType) {
    if (name) { var m = /\.([a-z0-9]{1,8})(?:\?|$)/i.exec(name); if (m) return m[1].toLowerCase(); }
    if (blobType) {
      if (blobType.indexOf("json") >= 0) return "geojson";
      if (blobType.indexOf("kml") >= 0) return "kml";
      if (blobType.indexOf("gpx") >= 0) return "gpx";
    }
    return "dat";
  }

  // Rückmeldung im ESAS-Panel (vorher nur in der Browser-Konsole)
  var exportCtrl = null;
  function exportStatus(text, isError) {
    if (!exportCtrl) return;
    exportCtrl.textContent = text || "";
    exportCtrl.style.color = isError ? "#ffb4a8" : "";
  }
  function hhmm() {
    var d = new Date();
    return ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2);
  }

  function sendToEsas(blob, name) {
    var ext = extFromName(name, blob && blob.type);
    return fetch(EXPORT_ENDPOINT + "?ext=" + encodeURIComponent(ext), {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/octet-stream" }, // nicht JSON -> globaler Parser fasst es nicht an
      body: blob
    }).then(function (r) {
      if (r.status === 401) throw new Error("nicht in ESAS angemeldet");
      if (r.status === 422) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          throw new Error((j && j.error) || "Inhalt ungültig");
        });
      }
      if (!r.ok) throw new Error("HTTP " + r.status);
      log("Export in ESAS gespeichert (" + ext + ")");
      exportStatus("Gesichert " + hhmm() + " (" + ext + ")");
    }).catch(function (e) {
      console.error("[ESAS] Export-Upload:", e.message);
      exportStatus("Sicherung fehlgeschlagen: " + e.message, true);
    });
  }

  // Download-Abfang: Export erzeugt <a download> + Blob-URL
  document.addEventListener("click", function (ev) {
    var a = (ev.target && ev.target.closest) ? ev.target.closest("a[download]") : null;
    if (!a) return;
    var href = a.getAttribute("href") || a.href || "";
    if (!href) return;
    // Nur von der Lagekarte erzeugte Dateien (data:/blob:) – nie Server-Links oder den
    // eigenen Sicherungs-Download, sonst würde z. B. eine 404-Meldung als Sicherung landen.
    if (!/^(data|blob):/i.test(href) || a.hasAttribute("data-esas-own")) return;
    // Nur Exporte erfassen, die ESAS selbst ausgelöst hat (Jetzt sichern / Auto).
    // Sonst würden auch fremde Downloads (z.B. Meldungen-CSV) hochgeladen.
    if (!window.__esasCapture) return;
    window.__esasCapture = false;
    clearTimeout(captureTimer);
    var name = a.getAttribute("download") || "";
    var suppress = window.__esasSuppressNext === true;
    window.__esasSuppressNext = false;

    fetch(href).then(function (r) { return r.blob(); })
      .then(function (blob) { return sendToEsas(blob, name); })
      .catch(function (e) { console.error("[ESAS] Export-Blob:", e.message); });

    if (suppress) { ev.preventDefault(); ev.stopPropagation(); } // Auto: kein lokaler Download
  }, true);

  // ---------------------------------------------------------------------------
  // 2b) Automatischer Export über den Export-Dialog (unsichtbar)
  // ---------------------------------------------------------------------------
  var captureTimer = null;
  // Die Lagekarte bindet "Daten exportieren" erst, wenn der Tab "Speichern" geöffnet wird:
  // dann klont sie #save-window nach #save und hängt den Handler an diesen Button. Bis dahin
  // gibt es nur die versteckte Vorlage ohne Handler -> Klick bewirkt nichts.
  // triggerHandler führt nur den jQuery-Handler des Tabs aus (Klonen + Binden), ohne die
  // Seitenleiste zu öffnen.
  function exportButton() {
    var btn = document.querySelector("#save #btn-export-data");
    if (btn) return btn;
    var tab = document.querySelector("#save-tab");
    if (!tab) return null;
    var jq = window.jQuery || window.$;
    if (jq && jq.fn) {
      try { jq(tab).triggerHandler("click"); } catch (e) { console.error("[ESAS] Speichern-Tab:", e); }
    }
    btn = document.querySelector("#save #btn-export-data");
    if (btn) return btn;
    // Rückfall (eigene jQuery-Instanz im Bundle): echter Klick auf den Tab. Öffnet einmalig
    // die Seitenleiste "Speichern"; danach bleibt der Button gebunden.
    try { tab.click(); } catch (e) { console.error("[ESAS] Speichern-Tab:", e); }
    return document.querySelector("#save #btn-export-data");
  }

  // Wartet, bis cond() wahr ist (Abfrage alle 50 ms), höchstens timeoutMs.
  function waitFor(cond, timeoutMs, done) {
    var t0 = Date.now();
    (function tick() {
      var ok = false;
      try { ok = !!cond(); } catch (e) {}
      if (ok || Date.now() - t0 >= timeoutMs) return done(ok);
      setTimeout(tick, 50);
    })();
  }

  var exportRunning = false, exportDeferred = null, exportWaitSince = 0;
  function runAutoExport() {
    if (exportRunning) return;
    // Der Verknüpfungsadapter nutzt denselben nativen Dialog. Seine eigenen
    // Materialisierungen zuerst abschließen, statt eine Sicherung zu verlieren.
    if (window.__esasLinkState && window.__esasLinkState().busy) {
      if (exportDeferred !== null) return;
      if (!exportWaitSince) exportWaitSince = Date.now();
      if (Date.now() - exportWaitSince < 30000) {
        exportStatus("Sicherung wartet auf Lagekarte-Abgleich …");
        exportDeferred = setTimeout(function () { exportDeferred = null; runAutoExport(); }, 500);
        return;
      }
      exportWaitSince = 0;
      exportStatus("Sicherung verschoben: Lagekarte-Abgleich noch aktiv", true);
      return;
    }
    exportWaitSince = 0;
    if (exportDeferred !== null) { clearTimeout(exportDeferred); exportDeferred = null; }
    // Hat der Benutzer gerade selbst einen Dialog der Lagekarte offen, nicht dazwischenfunken
    // (derselbe #customModal) – beim nächsten Intervall erneut versuchen.
    if (document.querySelector("#customModal.show")) {
      exportStatus("Sicherung übersprungen: Dialog der Lagekarte ist geöffnet", true);
      return;
    }
    var btn = exportButton();
    if (!btn) {
      log("Auto-Export: Button nicht gefunden");
      exportStatus("Sicherung fehlgeschlagen: Export-Funktion der Lagekarte nicht gefunden", true);
      return;
    }
    exportRunning = true;
    window.__esasExportBusy = true;
    exportStatus("Sicherung läuft …");

    // Export-Dialog samt Abdunklung vollständig ausblenden (display:none statt opacity:0 –
    // sonst blieb er sichtbar, wenn er nach dem OK noch offen war). Erst entfernen, wenn der
    // Dialog wirklich geschlossen ist.
    var style = document.createElement("style");
    style.textContent =
      "#customModal,.modal-backdrop{display:none !important;}" +
      "body.modal-open{overflow:auto !important;padding-right:0 !important;}";
    document.head.appendChild(style);

    function closeModalHard() {
      var jq = window.jQuery || window.$;
      try { if (jq && jq.fn && jq.fn.modal) jq("#customModal").modal("hide"); } catch (e) {}
    }
    function finish() {
      // Warten, bis Bootstrap den Dialog geschlossen hat (Ausblend-Animation), notfalls erzwingen
      waitFor(function () {
        return !document.querySelector("#customModal.show") && !document.querySelector(".modal-backdrop");
      }, 2500, function (closed) {
        if (!closed) {
          closeModalHard();
          var m = document.querySelector("#customModal");
          if (m) { m.classList.remove("show"); m.style.display = "none"; m.setAttribute("aria-hidden", "true"); }
          document.querySelectorAll(".modal-backdrop").forEach(function (b) { b.remove(); });
          document.body.classList.remove("modal-open");
          document.body.style.paddingRight = "";
        }
        try { style.remove(); } catch (e) {}
        exportRunning = false;
        window.__esasExportBusy = false;
      });
    }
    function fail(msg) {
      window.__esasSuppressNext = false; window.__esasCapture = false;
      exportStatus("Sicherung fehlgeschlagen: " + msg, true);
      closeModalHard();
      finish();
    }

    try { btn.click(); } catch (e) { return fail(e.message); } // öffnet #customModal

    // Erst bestätigen, wenn der Dialog fertig geöffnet ist (Bootstrap ignoriert ein Schließen
    // während der Einblend-Animation – der Dialog blieb dann offen).
    waitFor(function () {
      var m = document.querySelector("#customModal");
      return m && m.classList.contains("show") && document.querySelector("#customBody #export-format-select");
    }, 3000, function (ready) {
      if (!ready) return fail("Export-Dialog der Lagekarte hat sich nicht geöffnet");
      setTimeout(function () {                    // Rest der Einblend-Animation (Bootstrap: 300 ms)
        try {
          var body = document.querySelector("#customBody") || document;
          var out = body.querySelector("#export-type-select");
          if (out) { out.value = "Download"; out.dispatchEvent(new Event("change", { bubbles: true })); }
          var fmt = body.querySelector("#export-format-select");
          if (fmt) {
            var opts = fmt.options || [];
            for (var j = 0; j < opts.length; j++) {
              if ((opts[j].value || opts[j].textContent).toLowerCase() === AUTO_FORMAT.toLowerCase()) {
                fmt.value = opts[j].value;
                fmt.dispatchEvent(new Event("change", { bubbles: true }));
                break;
              }
            }
          }
          window.__esasCapture = true;           // ab jetzt den folgenden Export-Download erfassen
          window.__esasSuppressNext = true;      // und den lokalen Download unterdrücken
          clearTimeout(captureTimer);
          captureTimer = setTimeout(function () { // Sicherung, falls kein Download kommt
            if (!window.__esasCapture) return;
            window.__esasCapture = false;
            window.__esasSuppressNext = false;
            exportStatus("Sicherung fehlgeschlagen: kein Export von der Lagekarte erhalten", true);
          }, 8000);
          var ok = document.querySelector("#btn-custom");
          if (!ok) return fail("Export-Dialog nicht gefunden");
          ok.click();
          finish();
        } catch (e) {
          console.error("[ESAS] Auto-Export:", e);
          fail(e.message);
        }
      }, 350);
    });
  }

  var autoTimer = null;
  function setupAuto() {
    if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
    if (localStorage.getItem(LS_AUTO) === "1") {
      autoTimer = setInterval(runAutoExport, AUTO_EXPORT_MS);
      log("Auto-Export aktiv (alle 5 min)");
    }
  }

  // Letzte Sicherung vom Server holen; nur bei Erfolg eine Datei speichern
  function downloadLatestExport() {
    fetch(EXPORT_ENDPOINT, { credentials: "include", cache: "no-store" }).then(function (r) {
      if (r.status === 401) throw new Error("nicht in ESAS angemeldet");
      if (r.status === 404) throw new Error("noch keine Sicherung vorhanden – zuerst „Jetzt sichern“");
      if (!r.ok) throw new Error("HTTP " + r.status);
      var cd = r.headers.get("Content-Disposition") || "";
      var m = /filename="?([^";]+)"?/i.exec(cd);
      var name = m ? m[1] : "lagekarte_aktuell.json";
      return r.blob().then(function (blob) {
        var url = URL.createObjectURL(blob);
        var a = document.createElement("a");
        a.href = url;
        a.download = name;
        a.setAttribute("data-esas-own", "1");   // nicht als neue Sicherung hochladen
        document.body.appendChild(a);
        a.click();                          // __esasCapture ist hier false -> wird nicht erneut hochgeladen
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
        exportStatus("Heruntergeladen: " + name);
      });
    }).catch(function (e) { exportStatus("Download nicht möglich: " + e.message, true); });
  }

  // Kleines Bedienfeld unten links: Auto-Export an/aus + manuell jetzt
  // Bedienfeld: Kopfzeile zum Verschieben + Minimieren, darunter Ebenen, Gewässersuche, Sicherung.
  // Zustand (minimiert, Position) bleibt je Browser erhalten.
  function buildPanel() {
    var box = document.createElement("div");
    box.setAttribute("data-esas-panel", "1");
    box.style.cssText =
      "position:fixed;z-index:2147483646;left:12px;bottom:12px;width:210px;" +
      "background:#1D3D6F;color:#fff;font:12px sans-serif;border-radius:6px;" +
      "box-shadow:0 2px 6px rgba(0,0,0,.3);opacity:.94;user-select:none";
    var auto = lsGet(LS_AUTO) === "1";
    var row = "cursor:pointer;display:flex;gap:6px;align-items:center;margin-top:3px";
    var sect = "font-size:10px;text-transform:uppercase;letter-spacing:.05em;opacity:.7;margin-top:8px";
    box.innerHTML =
      '<div data-esas-head style="display:flex;align-items:center;gap:6px;padding:5px 8px;cursor:move;' +
      'border-bottom:1px solid rgba(255,255,255,.15)" title="Ziehen zum Verschieben">' +
      '<span style="opacity:.6">⠿</span><b style="flex:1">ESAS</b>' +
      '<button type="button" data-esas-min title="Minimieren" style="cursor:pointer;border:0;' +
      'background:rgba(255,255,255,.15);color:#fff;border-radius:3px;width:22px;height:20px;line-height:18px;padding:0">–</button>' +
      '</div>' +
      '<div data-esas-body style="padding:4px 10px 8px">' +
      '<div style="' + sect + ';margin-top:2px">Ebenen</div>' +
      '<label style="' + row + '"><input type="checkbox" data-esas-inc ' + (wmsVisible(LS_INC) ? "checked" : "") + '> Einsätze</label>' +
      '<label style="' + row + '"><input type="checkbox" data-esas-veh ' + (wmsVisible(LS_VEH) ? "checked" : "") + '> Fahrzeuge</label>' +
      '<label style="' + row + '"><input type="checkbox" data-esas-hydro ' + (hydroEnabled() ? "checked" : "") + '> Einzugsgebiete</label>' +
      '<div data-esas-hydro-status style="font-size:11px;opacity:.85"></div>' +
      '<input type="search" data-esas-water-q placeholder="Gewässer suchen (z. B. Tiebel)" ' +
      'style="margin-top:4px;width:100%;box-sizing:border-box;font:12px sans-serif;user-select:text">' +
      '<div data-esas-water-res style="max-height:160px;overflow:auto"></div>' +
      // Einhängepunkt für Zusatz-Abschnitte aus eigenen Dateien (z. B. weather-layer.js)
      '<div data-esas-ext></div>' +
      '<div style="' + sect + '">Sicherung</div>' +
      '<label style="' + row + '"><input type="checkbox" data-esas-auto ' + (auto ? "checked" : "") + '> Auto-Export (5&nbsp;min)</label>' +
      '<button type="button" data-esas-save style="margin-top:6px;width:100%;cursor:pointer">Jetzt sichern</button>' +
      '<div data-esas-export-status style="font-size:11px;opacity:.85;margin-top:3px"></div>' +
      // kein <a download>: sonst speichert der Browser bei 404 die Fehlermeldung als Datei
      '<a href="#" data-esas-export-dl style="display:block;margin-top:6px;color:#fff;text-decoration:underline;text-align:center">Aktuelle Sicherung herunterladen</a>' +
      '</div>';

    var body = box.querySelector("[data-esas-body]");
    var minBtn = box.querySelector("[data-esas-min]");
    function applyMin() {
      var min = lsGet(LS_PANEL_MIN) === "1";
      body.style.display = min ? "none" : "";
      box.style.width = min ? "auto" : "210px";
      minBtn.textContent = min ? "+" : "–";
      minBtn.title = min ? "Aufklappen" : "Minimieren";
      fitPanel(box);
    }
    minBtn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      lsSet(LS_PANEL_MIN, lsGet(LS_PANEL_MIN) === "1" ? "0" : "1");
      applyMin();
    });

    var incCb = box.querySelector("input[data-esas-inc]");
    var vehCb = box.querySelector("input[data-esas-veh]");
    incCb.addEventListener("change", function () { lsSet(LS_INC, incCb.checked ? "1" : "0"); applyWmsState(); });
    vehCb.addEventListener("change", function () { lsSet(LS_VEH, vehCb.checked ? "1" : "0"); applyWmsState(); });

    var hydroCb = box.querySelector("input[data-esas-hydro]");
    hydro.ctrl = box.querySelector("[data-esas-hydro-status]");
    hydroCb.addEventListener("change", function () {
      lsSet(LS_HYDRO, hydroCb.checked ? "1" : "0");
      applyHydroState();
    });
    var autoCb = box.querySelector("input[data-esas-auto]");
    autoCb.addEventListener("change", function () {
      lsSet(LS_AUTO, autoCb.checked ? "1" : "0");
      setupAuto();
    });
    box.querySelector("[data-esas-save]").addEventListener("click", runAutoExport);
    exportCtrl = box.querySelector("[data-esas-export-status]");
    box.querySelector("[data-esas-export-dl]").addEventListener("click", function (ev) {
      ev.preventDefault();
      downloadLatestExport();
    });
    var wq = box.querySelector("input[data-esas-water-q]");
    var wres = box.querySelector("[data-esas-water-res]");
    wq.addEventListener("input", function () { searchWater(wq.value, wres); });

    // Klicks/Scrollen im Panel nicht an die Karte weitergeben (sonst zoomt/verschiebt sie mit)
    ["mousedown", "dblclick", "wheel", "touchstart"].forEach(function (t) {
      box.addEventListener(t, function (ev) { ev.stopPropagation(); }, { passive: true });
    });

    document.body.appendChild(box);
    try {
      window.dispatchEvent(new CustomEvent("esas:panel", { detail: { box: box, ext: box.querySelector("[data-esas-ext]") } }));
    } catch (e) {}
    restorePanelPos(box);
    makeDraggable(box, box.querySelector("[data-esas-head]"));
    applyMin();
    window.addEventListener("resize", function () { fitPanel(box); });
  }

  // Inhalt nie höher als das Fenster (Kopfzeile + Rand bleiben sichtbar, Rest scrollt),
  // danach Position in den sichtbaren Bereich ziehen – auch an der Standardposition unten links.
  function fitPanel(box) {
    var head = box.querySelector("[data-esas-head]");
    var body = box.querySelector("[data-esas-body]");
    if (body) {
      var headH = head ? head.getBoundingClientRect().height : 30;
      body.style.maxHeight = Math.max(60, window.innerHeight - headH - 24) + "px";
      body.style.overflowY = "auto";
    }
    clampPanel(box);
  }

  // Panel in den sichtbaren Bereich zwingen (z. B. nach Fenster-Verkleinerung)
  function clampPanel(box) {
    var r = box.getBoundingClientRect();
    if (box.style.bottom !== "auto") {                 // Standardposition unten links
      if (r.top < 0) {                                 // höher als das Fenster -> oben anschlagen
        box.style.bottom = "auto";
        box.style.top = "0px";
        box.style.left = Math.max(0, r.left) + "px";
      }
      return;
    }
    var left = Math.min(Math.max(0, r.left), Math.max(0, window.innerWidth - r.width));
    var top = Math.min(Math.max(0, r.top), Math.max(0, window.innerHeight - r.height));
    box.style.left = left + "px";
    box.style.top = top + "px";
  }

  function restorePanelPos(box) {
    var pos = null;
    try { pos = JSON.parse(lsGet(LS_PANEL_POS) || "null"); } catch (e) { pos = null; }
    if (!pos || !isFinite(pos.left) || !isFinite(pos.top)) return;
    box.style.bottom = "auto";
    box.style.left = pos.left + "px";
    box.style.top = pos.top + "px";
    fitPanel(box);
  }

  // Verschieben über die Kopfzeile (Maus, Touch, Stift). Doppelklick = zurück nach unten links.
  function makeDraggable(box, handle) {
    var start = null;
    handle.addEventListener("pointerdown", function (ev) {
      if (ev.button !== 0 || (ev.target && ev.target.closest && ev.target.closest("button"))) return;
      var r = box.getBoundingClientRect();
      start = { x: ev.clientX, y: ev.clientY, left: r.left, top: r.top };
      box.style.bottom = "auto";
      box.style.left = r.left + "px";
      box.style.top = r.top + "px";
      try { handle.setPointerCapture(ev.pointerId); } catch (e) {}
      ev.preventDefault();
    });
    handle.addEventListener("pointermove", function (ev) {
      if (!start) return;
      box.style.left = (start.left + ev.clientX - start.x) + "px";
      box.style.top = (start.top + ev.clientY - start.y) + "px";
      clampPanel(box);
    });
    function end(ev) {
      if (!start) return;
      start = null;
      try { handle.releasePointerCapture(ev.pointerId); } catch (e) {}
      var r = box.getBoundingClientRect();
      lsSet(LS_PANEL_POS, JSON.stringify({ left: Math.round(r.left), top: Math.round(r.top) }));
    }
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
    handle.addEventListener("dblclick", function () {
      lsSet(LS_PANEL_POS, "");
      box.style.top = "";
      box.style.left = "12px";
      box.style.bottom = "12px";
    });
  }


  // ---------------------------------------------------------------------------
  // Start
  // ---------------------------------------------------------------------------
  // Die Lagekarte lädt ihre Kacheln login-frei (assetproxy/wms). Ohne eigene ESAS-Anfrage
  // läuft die Sitzung nach dem Leerlauf-Timeout ab -> Auto-Export und Einzugsgebiete
  // bekämen 401. Nur bei sichtbarem Tab, damit verdeckte Tabs kein Netz belasten.
  function setupKeepAlive() {
    setInterval(function () {
      if (document.visibilityState !== "visible") return;
      fetch("/api/user/me", { credentials: "include", cache: "no-store" }).catch(function () {});
    }, KEEPALIVE_MS);
  }

  function init() {
    buildPanel();
    setupAuto();
    setupKeepAlive();
  }
  if (!hookMap()) {
    var tries = 0, iv = setInterval(function () { if (hookMap() || ++tries > 50) clearInterval(iv); }, 100);
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
