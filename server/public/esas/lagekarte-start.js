/*
 * ESAS – Lagekarte: Startansicht.
 *
 * Die Lagekarte öffnet ohne angemeldetes Konto am Bodensee. Dieses Skript zoomt beim Öffnen auf das
 * eingestellte Gebiet (Admin-Panel → Karte & Geodaten → Lagekarte-Startansicht; Standard: Wetter-Gebiet,
 * z. B. Bezirk Feldkirchen) – aber nur, solange die Karte noch auf ihrer Ausgangsansicht steht. Hat der
 * Benutzer die Karte schon verschoben oder ein Projekt mit eigener Ansicht geladen, bleibt diese.
 * Zusätzlich im ESAS-Bedienfeld: Schaltfläche „Zum Einsatzgebiet“ (jederzeit zurück).
 *
 * Eigenständige Datei, eingebunden über ESAS_SCRIPTS in assetProxy.mjs; Daten: /api/lagekarte/start.
 */
(function () {
  "use strict";
  if (window.__esasStart) return;
  window.__esasStart = true;

  var API = "/api/lagekarte/start";
  var st = { map: null, view: null, initial: null, applied: false, ui: null };

  function log(m) { try { console.log("[ESAS] Startansicht: " + m); } catch (e) {} }

  function load() {
    return fetch(API, { credentials: "include", cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error("Fehler " + r.status); return r.json(); })
      .then(function (d) { st.view = d; info(); return d; });
  }

  function bounds(v) { return L.latLngBounds([v.bbox[1], v.bbox[0]], [v.bbox[3], v.bbox[2]]); }

  function go(v, animate) {
    if (!st.map || !v || !v.enabled || !v.bbox) return false;
    try { st.map.fitBounds(bounds(v), { maxZoom: v.maxZoom || 14, padding: [20, 20], animate: !!animate }); return true; }
    catch (e) { return false; }
  }

  // Steht die Karte noch dort, wo die Lagekarte sie erzeugt hat? (sonst nicht übersteuern)
  function untouched() {
    if (!st.initial) return true;
    var c = st.map.getCenter();
    return st.map.getZoom() === st.initial.zoom &&
      Math.abs(c.lat - st.initial.center.lat) < 1e-6 && Math.abs(c.lng - st.initial.center.lng) < 1e-6;
  }

  function onMap(map) {
    if (st.map || !map) return;
    st.map = map;
    try { st.initial = { center: map.getCenter(), zoom: map.getZoom() }; } catch (e) { st.initial = null; }
    load().then(function (v) {
      if (!v.enabled) return;
      if (!untouched()) { log("Karte bereits verschoben/Projekt geladen – Ansicht bleibt"); return; }
      if (go(v, false)) { st.applied = true; log(v.name); }
    }).catch(function (e) { log("nicht verfügbar (" + e.message + ")"); });
  }

  function info() {
    if (!st.ui) return;
    var v = st.view;
    st.ui.btn.disabled = !v || !v.enabled;
    st.ui.btn.title = v && v.enabled ? "Karte auf " + v.name + " ausrichten" : "Startansicht ausgeschaltet (Admin-Panel)";
  }

  function onPanel(ext) {
    if (st.ui || !ext) return;
    var box = document.createElement("div");
    box.setAttribute("data-esas-start", "1");
    box.innerHTML = '<button type="button" data-start-go style="margin-top:6px;width:100%;cursor:pointer;padding:3px 6px;' +
      'border:1px solid rgba(255,255,255,.5);border-radius:4px;background:transparent;color:inherit">⌖ Zum Einsatzgebiet</button>';
    ext.insertBefore(box, ext.firstChild);
    st.ui = { btn: box.querySelector("[data-start-go]") };
    st.ui.btn.addEventListener("click", function () {
      // jedes Mal neu laden: Einsatzstellen ändern sich
      load().then(function (v) { go(v, true); }).catch(function (e) { log(e.message); });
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
