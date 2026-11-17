/* ESAS – Lagekarte-Integration
 * Wird vom Asset-Proxy in die (proxied) Lagekarte eingehängt. Zwei Funktionen:
 *
 *  1) WMS-Overlays "lage:incidents" (Einsätze) und "lage:vehicles" (Fahrzeuge)
 *     aus dem ESAS-WMS fest in die Hauptkarte einbinden (über /api/wms).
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
  var AUTO_FORMAT = "GeoJSON";

  function log() { try { console.log.apply(console, ["[ESAS]"].concat([].slice.call(arguments))); } catch (e) {} }

  // ---------------------------------------------------------------------------
  // 1) WMS-Overlays fest einbinden
  // ---------------------------------------------------------------------------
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
    incidents.addTo(map);
    vehicles.addTo(map);
    log("WMS-Overlays Einsätze + Fahrzeuge eingebunden");

    // Periodisch neu laden, damit neue Einsätze/Fahrzeuge erscheinen
    setInterval(function () {
      var ts = Date.now();
      try { incidents.setParams({ _ts: ts }); vehicles.setParams({ _ts: ts }); } catch (e) {}
    }, WMS_REFRESH_MS);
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
          if (id === "map") addWmsOverlays(map); // nur Hauptkarte, nicht Modal/Übersicht
        } catch (e) { console.error("[ESAS] WMS-Hook:", e); }
      });
    });
    return true;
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

  function sendToEsas(blob, name) {
    var ext = extFromName(name, blob && blob.type);
    return fetch(EXPORT_ENDPOINT + "?ext=" + encodeURIComponent(ext), {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/octet-stream" }, // nicht JSON -> globaler Parser fasst es nicht an
      body: blob
    }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      log("Export in ESAS gespeichert (" + ext + ")");
    }).catch(function (e) { console.error("[ESAS] Export-Upload:", e.message); });
  }

  // Download-Abfang: Export erzeugt <a download> + Blob-URL
  document.addEventListener("click", function (ev) {
    var a = (ev.target && ev.target.closest) ? ev.target.closest("a[download]") : null;
    if (!a) return;
    var href = a.getAttribute("href") || a.href || "";
    if (!href) return;
    // Nur Exporte erfassen, die ESAS selbst ausgelöst hat (Jetzt sichern / Auto).
    // Sonst würden auch fremde Downloads (z.B. Meldungen-CSV) hochgeladen.
    if (!window.__esasCapture) return;
    window.__esasCapture = false;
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
  function runAutoExport() {
    var btn = document.querySelector("#btn-export-data");
    if (!btn) { log("Auto-Export: Button nicht gefunden"); return; }

    // Dialog kurz unsichtbar schalten, damit kein Flackern entsteht
    var style = document.createElement("style");
    style.textContent = "#customModal{opacity:0 !important;pointer-events:none !important;}";
    document.head.appendChild(style);
    var cleanup = function () { try { style.remove(); } catch (e) {} };

    try {
      btn.click(); // öffnet #customModal mit Format- und Ausgabe-Auswahl
    } catch (e) { cleanup(); return; }

    // Nach dem Öffnen Auswahl setzen und bestätigen
    setTimeout(function () {
      try {
        var body = document.querySelector("#customBody") || document;
        // Ausgabe = Download
        var out = body.querySelector("#export-type-select");
        if (out) { out.value = "Download"; out.dispatchEvent(new Event("change", { bubbles: true })); }
        // Format = AUTO_FORMAT (erste passende Option)
        var selects = body.querySelectorAll("select");
        for (var i = 0; i < selects.length; i++) {
          if (selects[i].id === "export-type-select") continue;
          var opts = selects[i].options || [];
          for (var j = 0; j < opts.length; j++) {
            if ((opts[j].value || opts[j].textContent).toLowerCase().indexOf(AUTO_FORMAT.toLowerCase()) >= 0) {
              selects[i].value = opts[j].value;
              selects[i].dispatchEvent(new Event("change", { bubbles: true }));
              break;
            }
          }
        }
        window.__esasCapture = true;             // ab jetzt den folgenden Export-Download erfassen
        window.__esasSuppressNext = true;        // und den lokalen Download unterdrücken
        setTimeout(function () { window.__esasCapture = false; }, 8000); // Sicherung, falls kein Download kommt
        var ok = document.querySelector("#btn-custom");
        if (ok) ok.click(); else { window.__esasSuppressNext = false; window.__esasCapture = false; }
      } catch (e) { console.error("[ESAS] Auto-Export:", e); }
      setTimeout(cleanup, 500);
    }, 300);
  }

  var autoTimer = null;
  function setupAuto() {
    if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
    if (localStorage.getItem(LS_AUTO) === "1") {
      autoTimer = setInterval(runAutoExport, AUTO_EXPORT_MS);
      log("Auto-Export aktiv (alle 5 min)");
    }
  }

  // Kleines Bedienfeld unten links: Auto-Export an/aus + manuell jetzt
  function buildPanel() {
    var box = document.createElement("div");
    box.style.cssText =
      "position:fixed;z-index:2147483646;left:12px;bottom:12px;padding:8px 10px;" +
      "background:#1D3D6F;color:#fff;font:12px sans-serif;border-radius:6px;" +
      "box-shadow:0 2px 6px rgba(0,0,0,.3);opacity:.92";
    var auto = localStorage.getItem(LS_AUTO) === "1";
    box.innerHTML =
      '<label style="cursor:pointer;display:flex;gap:6px;align-items:center">' +
      '<input type="checkbox" ' + (auto ? "checked" : "") + '> ESAS Auto-Export (5&nbsp;min)</label>' +
      '<button type="button" style="margin-top:6px;width:100%;cursor:pointer">Jetzt sichern</button>' +
      '<a href="/api/lagekarte/export" download style="display:block;margin-top:6px;color:#fff;text-decoration:underline;text-align:center">Aktuelle Sicherung herunterladen</a>';
    var cb = box.querySelector("input");
    cb.addEventListener("change", function () {
      localStorage.setItem(LS_AUTO, cb.checked ? "1" : "0");
      setupAuto();
    });
    box.querySelector("button").addEventListener("click", runAutoExport);
    document.body.appendChild(box);
  }

  // ---------------------------------------------------------------------------
  // Start
  // ---------------------------------------------------------------------------
  function init() {
    buildPanel();
    setupAuto();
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
