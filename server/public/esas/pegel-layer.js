/*
 * ESAS – Pegel (aktuelle Pegelstände; Quelle umschaltbar, Standard Land Kärnten) in der Lagekarte.
 *
 * Eigenständige Datei (bei Updates austauschbar). Wird von assetProxy.mjs eingebunden und hängt sich an
 * die Einhängepunkte der Lagekarte-Integration:
 *   - window.__esasMap / Ereignis "esas:map"    -> Hauptkarte
 *   - [data-esas-ext] / Ereignis "esas:panel"   -> Schalter „Pegel“ im ESAS-Bedienfeld
 * Beschriftung Abfluss in m³/s (Seen: Wasserstand in cm; umschaltbar über display.value im Config-Modul pegel),
 * Farbe nach Wasserführung (HQ-Klasse), Pfeil nach Trend; Popup mit Verlauf (Quelle + eigene Abrufe).
 * Daten: /api/pegel/gauges. Gemessene Werte, KEINE Prognose.
 */
(function () {
  "use strict";
  if (window.__esasPegel) return;
  window.__esasPegel = true;

  var API = "/api/pegel/gauges";
  var REFRESH_MS = 5 * 60 * 1000;
  var LS_ON = "esas_pegel";
  var pg = { map: null, layer: null, data: null, ui: null, timer: null };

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
  function arrow(t) { return !t ? "" : t.direction === "steigend" ? "▲" : t.direction === "fallend" ? "▼" : "▶"; }
  // Abfluss lesbar runden (wie fmtFlow am Server)
  function q(v) { return v === null || v === undefined ? null : Math.abs(v) < 1 ? Math.round(v * 100) / 100 : Math.abs(v) < 10 ? Math.round(v * 10) / 10 : Math.round(v); }
  function sign(x) { return x > 0 ? "+" : ""; }

  // kleiner Verlauf als SVG: col 1 = Wasserstand (cm), col 2 = Abfluss (m³/s)
  function spark(hist, col, unit) {
    col = col || 1; unit = unit || "cm";
    var pts = (hist || []).filter(function (x) { return x[col] !== null && x[col] !== undefined; })
      .map(function (x) { return [x[0], x[col]]; });
    if (pts.length < 2) return "";
    var t0 = Date.parse(pts[0][0]), t1 = Date.parse(pts[pts.length - 1][0]);
    var vs = pts.map(function (x) { return x[1]; });
    var lo = Math.min.apply(null, vs), hi = Math.max.apply(null, vs);
    var minSpan = col === 2 ? Math.max(0.02, hi * 0.05) : 1;
    if (hi - lo < minSpan) { hi += minSpan / 2; lo -= minSpan / 2; }
    var W = 200, H = 40;
    var d = pts.map(function (x, i) {
      var X = t1 > t0 ? ((Date.parse(x[0]) - t0) / (t1 - t0)) * W : 0;
      var Y = H - ((x[1] - lo) / (hi - lo)) * H;
      return (i ? "L" : "M") + X.toFixed(1) + "," + Y.toFixed(1);
    }).join("");
    return '<svg width="' + W + '" height="' + (H + 2) + '" style="display:block;margin-top:4px;background:#f5f7fa">' +
      '<path d="' + d + '" fill="none" stroke="#1565c0" stroke-width="1.5"/></svg>' +
      '<small>Verlauf ' + esc(hhmm(pts[0][0])) + " – " + esc(hhmm(pts[pts.length - 1][0])) + " (" + esc(col === 2 ? q(lo) : Math.round(lo)) + "–" + esc(col === 2 ? q(hi) : Math.round(hi)) + " " + unit + ")</small>";
  }

  function popup(p, d) {
    var t = p.trend, ft = p.flowTrend, pr = p.precip, c = p.cls || {}, see = p.kind === "See";
    var hasQ = p.flow !== null && p.flow !== undefined;
    var mean = p.mean ? " <small>(" + esc(p.mean.label) + " " + esc(p.mean.value) + ")</small>" : "";
    return '<div style="min-width:210px;max-width:280px"><b>' + (see ? "Seepegel " : "Pegel ") + esc(p.name) + "</b>" + (p.water ? " – " + esc(p.water) : "") +
      '<table style="font-size:12px;margin-top:4px">' +
      (hasQ ? "<tr><td>Abfluss</td><td><b>" + val(q(p.flow), "m³/s") + "</b> " + esc(arrow(ft)) + (see ? "" : mean) + "</td></tr>" +
        (ft ? "<tr><td>Trend Abfluss</td><td>" + esc(ft.direction) + " (" + sign(ft.deltaFlow) + esc(q(ft.deltaFlow)) + " m³/s" +
          (ft.deltaPct !== null && ft.deltaPct !== undefined ? ", " + sign(ft.deltaPct) + esc(ft.deltaPct) + " %" : "") + " in " + esc(ft.minutes) + " min)</td></tr>" : "") : "") +
      "<tr><td>Wasserstand</td><td>" + (hasQ ? "" : "<b>") + val(p.level, "cm") + (hasQ ? "" : "</b>") + " " + esc(arrow(t)) + (see ? mean : "") + "</td></tr>" +
      (t ? "<tr><td>Trend Wasserstand</td><td>" + esc(t.direction) + " (" + sign(t.deltaCm) + esc(t.deltaCm) + " cm in " + esc(t.minutes) + " min)</td></tr>" : "") +
      "<tr><td>Wasserführung</td><td>" + (c.label ? '<span style="padding:0 4px;border-radius:3px;color:#fff;background:' + esc(c.color) + '">' + esc(c.label) + "</span>" : "–") +
      (p.next ? "<br><small>" + esc(p.next.label) + " bei " + esc(p.next.value) + " " + esc(p.next.unit) + "</small>" : "") + "</td></tr>" +
      (p.temp !== null && p.temp !== undefined ? "<tr><td>Wassertemperatur</td><td>" + val(p.temp, "°C") + "</td></tr>" : "") +
      "<tr><td>Messung</td><td>" + esc(hhmm(p.time)) + "</td></tr>" +
      (p.catchmentKm2 ? "<tr><td>Einzugsgebiet</td><td>" + esc(p.catchmentKm2) + " km²</td></tr>" : "") +
      (pr ? "<tr><td>Niederschlag oberhalb</td><td>24 h " + val(pr.precip24h, "mm") + "<br>nächste 3 h " + val(pr.precip3h, "mm") +
        "<br>nächste 48 h " + val(pr.precip48h, "mm") + (pr.coverage !== null && pr.coverage < 0.8 ? "<br><i>nur " + Math.round(pr.coverage * 100) + " % im Wetter-Raster</i>" : "") + "</td></tr>" : "") +
      "</table>" + (p.display === "flow" ? spark(p.history, 2, "m³/s") : spark(p.history, 1, "cm")) +
      "<small>Gemessene Rohdaten, keine Prognose. " + (function () {
        // Quellenangabe des Pegels selbst (mehrere Quellen aktiv), sonst die gemeinsame
        var a = p.attribution || d.attribution || "", u = p.attribution ? p.attributionUrl : d.attributionUrl;
        return u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener">' + esc(a || "Quelle") + "</a>" : esc(a);
      })() +
      "</small></div>";
  }

  function draw() {
    if (pg.layer) { pg.map.removeLayer(pg.layer); pg.layer = null; }
    if (!on() || !pg.data || !pg.map) return;
    var d = pg.data;
    pg.layer = L.geoJSON(d, {
      pane: "esasPegel",
      pointToLayer: function (f, ll) {
        var p = f.properties, c = p.cls || {};
        var byQ = p.display === "flow"; // Abfluss (m³/s) statt Wasserstand (cm)
        var label = byQ ? q(p.flow) : (p.level === null || p.level === undefined ? null : Math.round(p.level));
        var stale = p.ageMinutes !== null && p.ageMinutes > 180;
        var icon = L.divIcon({
          className: "", iconSize: [byQ ? 70 : 56, 22], iconAnchor: [byQ ? 35 : 28, 11],
          html: '<div title="' + esc(p.name) + '" style="display:flex;align-items:center;justify-content:center;gap:2px;height:20px;' +
            "border-radius:4px;border:2px solid #0d47a1;font:bold 11px sans-serif;color:#fff;background:" + esc(c.color || "#1e88e5") +
            (stale ? ";opacity:.55" : "") + '">' + (label === null ? "?" : esc(label)) +
            (byQ ? '<span style="font-size:8px;font-weight:normal">m³/s</span>' : "") +
            '<span style="font-size:9px">' + esc(arrow(byQ ? p.flowTrend : p.trend)) + "</span></div>",
        });
        return L.marker(ll, { icon: icon, pane: "esasPegel", title: p.name, zIndexOffset: (c.level || 0) * 100 });
      },
      onEachFeature: function (f, layer) { layer.bindPopup(popup(f.properties, d)); },
    }).addTo(pg.map);
  }

  function info() {
    if (!pg.ui) return;
    var d = pg.data;
    if (!d) { pg.ui.info.textContent = ""; return; }
    if (d.enabled === false) { pg.ui.info.textContent = "abgeschaltet (Config)"; return; }
    var feats = d.features || [], max = 0;
    feats.forEach(function (f) { max = Math.max(max, (f.properties.cls && f.properties.cls.level) || 0); });
    pg.ui.info.innerHTML = esc(feats.length) + " Pegel · Abruf " + esc(hhmm(d.updatedAt)) +
      (max ? ' · <b style="color:#ffcc80">erhöhte Wasserführung</b>' : "") +
      (d.error ? ' · <span style="color:#ffb4b4">' + esc(d.error) + "</span>" : "");
  }

  function load() {
    return fetch(API, { credentials: "include", cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error("Fehler " + r.status); return r.json(); })
      .then(function (d) { pg.data = d; info(); draw(); })
      .catch(function (e) { if (pg.ui) pg.ui.info.textContent = e.message; });
  }

  function onMap(map) {
    if (pg.map || !map) return;
    pg.map = map;
    // über Einzugsgebieten (esasHydro 380), unter Einsätzen/Fahrzeugen (overlayPane 400)
    if (!map.getPane("esasPegel")) { map.createPane("esasPegel"); map.getPane("esasPegel").style.zIndex = 390; }
    if (on()) load();
    if (!pg.timer) pg.timer = setInterval(function () { if (on() && document.visibilityState === "visible") load(); }, REFRESH_MS);
  }

  function onPanel(ext) {
    if (pg.ui || !ext) return;
    var box = document.createElement("div");
    box.setAttribute("data-esas-pegel", "1");
    box.innerHTML =
      '<div style="font-size:10px;text-transform:uppercase;letter-spacing:.05em;opacity:.7;margin-top:8px">Gewässer</div>' +
      '<label style="cursor:pointer;display:flex;gap:6px;align-items:center;margin-top:3px">' +
      '<input type="checkbox" data-pegel-on ' + (on() ? "checked" : "") + "> Pegel (aktuell)</label>" +
      '<div data-pegel-info style="font-size:11px;opacity:.85;margin-left:20px"></div>';
    ext.appendChild(box);
    pg.ui = { info: box.querySelector("[data-pegel-info]") };
    box.querySelector("[data-pegel-on]").addEventListener("change", function (ev) {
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
