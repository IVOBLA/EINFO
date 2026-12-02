/*
 * ESAS – Wetter-Layer für die Lagekarte (GeoSphere Austria).
 *
 * Eigenständige Datei (bei Updates einfach austauschbar). Wird von assetProxy.mjs
 * nach lagekarte-integration.js eingebunden und hängt sich an deren Einhängepunkte:
 *   - window.__esasMap / Ereignis "esas:map"    -> Hauptkarte
 *   - [data-esas-ext] / Ereignis "esas:panel"   -> Abschnitt im ESAS-Bedienfeld
 *
 * Layer (je Browser ein-/ausblendbar, Zustand in localStorage):
 *   - Wetterwarnungen: Gemeinden eingefärbt nach Warnstufe (gelb/orange/rot)
 *   - Wetter-Raster:   Niederschlag, Böen, Temperatur … als Rasterzellen (Auswahl im Panel)
 * Daten: /api/weather/* (Server lädt sie bei GeoSphere, siehe server/services/weather/).
 */
(function () {
  "use strict";
  if (window.__esasWeather) return;
  window.__esasWeather = true;

  var API = "/api/weather";
  var REFRESH_MS = 5 * 60 * 1000;
  var LS_WARN = "esas_wx_warnings";   // "1" = Warnungen sichtbar
  var LS_GRID = "esas_wx_grid";       // "1" = Raster sichtbar
  var LS_VAR = "esas_wx_var";         // gewählter Kennwert

  // Kennwerte im Raster: Farbstufen (Untergrenzen) und Farben
  var BLUE = ["#c6e8ff", "#8fd0ff", "#4aa8ff", "#1f78ff", "#1449c8", "#5b2bc4", "#9b1fb5", "#d6157a", "#e8112d"];
  var WIND = ["#fff3b0", "#ffd36b", "#ffae42", "#ff7f2a", "#f4511e", "#d32f2f", "#9c1b1b", "#5e0b0b"];
  var VARS = {
    precip24h: { steps: [1, 5, 10, 20, 30, 40, 60, 80, 100], colors: BLUE },
    precip1h: { steps: [0.1, 0.5, 1, 2, 5, 10, 20, 30, 50], colors: BLUE },
    precip3h: { steps: [0.1, 0.5, 1, 2, 5, 10, 20, 30, 50], colors: BLUE },
    precip48h: { steps: [1, 5, 10, 20, 30, 40, 60, 80, 100], colors: BLUE },
    snow48h: { steps: [1, 2, 5, 10, 20, 30, 50, 80, 120], colors: BLUE },
    gust3h: { steps: [30, 40, 50, 60, 70, 80, 100, 120], colors: WIND },
    gust48h: { steps: [30, 40, 50, 60, 70, 80, 100, 120], colors: WIND },
    wind: { steps: [20, 30, 40, 50, 60, 70, 80, 100], colors: WIND },
    temp: { steps: [-15, -10, -5, 0, 5, 10, 15, 20, 25, 30], colors: ["#3b1c8c", "#2c5fd0", "#3aa0e8", "#8fd3f5", "#d9f0d3", "#c4e687", "#ffe066", "#ffb347", "#ff7043", "#d32f2f"], showAll: true },
    tempMin48h: { steps: [-15, -10, -5, 0, 5, 10, 15, 20, 25, 30], colors: ["#3b1c8c", "#2c5fd0", "#3aa0e8", "#8fd3f5", "#d9f0d3", "#c4e687", "#ffe066", "#ffb347", "#ff7043", "#d32f2f"], showAll: true },
    tempMax48h: { steps: [-15, -10, -5, 0, 5, 10, 15, 20, 25, 30], colors: ["#3b1c8c", "#2c5fd0", "#3aa0e8", "#8fd3f5", "#d9f0d3", "#c4e687", "#ffe066", "#ffb347", "#ff7043", "#d32f2f"], showAll: true },
    snowLimitMin48h: { steps: [0, 500, 800, 1000, 1200, 1500, 2000, 2500], colors: ["#08306b", "#2171b5", "#4292c6", "#6baed6", "#9ecae1", "#c6dbef", "#deebf7", "#f7fbff"], showAll: true },
  };
  var VAR_ORDER = ["precip24h", "precip1h", "precip3h", "precip48h", "snow48h", "gust3h", "gust48h", "wind", "temp", "tempMin48h", "tempMax48h", "snowLimitMin48h"];
  var LEVEL_COLORS = { 1: "#ffd600", 2: "#ff9100", 3: "#e53935" };

  var wx = { map: null, warnLayer: null, gridLayer: null, grid: null, warnings: null, ui: null, timer: null, renderer: null };

  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function on(k) { return lsGet(k) === "1"; }
  function hhmm(iso) {
    if (!iso) return "–";
    try { return new Date(iso).toLocaleString("de-AT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); }
    catch (e) { return iso; }
  }
  function ageText(iso) {
    if (!iso) return "kein Stand";
    var min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    return min < 60 ? "vor " + min + " min" : "vor " + Math.round(min / 60) + " h";
  }

  function api(path) {
    return fetch(API + path, { credentials: "include", cache: "no-store" }).then(function (r) {
      if (r.status === 401) throw new Error("Nicht angemeldet (ESAS-Sitzung abgelaufen)");
      if (!r.ok) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          throw new Error(j.error === "weather_not_ready" ? "Wetterdaten noch nicht geladen" : "Fehler " + r.status);
        });
      }
      return r.json();
    });
  }

  function status(text, isError) {
    if (!wx.ui) return;
    wx.ui.status.textContent = text || "";
    wx.ui.status.style.color = isError ? "#ffb4b4" : "";
  }

  // ---------------------------------------------------------------------------
  // Warnungen
  // ---------------------------------------------------------------------------
  function warningPopup(p) {
    var list = (p.warnings || []);
    var html = "<b>" + esc(p.gemeinde) + "</b>";
    if (!list.length) html += "<br>Keine aktiven oder kommenden Warnungen.";
    list.forEach(function (w) {
      html += '<div style="margin-top:6px;padding-left:6px;border-left:4px solid ' + (LEVEL_COLORS[w.level] || "#999") + '">' +
        "<b>" + esc(w.typeName) + "</b> – Stufe " + esc(w.levelName) + (w.active ? " (aktiv)" : " (kommend)") +
        "<br><small>" + esc(hhmm(w.start)) + " – " + esc(hhmm(w.end)) + "</small>" +
        (w.text ? "<br>" + esc(w.text) : "") +
        (w.impacts ? "<br><i>Auswirkungen:</i> " + esc(w.impacts) : "") +
        (w.recommendations ? "<br><i>Empfehlungen:</i> " + esc(w.recommendations) : "") +
        "</div>";
    });
    if (p.thunderstorm) html += "<br>Automatische Gewitterwarnung: Intensität " + esc(p.thunderstorm);
    return '<div style="max-width:300px;max-height:260px;overflow:auto">' + html + "</div>";
  }

  function drawWarnings(fc) {
    wx.warnings = fc;
    if (wx.warnLayer) { wx.map.removeLayer(wx.warnLayer); wx.warnLayer = null; }
    if (!on(LS_WARN)) return;
    wx.warnLayer = L.geoJSON(fc, {
      pane: "esasWxWarn",
      style: function (f) {
        var lvl = f.properties.maxLevel;
        return lvl
          ? { color: LEVEL_COLORS[lvl], weight: 2, fillColor: LEVEL_COLORS[lvl], fillOpacity: 0.35 }
          : { color: "#607d8b", weight: 1, dashArray: "3 3", fillOpacity: 0 };
      },
      pointToLayer: function (f, ll) {
        var lvl = f.properties.maxLevel;
        return L.circleMarker(ll, { pane: "esasWxWarn", radius: 9, color: "#333", weight: 1, fillColor: LEVEL_COLORS[lvl] || "#cfd8dc", fillOpacity: 0.9 });
      },
      onEachFeature: function (f, layer) { layer.bindPopup(warningPopup(f.properties)); },
    }).addTo(wx.map);
  }

  function warningSummary(fc) {
    var n = 0, max = 0;
    (fc.features || []).forEach(function (f) {
      if (f.properties.maxLevel) { n++; max = Math.max(max, f.properties.maxLevel); }
    });
    if (!wx.ui) return;
    wx.ui.warnInfo.innerHTML = n
      ? '<span style="display:inline-block;width:9px;height:9px;border-radius:2px;background:' + LEVEL_COLORS[max] + '"></span> ' +
        n + " Gemeinde" + (n > 1 ? "n" : "") + " mit Warnung"
      : "keine Warnungen";
  }

  function loadWarnings() {
    return api("/warnings").then(function (fc) {
      warningSummary(fc);
      drawWarnings(fc);
      return fc;
    });
  }

  // ---------------------------------------------------------------------------
  // Raster
  // ---------------------------------------------------------------------------
  function colorFor(def, v) {
    var c = null;
    for (var i = 0; i < def.steps.length; i++) if (v >= def.steps[i]) c = def.colors[Math.min(i, def.colors.length - 1)];
    if (c === null && def.showAll) c = def.colors[0];
    return c;
  }

  function currentVar() {
    var v = lsGet(LS_VAR);
    return VARS[v] ? v : "precip24h";
  }

  function drawGrid() {
    if (wx.gridLayer) { wx.map.removeLayer(wx.gridLayer); wx.gridLayer = null; }
    drawLegend();
    if (!on(LS_GRID) || !wx.grid) return;
    var key = currentVar(), def = VARS[key], g = wx.grid;
    var vals = (g.values && g.values[key]) || [];
    var meta = (g.meta && g.meta[key]) || { label: key, unit: "" };
    var hx = g.dLon / 2, hy = g.dLat / 2;
    var group = L.layerGroup();
    g.points.forEach(function (pt, i) {
      var v = vals[i];
      if (v === null || v === undefined) return;
      var col = colorFor(def, v);
      if (!col) return;
      var rect = L.rectangle([[pt[1] - hy, pt[0] - hx], [pt[1] + hy, pt[0] + hx]], {
        pane: "esasWxGrid", renderer: wx.renderer, stroke: false, fillColor: col, fillOpacity: 0.55,
      });
      rect.bindPopup("<b>" + esc(meta.label) + "</b><br>" + esc(v) + " " + esc(meta.unit) +
        '<br><small>Stand ' + esc(hhmm(meta.referenceTime || meta.updatedAt)) + " · " + esc(g.attribution || "") + "</small>");
      group.addLayer(rect);
    });
    wx.gridLayer = group.addTo(wx.map);
  }

  function drawLegend() {
    if (!wx.ui) return;
    var key = currentVar(), def = VARS[key];
    var meta = (wx.grid && wx.grid.meta && wx.grid.meta[key]) || {};
    wx.ui.legend.style.display = on(LS_GRID) ? "" : "none";
    var html = '<div style="display:flex;flex-wrap:wrap;gap:2px;margin-top:3px">';
    def.steps.forEach(function (s, i) {
      html += '<span title="ab ' + esc(s) + '" style="flex:1;min-width:14px;text-align:center;font-size:9px;color:#000;background:' +
        def.colors[Math.min(i, def.colors.length - 1)] + '">' + esc(s) + "</span>";
    });
    html += "</div>";
    var stand = meta.error ? '<span style="color:#ffb4b4">' + esc(meta.error) + "</span>"
      : "Stand " + esc(hhmm(meta.referenceTime || meta.updatedAt)) + " (" + esc(ageText(meta.updatedAt)) + ")";
    // Wetter: Nowcast ausgefallen -> Werte stammen ersatzweise aus der Prognose
    if (meta.fallback) stand += '<br><span style="color:#ffe0a3">' + esc(meta.fallback) + "</span>";
    wx.ui.legend.innerHTML = html + '<div style="font-size:10px;opacity:.85">' + esc(meta.unit || "") + " · " + stand + "</div>";
  }

  function loadGrid() {
    return api("/grid").then(function (g) { wx.grid = g; drawGrid(); return g; });
  }

  // ---------------------------------------------------------------------------
  // Laden / Aktualisieren
  // ---------------------------------------------------------------------------
  function refresh() {
    if (!wx.map) return;
    var jobs = [loadWarnings()];   // Warnungs-Übersicht im Panel immer aktuell halten
    if (on(LS_GRID)) jobs.push(loadGrid());
    Promise.all(jobs.map(function (p) { return p.then(function () { return null; }, function (e) { return e; }); }))
      .then(function (errs) {
        var err = errs.filter(Boolean)[0];
        if (err) { status(err.message, true); return; }
        var w = wx.warnings || {};
        status((w.error ? "Warnungen: " + w.error + " · " : "") + "Warnungen " + ageText(w.updatedAt) + " · " + (w.attribution || "GeoSphere Austria"), !!w.error);
      });
  }

  function startTimer() {
    if (wx.timer) return;
    wx.timer = setInterval(function () {
      if (document.visibilityState === "visible") refresh();
    }, REFRESH_MS);
  }

  function onMap(map) {
    if (wx.map || !map) return;
    wx.map = map;
    // Unter Einzugsgebieten (380) und Einsätzen/Fahrzeugen (overlayPane 400), über der Grundkarte
    if (!map.getPane("esasWxGrid")) { map.createPane("esasWxGrid"); map.getPane("esasWxGrid").style.zIndex = 360; }
    if (!map.getPane("esasWxWarn")) { map.createPane("esasWxWarn"); map.getPane("esasWxWarn").style.zIndex = 370; }
    wx.renderer = L.canvas({ pane: "esasWxGrid" });
    refresh();
    startTimer();
  }

  // ---------------------------------------------------------------------------
  // Panel
  // ---------------------------------------------------------------------------
  function onPanel(ext) {
    if (wx.ui || !ext) return;
    var row = "cursor:pointer;display:flex;gap:6px;align-items:center;margin-top:3px";
    var sect = "font-size:10px;text-transform:uppercase;letter-spacing:.05em;opacity:.7;margin-top:8px";
    var opts = VAR_ORDER.map(function (k) {
      return '<option value="' + k + '"' + (k === currentVar() ? " selected" : "") + ">" + esc(labelOf(k)) + "</option>";
    }).join("");
    var box = document.createElement("div");
    box.setAttribute("data-esas-weather", "1");
    box.innerHTML =
      '<div style="' + sect + '">Wetter</div>' +
      '<label style="' + row + '"><input type="checkbox" data-wx-warn ' + (on(LS_WARN) ? "checked" : "") + "> Wetterwarnungen</label>" +
      '<div data-wx-warninfo style="font-size:11px;opacity:.85;margin-left:20px"></div>' +
      '<label style="' + row + '"><input type="checkbox" data-wx-grid ' + (on(LS_GRID) ? "checked" : "") + "> Wetter-Raster</label>" +
      '<select data-wx-var style="margin-top:3px;width:100%;font:11px sans-serif">' + opts + "</select>" +
      '<div data-wx-legend></div>' +
      '<div data-wx-status style="font-size:10px;opacity:.75;margin-top:3px"></div>';
    ext.appendChild(box);
    wx.ui = {
      status: box.querySelector("[data-wx-status]"),
      warnInfo: box.querySelector("[data-wx-warninfo]"),
      legend: box.querySelector("[data-wx-legend]"),
    };
    box.querySelector("[data-wx-warn]").addEventListener("change", function (ev) {
      lsSet(LS_WARN, ev.target.checked ? "1" : "0");
      if (wx.warnings) drawWarnings(wx.warnings); else refresh();
    });
    box.querySelector("[data-wx-grid]").addEventListener("change", function (ev) {
      lsSet(LS_GRID, ev.target.checked ? "1" : "0");
      if (ev.target.checked && !wx.grid) loadGrid().catch(function (e) { status(e.message, true); });
      else drawGrid();
    });
    box.querySelector("[data-wx-var]").addEventListener("change", function (ev) {
      lsSet(LS_VAR, ev.target.value);
      drawGrid();
    });
    drawLegend();
    if (wx.warnings) warningSummary(wx.warnings);
  }

  var LABELS = {
    precip24h: "Niederschlag letzte 24 h (gemessen)", precip1h: "Niederschlag letzte Stunde (gemessen)",
    precip3h: "Niederschlag nächste 3 h (Nowcast)", precip48h: "Niederschlag nächste 48 h (Prognose)",
    snow48h: "Schneefall nächste 48 h (Wasserwert)", gust3h: "Böen max. nächste 3 h", gust48h: "Böen max. nächste 48 h",
    wind: "Wind aktuell", temp: "Temperatur aktuell", tempMin48h: "Tiefsttemperatur 48 h", tempMax48h: "Höchsttemperatur 48 h",
    snowLimitMin48h: "Schneefallgrenze min. 48 h",
  };
  function labelOf(k) { return LABELS[k] || k; }

  // ---------------------------------------------------------------------------
  // Start: an Karte und Panel der Lagekarte-Integration hängen
  // ---------------------------------------------------------------------------
  if (window.__esasMap) onMap(window.__esasMap);
  window.addEventListener("esas:map", function (ev) { onMap(ev.detail && ev.detail.map); });
  function findPanel() {
    var ext = document.querySelector("[data-esas-ext]");
    if (ext) onPanel(ext);
  }
  window.addEventListener("esas:panel", function (ev) { onPanel(ev.detail && ev.detail.ext); });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", findPanel);
  else findPanel();
})();
