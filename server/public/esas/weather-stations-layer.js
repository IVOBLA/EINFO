/*
 * ESAS – Wetter: Messstationen in der Lagekarte (Quellen umschaltbar: TAWES/GeoSphere, Land Kärnten …).
 *
 * Eigenständige Datei (bei Updates austauschbar). Wird von assetProxy.mjs nach weather-layer.js
 * eingebunden und hängt sich an dieselben Einhängepunkte der Lagekarte-Integration:
 *   - window.__esasMap / Ereignis "esas:map"    -> Hauptkarte
 *   - [data-esas-ext] / Ereignis "esas:panel"   -> eigener Schalter im ESAS-Bedienfeld
 * Daten: /api/weather/stations (Server fragt die eingestellten Quellen ab, siehe server/services/weather/providers/).
 */
(function () {
  "use strict";
  if (window.__esasWeatherStations) return;
  window.__esasWeatherStations = true;

  var API = "/api/weather/stations";
  var REFRESH_MS = 5 * 60 * 1000;
  var LS_ON = "esas_wx_stations";   // "1" = Stationen sichtbar

  var st = { map: null, layer: null, data: null, ui: null, timer: null };

  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function on() { try { return localStorage.getItem(LS_ON) === "1"; } catch (e) { return false; } }
  function setOn(v) { try { localStorage.setItem(LS_ON, v ? "1" : "0"); } catch (e) {} }
  function hhmm(iso) {
    if (!iso) return "–";
    try { return new Date(iso).toLocaleString("de-AT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); }
    catch (e) { return iso; }
  }
  function val(x, unit) { return x === null || x === undefined ? "–" : esc(x) + " " + unit; }

  // Farbe nach Temperatur (wie Raster „Temperatur aktuell“)
  var T_STEPS = [-15, -10, -5, 0, 5, 10, 15, 20, 25, 30];
  var T_COLORS = ["#3b1c8c", "#2c5fd0", "#3aa0e8", "#8fd3f5", "#d9f0d3", "#c4e687", "#ffe066", "#ffb347", "#ff7043", "#d32f2f"];
  function tColor(t) {
    if (t === null || t === undefined) return "#9e9e9e";
    var c = T_COLORS[0];
    for (var i = 0; i < T_STEPS.length; i++) if (t >= T_STEPS[i]) c = T_COLORS[i];
    return c;
  }

  function popup(p, attribution) {
    var x = p.values || {};
    return '<div style="min-width:180px"><b>Messstation ' + esc(p.name) + "</b>" +
      (p.altitude != null ? " (" + esc(p.altitude) + " m)" : "") +
      "<br><small>Messung " + esc(hhmm(p.time)) + "</small>" +
      '<table style="font-size:12px;margin-top:4px">' +
      "<tr><td>Temperatur</td><td><b>" + val(x.temp, "°C") + "</b></td></tr>" +
      (x.wind != null || x.gust != null ? "<tr><td>Wind / Spitze</td><td>" + val(x.wind, "km/h") + " / " + val(x.gust, "km/h") + "</td></tr>" : "") +
      (x.windDir != null ? "<tr><td>Windrichtung</td><td>" + val(x.windDir, "°") + "</td></tr>" : "") +
      "<tr><td>Niederschlag " + esc(p.stepMinutes || 10) + " min</td><td>" + val(x.precip10m, "mm") + "</td></tr>" +
      "<tr><td>Niederschlag 1 h</td><td>" + val(p.precip1h, "mm") + "</td></tr>" +
      "<tr><td>Niederschlag " + esc(p.historyHours || "?") + " h</td><td>" + val(p.precipHistory, "mm") + "</td></tr>" +
      (x.snowDepth != null ? "<tr><td>Schneehöhe</td><td>" + val(x.snowDepth, "cm") + "</td></tr>" : "") +
      (x.humidity != null ? "<tr><td>rel. Feuchte</td><td>" + val(x.humidity, "%") + "</td></tr>" : "") +
      (p.extra || []).map(function (e) { return "<tr><td>" + esc(e.label) + "</td><td>" + val(e.value, e.unit) + "</td></tr>"; }).join("") +
      "</table><small>" + esc(attribution || "Datenquelle: GeoSphere Austria (CC BY 4.0)") + "</small></div>";
  }

  function draw() {
    if (st.layer) { st.map.removeLayer(st.layer); st.layer = null; }
    if (!on() || !st.data || !st.map) return;
    var attribution = st.data.attribution;
    st.layer = L.geoJSON(st.data, {
      pane: "esasWxWarn",
      pointToLayer: function (f, ll) {
        var t = f.properties.values && f.properties.values.temp;
        var icon = L.divIcon({
          className: "",
          iconSize: [44, 20], iconAnchor: [22, 10],
          html: '<div style="display:flex;align-items:center;justify-content:center;height:20px;border-radius:10px;border:1px solid #333;' +
            "font:bold 11px sans-serif;color:" + (t !== null && t !== undefined && t < 5 && t > -5 ? "#000" : "#fff") +
            ";background:" + tColor(t) + '">' + (t === null || t === undefined ? "?" : esc(Math.round(t)) + "°") + "</div>",
        });
        return L.marker(ll, { icon: icon, pane: "esasWxWarn", title: f.properties.name });
      },
      onEachFeature: function (f, layer) { layer.bindPopup(popup(f.properties, attribution)); },
    }).addTo(st.map);
  }

  function info() {
    if (!st.ui) return;
    var d = st.data;
    if (!d) { st.ui.info.textContent = ""; return; }
    if (d.enabled === false) { st.ui.info.textContent = "abgeschaltet (Admin-Panel → Wetter-Einstellungen)"; return; }
    st.ui.info.innerHTML = esc((d.features || []).length) + " Stationen · Stand " + esc(hhmm(d.updatedAt)) +
      (d.error ? ' · <span style="color:#ffb4b4">' + esc(d.error) + "</span>" : "");
  }

  function load() {
    return fetch(API, { credentials: "include", cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error("Fehler " + r.status); return r.json(); })
      .then(function (d) { st.data = d; info(); draw(); })
      .catch(function (e) { if (st.ui) st.ui.info.textContent = e.message; });
  }

  function onMap(map) {
    if (st.map || !map) return;
    st.map = map;
    // gleiche Ebene wie die Warnungen (370): über dem Raster, unter Einsätzen/Fahrzeugen
    if (!map.getPane("esasWxWarn")) { map.createPane("esasWxWarn"); map.getPane("esasWxWarn").style.zIndex = 370; }
    if (on()) load();
    if (!st.timer) st.timer = setInterval(function () { if (on() && document.visibilityState === "visible") load(); }, REFRESH_MS);
  }

  function onPanel(ext) {
    if (st.ui || !ext) return;
    var box = document.createElement("div");
    box.setAttribute("data-esas-weather-stations", "1");
    box.innerHTML =
      '<label style="cursor:pointer;display:flex;gap:6px;align-items:center;margin-top:3px">' +
      '<input type="checkbox" data-wxs-on ' + (on() ? "checked" : "") + "> Messstationen</label>" +
      '<div data-wxs-info style="font-size:11px;opacity:.85;margin-left:20px"></div>';
    // direkt unter den übrigen Wetter-Schaltern einfügen, falls vorhanden
    var wxBox = ext.querySelector("[data-esas-weather]");
    if (wxBox && wxBox.nextSibling) ext.insertBefore(box, wxBox.nextSibling); else ext.appendChild(box);
    st.ui = { info: box.querySelector("[data-wxs-info]") };
    box.querySelector("[data-wxs-on]").addEventListener("change", function (ev) {
      setOn(ev.target.checked);
      if (ev.target.checked) load(); else { draw(); info(); }
    });
    info();
  }

  if (window.__esasMap) onMap(window.__esasMap);
  window.addEventListener("esas:map", function (ev) { onMap(ev.detail && ev.detail.map); });
  function findPanel() { var ext = document.querySelector("[data-esas-ext]"); if (ext) onPanel(ext); }
  window.addEventListener("esas:panel", function (ev) { onPanel(ev.detail && ev.detail.ext); });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", findPanel);
  else findPanel();
})();
