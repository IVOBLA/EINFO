/* ESAS – Lagekarte-Verknüpfung (Arbeitsauftrag 12.12.2026, AP2/AP3/AP5)
 *
 * Verknüpft native Zeichnungen der Lagekarte (lagekarte.info) gezielt mit Kacheln des Einsatzboards:
 *  - Kontextmenü am markierten Objekt: „Als Einsatzabschnitt / Einsatzstelle / freien Bereich
 *    übernehmen“, „Mit bestehender Kachel verknüpfen …“, bei verknüpften Objekten „ESAS-Kachel öffnen“,
 *    „Bezeichnung in ESAS übernehmen …“, „Verknüpfung aufheben“.
 *  - Die ESAS-Standarddialoge öffnen sich in einem eigenen Fenster (/?lagekarteRequest=<id>), das
 *    Ergebnis kommt über den BroadcastChannel „esas-lagekarte“ zurück. Erst nach erfolgreicher
 *    Speicherung erhält die Zeichnung ihre Verknüpfung (options.esasLink = {v:1, lid}).
 *  - Grenzänderungen verknüpfter Flächen gehen mit Geometrierevision an ESAS (409 = Konflikt, keine
 *    stille Überschreibung); ESAS-Änderungen (Bezeichnung, Grenze, neue/aufgehobene Verknüpfungen)
 *    werden über Socket.IO bzw. alle 30 s übernommen und in allen geöffneten Lagekarten nativ angezeigt.
 *  - Neue native Objekte entstehen ausschließlich über den Original-Import der Lagekarte (Text-Import,
 *    unsichtbar wie die Auto-Sicherung) – damit tragen sie Beschriftung, Kontextmenü und Werkzeuge.
 *  - Export: Verknüpfungs-ID optional (Admin-Einstellung), ESAS-Ebenen auf Wunsch als eigenständige
 *    Momentaufnahme (Kreise mit Beschriftung), Kontaktdaten nur bei ausdrücklicher Auswahl.
 *  - Ohne ESAS bleibt die Lagekarte normal bedienbar; Änderungen werden als ausstehend markiert und
 *    bei Wiederverbindung mit Konfliktprüfung abgeglichen.
 *
 * Es wird NICHTS an main.js geändert. Verwendet nur globale Objekte der Lagekarte (map, layers_save,
 * zeichnungen, L, L.PM), das Kontextmenü-Plugin und die Original-Dialoge.
 */
(function () {
  "use strict";
  if (window.__esasLink) return;
  window.__esasLink = true;

  var API = "/api/lagekarte/links";
  var SCOPE_HEADER = "X-EINFO-Operational-Scope";
  var CHANNEL = "esas-lagekarte";
  var REQUEST_PREFIX = "esas.lagekarte.request.";
  var LS_PENDING = "esas_link_pending";        // ausstehende Grenzänderungen (offline/fehlgeschlagen)
  var LS_SNAPSHOT = "esas_export_snapshot";     // JSON {on, incidents, areas, vehicles, contacts}
  var POLL_MS = 30000;
  var EDIT_DEBOUNCE_MS = 800;

  function log() { try { console.log.apply(console, ["[ESAS] Verknüpfung:"].concat([].slice.call(arguments))); } catch (e) {} }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    var b = new Uint8Array(16); crypto.getRandomValues(b);
    b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    var h = [].map.call(b, function (x) { return ("0" + x.toString(16)).slice(-2); }).join("");
    return h.slice(0, 8) + "-" + h.slice(8, 12) + "-" + h.slice(12, 16) + "-" + h.slice(16, 20) + "-" + h.slice(20);
  }

  var st = {
    map: null, ready: false, online: false, scope: null, canEdit: false, linkMetadata: true,
    links: new Map(),            // lid -> Lesemodell aus ESAS
    known: new Map(),            // lid -> {rev, title} zuletzt in dieser Karte angewendet
    tracked: new WeakSet(),      // Layer, die dieser Adapter kennt (keine Fremd-/Importkopien)
    groupMembers: new Set(),     // verknüpfte Objekte auch in ausgeblendeten Benutzergruppen
    cutNative: new WeakMap(),    // native Daten vor dem Entfernen durch Geoman
    cutting: {},                 // lid -> true, solange das Original während eines Schnitts fehlt
    pending: readPending(),      // lid -> {geometry, style, baseRev, seq} (nur das wird gespeichert)
    inflight: {},                // lid -> seq der gerade gesendeten Fassung (nie gespeichert)
    timers: {}, requests: {}, conflicts: {}, removed: {}, notices: [],
    importing: false, queue: [], ui: null, snapshotData: null,
    materializing: {}            // lid -> true, solange der Original-Import läuft (keine Doppelanlage)
  };

  // ---------------------------------------------------------------------------
  // Geometrie und Stil wie der Server normalisieren (Vergleich ohne Hash)
  // ---------------------------------------------------------------------------
  var R = 1e7;
  function rp(p) { return [Math.round(p[0] * R) / R, Math.round(p[1] * R) / R]; }
  function ring(r) {
    var pts = r.map(rp);
    if (pts.length && (pts[0][0] !== pts[pts.length - 1][0] || pts[0][1] !== pts[pts.length - 1][1])) pts.push(pts[0].slice());
    return pts.filter(function (p, i) { return i === 0 || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1]; });
  }
  function normGeom(g) {
    if (!g) return "";
    if (g.type === "Point") return JSON.stringify({ type: "Point", coordinates: rp(g.coordinates) });
    if (g.type === "Polygon") return JSON.stringify({ type: "Polygon", coordinates: g.coordinates.map(ring) });
    if (g.type === "MultiPolygon") return JSON.stringify({ type: "MultiPolygon", coordinates: g.coordinates.map(function (p) { return p.map(ring); }) });
    return JSON.stringify(g);
  }
  // Weicht der Stil der Fläche vom bestätigten ESAS-Stand ab (z. B. Farbe in einer anderen Karte geändert)?
  function styleDiffers(layer, style) {
    if (!style || shapeOf(layer) !== "area") return false;
    var cur = styleOf(layer);
    return Object.keys(style).some(function (k) { return String(cur[k]).toLowerCase() !== String(style[k]).toLowerCase(); });
  }
  function styleOf(layer) {
    var o = layer.options || {}, s = {};
    ["color", "fillColor", "weight", "opacity", "fillOpacity", "dashArray"].forEach(function (k) { if (o[k] !== undefined && o[k] !== null && o[k] !== "") s[k] = o[k]; });
    return s;
  }
  // Welche Objekte sind übernehmbar? Fläche: Polygon/Rechteck; Punkt: Marker (taktische Zeichen).
  // Kreise (Punkt mit Radius) und Linien nicht.
  function shapeOf(layer) {
    if (!layer || !window.L || layer._flatTextParent || layer._textTooltipParent) return null;
    if (L.Circle && layer instanceof L.Circle) return null;
    if (layer instanceof L.Polygon) return "area";
    if (layer instanceof L.Marker && layer.pm) return "point";
    return null;
  }
  function geometryOf(layer) {
    try { var f = layer.toGeoJSON(); return f && f.geometry ? f.geometry : null; } catch (e) { return null; }
  }
  function lidOf(layer) {
    var l = layer && layer.options && layer.options.esasLink;
    return l && typeof l.lid === "string" ? l.lid : null;
  }
  function labelOf(layer) { return (layer && layer.infoData && (layer.infoData.label || layer.infoData.bezeichnung)) || ""; }

  // Alle Zeichenobjekte – auch in ausgeblendeten Ebenen (layers_save), dedupliziert.
  function hiddenGroupMember(layer) {
    return (layer.options && layer.options.grouplayers || []).some(function (id) {
      return document.getElementById("group_" + id) && (window.arr_container || []).includes("group_" + id);
    });
  }
  function allLayers() {
    var seen = {}, out = [];
    function add(l) {
      if (!l || seen[L.stamp(l)]) return;
      seen[L.stamp(l)] = 1;
      if (l.eachLayer && !(l instanceof L.Polygon) && !(l instanceof L.Marker)) { l.eachLayer(add); return; }
      out.push(l);
      if (lidOf(l) && l.options.grouplayers && l.options.grouplayers.length) st.groupMembers.add(l);
    }
    (window.layers_save || []).forEach(function (e) { if (e && e.obj && !e.odb) add(e.obj); });
    try { if (L.PM && L.PM.Utils && st.map) L.PM.Utils.findLayers(st.map).forEach(add); } catch (e) {}
    st.groupMembers.forEach(function (l) {
      if (lidOf(l) && hiddenGroupMember(l)) add(l);
      else if (!seen[L.stamp(l)]) st.groupMembers.delete(l);
    });
    return out;
  }
  function layersByLid(lid) { return allLayers().filter(function (l) { return lidOf(l) === lid; }); }
  function groupOf(layer) {
    var list = window.layers_save || [];
    for (var i = 0; i < list.length; i++) { var g = list[i] && list[i].obj; if (g && g.hasLayer && g.hasLayer(layer)) return g; }
    return null;
  }
  function removeLayer(layer) {
    layer.__esasRemoving = true;
    var g = groupOf(layer);
    try { if (g) g.removeLayer(layer); } catch (e) {}
    try { if (st.map && st.map.hasLayer(layer)) st.map.removeLayer(layer); } catch (e) {}
  }

  // ---------------------------------------------------------------------------
  // ESAS-Schnittstelle (angemeldete Sitzung, Arbeitsbereich aus dem Antwortkopf)
  // ---------------------------------------------------------------------------
  function api(method, url, body) {
    var headers = { "Content-Type": "application/json" };
    if (method !== "GET" && st.scope) headers[SCOPE_HEADER] = st.scope;
    return fetch(url, { method: method, credentials: "include", cache: "no-store", headers: headers,
      body: body === undefined ? undefined : JSON.stringify(body) }).then(function (r) {
      var scope = r.headers.get(SCOPE_HEADER);
      if (scope) st.scope = scope;
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) { var e = new Error((j && j.error) || ("HTTP " + r.status)); e.status = r.status; throw e; }
        return j;
      });
    });
  }
  function loadSettings() {
    return fetch("/api/lagekarte/start", { credentials: "include", cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : {}; })
      .then(function (d) { st.linkMetadata = d.linkMetadata !== false; })
      .catch(function () {});
  }

  // ---------------------------------------------------------------------------
  // Unsichtbarer Original-Import (wie die Auto-Sicherung den Export bedient)
  // ---------------------------------------------------------------------------
  function waitFor(cond, ms, done) {
    var t0 = Date.now();
    (function tick() { var ok = false; try { ok = !!cond(); } catch (e) {} if (ok || Date.now() - t0 >= ms) return done(ok); setTimeout(tick, 50); })();
  }
  function importButton() {
    var btn = document.querySelector("#save #btn-import-data");
    if (btn) return btn;
    var tab = document.querySelector("#save-tab"), jq = window.jQuery || window.$;
    if (tab && jq && jq.fn) { try { jq(tab).triggerHandler("click"); } catch (e) {} }
    return document.querySelector("#save #btn-import-data");
  }
  function nativeFeature(o) {
    var props = { type: o.geometry.type === "Point" ? "marker" : "polygon", options: Object.assign({}, o.style || {}, { esasLink: { v: 1, lid: o.lid } }),
      infoData: Object.assign({ textColor: "#000" }, o.infoData || {}, { label: o.label || "" }) };
    if (o.geometry.type !== "Point" && !props.options.color && o.color) { props.options.color = o.color; props.options.fillColor = props.options.fillColor || o.color; }
    if (o.geometry.type !== "Point" && props.options.fillOpacity === undefined) props.options.fillOpacity = 0.2;
    if (o.popup) props.popup = { content: o.popup };
    return { type: "Feature", geometry: o.geometry, properties: props };
  }
  // Der native ergänzende Import leert auch die Benutzergruppen (Modul 8865).
  // Native Savepoints enthalten Gruppen, Mitgliedschaften und ausgeblendete Objekte.
  // Nur gruppierte Zeichnungen werden zusammen mit den neuen Objekten nativ wieder
  // importiert; unbeteiligte ungruppierte Layer, Kartenansicht und WMS bleiben erhalten.
  function groupSnapshot() {
    if (!document.querySelector(".icon-eye[id^=group_]")) return null;
    if (!window.createSavePoint || !window.getLastSavePoint) throw new Error("Native Gruppensicherung nicht verfügbar");
    window.createSavePoint();
    var point = window.getLastSavePoint();
    var data = point && point.data;
    if (!data) throw new Error("Native Gruppensicherung fehlgeschlagen");
    return typeof data === "string" ? JSON.parse(data) : JSON.parse(JSON.stringify(data));
  }
  function groupedImport(features, snapshot) {
    var data = { type: "FeatureCollection", name: "map", features: [{ type: "FeatureCollection", name: "zeichnungen", features: features }] };
    if (!snapshot) return { data: data };
    if (!snapshot.groups || !snapshot.groups.length) throw new Error("Native Gruppen fehlen im Savepoint");
    var groups = snapshot.groups, ids = new Set(groups.map(function (g) { return g.name; }));
    var next = new Map(), tokens = new Map(), replaced = new Map();
    // Native Intervallaufträge bleiben in Modul 3924 erhalten, auch wenn Modul
    // 7504 die Gruppen leert. Ihre numerischen Gruppen-IDs dürfen sich daher
    // nicht verschieben; die bestehenden Aufträge dürfen nicht erneut angelegt werden.
    var nativeGroups = new Map();
    groups.forEach(function (g) {
      var index = Number(String(g.name).replace(/^eg_/, ""));
      if (!Number.isSafeInteger(index) || index < 0 || index > 10000 || nativeGroups.has(index)) throw new Error("Ungültige native Gruppen-ID");
      nativeGroups.set(index, g);
      next.set(g.name, index);
    });
    // Ein nicht vom nativen Savepoint erfasstes vorhandenes Gruppenobjekt
    // (z. B. nicht zum Export freigegebene ODB-Gruppe) niemals durch Import zerstören.
    document.querySelectorAll("[id^=group_] .icon-eye, .icon-eye[id^=group_]").forEach(function (el) {
      var index = Number(el.id.replace(/^group_/, ""));
      if (Number.isSafeInteger(index) && !nativeGroups.has(index)) throw new Error("Native Gruppe nicht im Savepoint verfügbar");
    });
    features.forEach(function (f) { var lid = f.properties.options.esasLink && f.properties.options.esasLink.lid; if (lid) replaced.set(lid, f); });
    (snapshot.features || []).forEach(function (col) {
      var items = [];
      (col.features || []).forEach(function (f) {
        var props = f.properties || {}, options = props.options || {};
        if (!Array.isArray(options.g) || !options.g.some(function (g) { return ids.has(g); })) return;
        var lid = options.esasLink && options.esasLink.lid, incoming = replaced.get(lid);
        if (incoming) {
          // Verborgene verknüpfte Fläche/Marker ebenfalls mit Originaldaten übernehmen.
          incoming.properties = Object.assign({}, props, incoming.properties, { options: Object.assign({}, options, incoming.properties.options), infoData: Object.assign({}, props.infoData, incoming.properties.infoData) });
          return;
        }
        var token = uuid();
        options.__esasGroupRestore = token;
        tokens.set(token, f.geometry);
        items.push(f);
      });
      if (items.length) data.features.push({ type: "FeatureCollection", name: col.name, features: items });
    });
    var disabled = groups.filter(function (g) { return g.disabled; }).map(function (g) { return next.get(g.name); });
    // Erst sichtbar importieren, damit auch die vollständigen Geometrien bisher
    // ausgeblendeter Gruppen wiederhergestellt werden können; danach nativ ausblenden.
    // Gelöschte ID-Lücken werden mit leeren, eindeutigen temporären Gruppen
    // aufgefüllt und nach dem Import über die native Löschaktion entfernt.
    var placeholders = [];
    data.groups = Array.from({ length: Math.max.apply(null, Array.from(nativeGroups.keys())) + 1 }, function (_, id) {
      var g = nativeGroups.get(id);
      if (!g) {
        var name = "ESAS-ID-Platzhalter-" + uuid();
        placeholders.push({ id: id, name: name });
        return { name: "eg_" + id, g_name: name, disabled: false };
      }
      var copy = Object.assign({}, g, { disabled: false });
      delete copy.intervalOptions; // der native Auftrag existiert bereits unter dieser ID
      return copy;
    });
    return { data: data, tokens: tokens, disabled: disabled, ids: ids, placeholders: placeholders };
  }
  function finishGroupedImport(grouped) {
    if (!grouped || !grouped.tokens) return;
    allLayers().forEach(function (l) {
      var token = l.options && l.options.__esasGroupRestore, geometry = grouped.tokens.get(token);
      if (!geometry) return;
      if (shapeOf(l) === "area" && /^(Polygon|MultiPolygon)$/.test(geometry.type)) setAreaGeometry(l, geometry);
      delete l.options.__esasGroupRestore;
      if (l.feature && l.feature.properties && l.feature.properties.options) delete l.feature.properties.options.__esasGroupRestore;
      if (lidOf(l)) { adopt(l, null); st.groupMembers.add(l); }
    });
    // Nur eigens erzeugte, leere Platzhalter entfernen. Der native Handler
    // fragt synchron nach; ausschließlich die exakte temporäre Gruppe bestätigen.
    grouped.placeholders.forEach(function (p) {
      var el = document.getElementById("group_" + p.id), row = el && el.parentElement;
      var label = row && row.querySelector(".layer-text > span"), button = row && row.querySelector(".group-delete");
      if (!label || label.textContent !== p.name || !button) return;
      var confirm = window.confirm;
      try {
        window.confirm = function (message) { return String(message).includes(p.name) ? true : confirm.call(window, message); };
        button.click();
      } finally { window.confirm = confirm; }
    });
    // Die native Sichtbarkeitsaktion aktualisiert sowohl Gruppenmodell als auch UI.
    // Bei global ausgeblendeter Zeichnungsebene blockiert sie ansonsten die
    // Gruppenaktion; das globale Sichtbarkeitsmerkmal nur synchron ausblenden.
    grouped.disabled.forEach(function (id) {
      var el = document.getElementById("group_" + id), arr = window.arr_container;
      var index = Array.isArray(arr) ? arr.indexOf("cate-all") : -1;
      if (index >= 0) arr.splice(index, 1);
      try { if (el) el.click(); }
      finally { if (index >= 0) arr.splice(index, 0, "cate-all"); }
    });
    if (window.savePoint) window.savePoint();
  }
  function restoreGroupMembership(layer, ids) {
    if (!ids || !ids.length) return;
    var item = (layer.options.contextmenuItems || []).find(function (i) { return i && /^(Zu Gruppe hinzufügen|Gruppenoptionen)$/.test(i.text); });
    if (!item || typeof item.callback !== "function") return;
    layer.options.grouplayers = [];
    // Die bestehende native Gruppenaktion registriert die Mitgliedschaft im Modell
    // und in options.grouplayers; nicht lediglich die Optionsliste wieder befüllen.
    var jq = window.jQuery || window.$;
    // Bootstrap kann während der Öffnungsanimation noch nicht schließen.
    if (jq) jq("#groupModal").one("shown.bs.modal", function () { jq(this).modal("hide"); });
    item.callback({ relatedTarget: layer });
    var select = document.getElementById("groupselect"), button = document.getElementById("btn-add-group");
    if (select && button) ids.forEach(function (id) { select.value = String(id); button.click(); });
    if (jq) jq("#groupModal").modal("hide");
    if (lidOf(layer)) st.groupMembers.add(layer);
  }
  // Fügt Objekte über den Original-Importdialog hinzu; vorhandene Zeichnungen und Ansicht bleiben.
  // before(): läuft unmittelbar vor dem Import (gleicher Ablauf, kein Zwischenstand ohne Fläche);
  // liefert es false, wird der Auftrag ohne Änderung verworfen.
  function silentImport(features, done, before) {
    st.queue.push({ features: features, done: done || function () {}, before: before || null });
    pump();
  }
  // Zeichnet oder bearbeitet jemand gerade? Dann nie dazwischen importieren.
  function userBusy() {
    var pm = st.map && st.map.pm;
    if (!pm) return false;
    try {
      return (pm.globalDrawModeEnabled && pm.globalDrawModeEnabled()) || (pm.globalEditModeEnabled && pm.globalEditModeEnabled()) ||
        (pm.globalDragModeEnabled && pm.globalDragModeEnabled()) || (pm.globalRemovalModeEnabled && pm.globalRemovalModeEnabled()) ||
        (pm.globalRotateModeEnabled && pm.globalRotateModeEnabled()) || (pm.globalCutModeEnabled && pm.globalCutModeEnabled());
    } catch (e) { return false; }
  }
  function pump() {
    if (st.importing || !st.queue.length) return;
    if (document.querySelector(".modal.show") || window.__esasCapture || window.__esasExportBusy || userBusy()) { renderStatus(); setTimeout(pump, 1500); return; }
    var job = st.queue.shift(), btn = importButton();
    if (!btn) { job.done(false); setTimeout(pump, 0); return; }
    var grouped;
    try { grouped = groupedImport(job.features, groupSnapshot()); }
    catch (e) { notice("Native Gruppen konnten nicht gesichert werden – Import zurückgestellt.", true); job.done(false); setTimeout(pump, 0); return; }
    st.importing = true;
    var style = document.createElement("style");
    style.textContent = "#customModal,.modal-backdrop{display:none !important;}body.modal-open{overflow:auto !important;padding-right:0 !important;}";
    document.head.appendChild(style);
    function finish(ok) {
      waitFor(function () { return !document.querySelector("#customModal.show") && !document.querySelector(".modal-backdrop"); }, 2500, function (closed) {
        if (!closed) {
          try { var jq = window.jQuery || window.$; if (jq && jq.fn && jq.fn.modal) jq("#customModal").modal("hide"); } catch (e) {}
          var m = document.querySelector("#customModal");
          if (m) { m.classList.remove("show"); m.style.display = "none"; }
          document.querySelectorAll(".modal-backdrop").forEach(function (b) { b.remove(); });
          document.body.classList.remove("modal-open");
        }
        try { style.remove(); } catch (e) {}
        if (ok) finishGroupedImport(grouped);
        st.importing = false;
        job.done(ok);
        setTimeout(pump, 0);
      });
    }
    try { btn.click(); } catch (e) { return finish(false); }
    waitFor(function () { return document.querySelector("#customBody #import-type-select"); }, 3000, function (ready) {
      if (!ready) return finish(false);
      setTimeout(function () {
        try {
          var sel = document.querySelector("#import-type-select");
          sel.value = "Text";
          sel.dispatchEvent(new Event("change", { bubbles: true }));
          var jq = window.jQuery || window.$; if (jq) try { jq(sel).trigger("change"); } catch (e) {}
          var ta = document.querySelector("#import-text");
          if (!ta) return finish(false);
          if (job.before && job.before() === false) return finish(false);
          if (grouped.ids) allLayers().filter(function (l) {
            return (l.options && l.options.grouplayers || []).some(function (id) { return grouped.ids.has("eg_" + id); });
          }).forEach(function (l) { st.groupMembers.delete(l); removeLayer(l); });
          ta.value = JSON.stringify(grouped.data);
          st.ownImport = true;
          document.querySelector("#btn-custom").click();
          setTimeout(function () { st.ownImport = false; }, 0);
          finish(true);
        } catch (e) { console.error("[ESAS] Verknüpfung – Import:", e); finish(false); }
      }, 350);
    });
  }

  // ---------------------------------------------------------------------------
  // Abgleich ESAS -> Karte
  // ---------------------------------------------------------------------------
  function adopt(layer, link) {
    st.tracked.add(layer);
    if (layer.__esasHooked) return;
    layer.__esasHooked = true;
    ["pm:edit", "pm:dragend", "pm:rotateend", "pm:markerdragend"].forEach(function (ev) {
      layer.on(ev, function () { if (!layer.__esasApplying) scheduleSend(layer); });
    });
    layer.on("pm:cut", function (e) {
      // Das Original ist beim Layer-Ereignis bereits von der Karte entfernt. Der native
      // Map-Handler zerlegt e.layer anschließend und verwirft dabei insbesondere Innenringe.
      // Vorher die vollständige Ergebnisgeometrie und die bestehenden Layer festhalten.
      var geometry = geometryOf(e.layer);
      if (!lidOf(layer) || !geometry || !/^(Polygon|MultiPolygon)$/.test(geometry.type)) return;
      var saved = st.cutNative.get(layer) || {}, popup = layer.getPopup && layer.getPopup();
      layer.__esasCut = { geometry: geometry, before: new Set(allLayers()), group: groupOf(layer) || layer.__esasGroup || window.zeichnungen,
        popupContent: popup ? popup.getContent() : saved.popupContent, popupOptions: popup ? popup.options : saved.popupOptions,
        infoData: layer.infoData || saved.infoData, groups: (saved.groups || layer.options.grouplayers || []).slice() };
      layer.__esasRemoving = true;
      // Bis finishCut() abgeschlossen ist, darf ein zeitgleicher Abgleich die Fläche nicht als fehlend
      // behandeln und aus dem alten ESAS-Stand neu anlegen.
      var lid = lidOf(layer);
      st.cutting[lid] = true;
      setTimeout(function () { if (layer.__esasCut) delete st.cutting[lid]; }, 0); // Schnitt ohne Kartenereignis
    });
    layer.on("remove", function () { setTimeout(function () { onLayerGone(layer); }, 0); });
    layer.on("add", function () { layer.__esasGroup = groupOf(layer) || layer.__esasGroup; });
    layer.__esasGroup = groupOf(layer) || layer.__esasGroup;
    layer.on("mouseover", function (e) { showHover(layer, e); });
    layer.on("mousemove", function (e) { moveHover(e); });
    layer.on("mouseout", hideHover);
    if (link) st.known.set(link.lid, { rev: link.mapRevision, title: link.title });
  }
  // Vorhandene native Objekte nicht erneut importieren: Der Originalimport setzt die
  // Gruppenverwaltung zurück und vereinfacht verschachtelte Polygonringe. Durch die
  // Aktualisierung am selben Objekt bleiben Popup, Sperre, Gruppen, Symbol/Drehung,
  // infoData, textMarkerData und alle unbekannten nativen Optionen unverändert.
  function setAreaGeometry(layer, geometry) {
    var depth = geometry.type === "MultiPolygon" ? 2 : 1;
    layer.setLatLngs(L.GeoJSON.coordsToLatLngs(geometry.coordinates, depth));
    // Native Flächenbeschriftung liegt in einem eigenen, nicht exportierten Hilfsmarker.
    if (layer._textMarker && layer._textMarker.textLayer) {
      var rings = geometry.type === "MultiPolygon" ? geometry.coordinates[0] : geometry.coordinates;
      var center = L.polygon(L.GeoJSON.coordsToLatLngs(rings, 1)).getBounds().getCenter();
      layer._textMarker.textLayer.setLatLng(center);
    }
  }
  function updateNativeLabel(layer, title) {
    var info = layer.infoData || (layer.infoData = {});
    var marker = shapeOf(layer) === "point" ? layer._textTooltip : layer._textMarker && layer._textMarker.textLayer;
    if (!marker || !marker.options.icon || !marker.options.icon.options) return false;
    var options = Object.assign({}, marker.options.icon.options);
    var holder = document.createElement("div");
    holder.innerHTML = typeof options.html === "string" ? options.html : "";
    var span = holder.querySelector("span");
    if (!span) return false;
    span.textContent = title;
    options.html = holder.innerHTML;
    if (Object.hasOwn(options, "text")) options.text = title;
    marker.setIcon(L.divIcon(options));
    if (marker.textMarkerData) marker.textMarkerData.text = title;
    info.label = title;
    return true;
  }
  function nativeOptions(layer) {
    var options = {};
    // Entspricht den bereinigten Optionen des nativen Serializers (Modul 8865, X);
    // insbesondere keine Leaflet-Instanzen, Ereignisfunktionen oder Renderer kopieren.
    Object.keys(layer.options || {}).forEach(function (key) {
      if (/^contextmenu/i.test(key) || /^(pane|interactive|pmIgnore|draggable|renderer|locked|grouplayers|transform|actions|selected|mode|editable|suppressToolbar|bubblingMouseEvents)$/.test(key)) return;
      try {
        var value = JSON.stringify(layer.options[key]);
        if (value !== undefined) options[key] = JSON.parse(value);
      } catch (_) {}
    });
    if (Array.isArray(layer.options.grouplayers)) options.g = layer.options.grouplayers.map(function (id) { return "eg_" + id; });
    return options;
  }
  function replacementFeature(link, layer) {
    var feature = nativeFeature({ lid: link.lid, geometry: link.geometry, style: link.style, color: link.color, label: link.title,
      infoData: layer ? layer.infoData : null });
    if (layer) {
      feature.properties.options = Object.assign(nativeOptions(layer), feature.properties.options);
      var popup = layer.getPopup && layer.getPopup();
      if (popup) feature.properties.popup = { content: popup.getContent() };
      if (layer.options.locked) feature.properties.locked = !!layer.options.pmIgnore;
      if (layer.textMarkerData) feature.properties.textMarkerData = layer.textMarkerData;
    }
    return feature;
  }
  // Nur neue Objekte und bisher unbeschriftete Zeichnungen benötigen den nativen
  // Originalimport. Bestehende Beschriftungen werden am nativen Hilfsmarker geändert.
  function materialize(link, replaceLayer) {
    if (replaceLayer && !userBusy() && !document.querySelector(".modal.show") &&
        !st.pending[link.lid] && st.inflight[link.lid] === undefined &&
        (labelOf(replaceLayer) === link.title || updateNativeLabel(replaceLayer, link.title) || shapeOf(replaceLayer) === "point")) {
      replaceLayer.__esasApplying = true;
      try {
        if (shapeOf(replaceLayer) === "area") {
          if (normGeom(geometryOf(replaceLayer)) !== normGeom(link.geometry)) setAreaGeometry(replaceLayer, link.geometry);
          replaceLayer.setStyle(link.style || {});
        } else if (shapeOf(replaceLayer) === "point") {
          replaceLayer.setLatLng([link.geometry.coordinates[1], link.geometry.coordinates[0]]);
          if (replaceLayer._textTooltip) replaceLayer._textTooltip.setLatLng(replaceLayer.getLatLng());
        }
      } finally { replaceLayer.__esasApplying = false; }
      st.known.set(link.lid, { rev: link.mapRevision, title: link.title });
      return;
    }
    if (replaceLayer && (userBusy() || document.querySelector(".modal.show"))) {
      st.materializing[link.lid] = link;
      waitFor(function () { return !userBusy() && !document.querySelector(".modal.show"); }, 30000, function (ready) {
        delete st.materializing[link.lid];
        if (ready && lidOf(replaceLayer) === link.lid && st.links.has(link.lid) && !st.pending[link.lid] && st.inflight[link.lid] === undefined) materialize(st.links.get(link.lid), replaceLayer);
      });
      return;
    }
    var feature = replacementFeature(link, replaceLayer);
    // Der Originalimport vereinfacht Polygonringe. Nach dem Import stellen wir die
    // vollständige GeoJSON-Geometrie am nativen Objekt wieder her.
    st.materializing[link.lid] = link;
    silentImport([feature], function (ok) {
      delete st.materializing[link.lid];
      if (ok) st.known.set(link.lid, { rev: link.mapRevision, title: link.title });
      layersByLid(link.lid).forEach(function (l) {
        if (ok && shapeOf(l) === "area") setAreaGeometry(l, link.geometry);
        adopt(l, link);
      });
      reconcileDuplicates(link.lid);
      renderStatus();
    }, function () {
      if (!replaceLayer) return true;
      if (st.pending[link.lid] || st.inflight[link.lid] !== undefined) return false;
      if (replaceLayer.options && replaceLayer.options.esasLink) delete replaceLayer.options.esasLink;
      removeLayer(replaceLayer);
      return true;
    });
  }
  function rememberCutObjects() {
    // Geoman entfernt das Original bereits vor pm:cut; native Entfernt-Handler
    // können dabei das Popup lösen. Deshalb die nativen Eigenschaften beim
    // Start des Schneidewerkzeugs festhalten.
    st.cutNative = new WeakMap();
    allLayers().filter(function (l) { return lidOf(l) && shapeOf(l) === "area"; }).forEach(function (l) {
      var popup = l.getPopup && l.getPopup();
      st.cutNative.set(l, { popupContent: popup && popup.getContent(), popupOptions: popup && Object.assign({}, popup.options),
        infoData: l.infoData, groups: (l.options.grouplayers || []).slice() });
    });
  }
  function finishCut(e) {
    var original = e.originalLayer, cut = original && original.__esasCut;
    if (!cut) return;
    delete original.__esasCut;
    var lid = lidOf(original);
    // Das Bundle legt pro Teilfläche einen Layer an. Diese nur für diesen Schnitt
    // entfernen, dann die vollständige Ergebnisgeometrie in das bisherige native
    // Objekt übernehmen. So bleiben auch Löcher, Mehrfachflächen, Gruppen, Popup,
    // Beschriftung und Sperre erhalten. Es gibt genau ein Objekt pro Verknüpfung.
    // Geoman entfernt das alte Objekt teilweise erst nach dem Map-Ereignis. Erst
    // nach Abschluss des gesamten Schnittvorgangs wieder einhängen; bis dahin
    // bleibt die Entfernt-Erkennung unterdrückt.
    setTimeout(function () {
      // Erst jetzt suchen: Der native Handler legt die Teilflächen je nach Reihenfolge nach diesem an.
      allLayers().filter(function (l) {
        return l !== original && !cut.before.has(l) && shapeOf(l) === "area" && lidOf(l) === lid;
      }).forEach(function (l) {
        // Optionsobjekte können vom Geoman-Ergebnis gemeinsam übernommen worden sein.
        l.options = Object.assign({}, l.options);
        delete l.options.esasLink;
        removeLayer(l);
      });
      original._pmTempLayer = false;
      original.infoData = cut.infoData;
      if (cut.popupContent != null && !original.getPopup()) original.bindPopup(cut.popupContent, cut.popupOptions);
      original.__esasRemoving = false;
      setAreaGeometry(original, cut.geometry);
      if (cut.group && !cut.group.hasLayer(original)) cut.group.addLayer(original);
      if (!st.map.hasLayer(original)) original.addTo(st.map);
      adopt(original, null);
      restoreGroupMembership(original, cut.groups);
      delete st.removed[lid];
      delete st.cutting[lid];
      scheduleSend(original);
      if (window.savePoint) window.savePoint();
    }, 0);
  }
  function reconcileDuplicates(lid) {
    var list = layersByLid(lid).filter(function (l) { return st.tracked.has(l); });
    // Höchstens eine native Fläche je Verknüpfung (keine zweite sichtbare Fläche).
    list.slice(1).forEach(function (l) { delete l.options.esasLink; removeLayer(l); });
  }
  function stripLink(layer, reason) {
    if (layer.options) delete layer.options.esasLink;
    st.tracked.delete(layer);
    if (reason) notice(reason);
  }

  var firstSync = true;
  function applyLinks(list, removedLids) {
    var byLid = new Map(), deleted = new Set(removedLids || []);
    list.forEach(function (l) { byLid.set(l.lid, l); });
    var previous = st.links;
    st.links = byLid;
    var layers = allLayers();
    // 1) Vorhandene verknüpfte Zeichnungen prüfen
    layers.forEach(function (layer) {
      var lid = lidOf(layer);
      if (!lid || st.materializing[lid] || st.cutting[lid]) return;
      var link = byLid.get(lid);
      var isTracked = st.tracked.has(layer) || firstSync;
      if (!isTracked) {
        // Neu aufgetaucht (Import einer Datei, „Duplizieren“): nur bei eindeutiger Zuordnung behalten.
        var twin = layersByLid(lid).some(function (o) { return o !== layer && st.tracked.has(o); });
        if (!link) return stripLink(layer, "Importiertes Objekt mit unbekannter Verknüpfung – als normale Zeichnung übernommen.");
        if (twin) return stripLink(layer, "Kopie einer verknüpften Fläche – als normale Zeichnung übernommen.");
        if (normGeom(geometryOf(layer)) !== normGeom(link.geometry))
          return stripLink(layer, "Importierte Fläche weicht vom ESAS-Stand ab – als normale Zeichnung übernommen (" + link.title + ").");
        adopt(layer, link);
        return;
      }
      if (!link && deleted.has(lid)) {
        // In der ESAS-Karte mit „Fläche entfernen“ gelöscht: auch hier herausnehmen.
        var title = labelOf(layer);
        delete st.pending[lid]; savePending();
        st.known.delete(lid); st.tracked.delete(layer); st.groupMembers.delete(layer);
        removeLayer(layer);
        if (window.savePoint) window.savePoint();
        notice("„" + title + "“: Fläche wurde in ESAS entfernt.");
        return;
      }
      if (!link) {
        if (previous.has(lid) || firstSync) {
          stripLink(layer, "„" + labelOf(layer) + "“: ESAS-Kachel archiviert, gelöscht oder Verknüpfung aufgehoben – Zeichnung bleibt als normale Zeichnung.");
        }
        return;
      }
      adopt(layer, null);
      var known = st.known.get(lid);
      var pending = st.pending[lid];
      if (pending) return; // eigene Änderung wird zuerst gesendet (Konfliktprüfung dort)
      var geomDiffers = normGeom(geometryOf(layer)) !== normGeom(link.geometry) || styleDiffers(layer, link.style);
      var titleChanged = !known || known.title !== link.title;
      var labelStale = titleChanged && labelOf(layer) !== link.title && (shapeOf(layer) === "area" || (shapeOf(layer) === "point" && !!layer._textTooltip));
      if ((geomDiffers && shapeOf(layer) === "area") || labelStale) {
        materialize(link, layer);                 // Grenze bzw. Beschriftung aus ESAS übernehmen
      } else if (geomDiffers && shapeOf(layer) === "point") {
        layer.__esasApplying = true;
        try { layer.setLatLng([link.geometry.coordinates[1], link.geometry.coordinates[0]]); if (layer._textTooltip) layer._textTooltip.setLatLng(layer.getLatLng()); } catch (e) {}
        layer.__esasApplying = false;
        st.known.set(lid, { rev: link.mapRevision, title: link.title });
      } else {
        st.known.set(lid, { rev: link.mapRevision, title: link.title });
      }
    });
    // 2) Verknüpfungen ohne Zeichnung in dieser Karte nativ anlegen (alle geöffneten Lagekarten)
    byLid.forEach(function (link) {
      if (st.removed[link.lid] || st.materializing[link.lid] || st.cutting[link.lid]) return;
      if (!layersByLid(link.lid).length) materialize(link, null);
    });
    firstSync = false;
    focusFromHash();
    renderStatus();
  }

  var syncTimer = null, syncRunning = false;
  function sync() {
    if (syncRunning) return;
    syncRunning = true;
    api("GET", API).then(function (d) {
      st.online = true; st.ready = true; st.canEdit = d.canEdit === true;
      applyLinks(Array.isArray(d.links) ? d.links : [], Array.isArray(d.removed) ? d.removed : []);
      flushPending();
      if (snapshotSettings().on) refreshSnapshotData();
    }).catch(function (e) {
      st.online = false; st.canEdit = false;
      st.ready = e.status === 503 ? false : st.ready && e.status !== 401;
      if (e.status === 401) notice("Nicht in ESAS angemeldet – Verknüpfung ist inaktiv, die Lagekarte bleibt normal bedienbar.", true);
      renderStatus();
    }).then(function () { syncRunning = false; });
  }
  function scheduleSync(ms) { clearTimeout(syncTimer); syncTimer = setTimeout(sync, ms || 400); }

  // ---------------------------------------------------------------------------
  // Karte -> ESAS: Grenze geändert
  // ---------------------------------------------------------------------------
  // Gespeichert werden nur Geometrie, Stil, Basisrevision und Laufnummer – nie Übertragungszustände.
  function cleanPending(p) {
    return p && p.geometry ? { geometry: p.geometry, style: p.style || {}, baseRev: p.baseRev, seq: Number(p.seq) || 1 } : null;
  }
  function readPending() {
    try {
      var v = JSON.parse(lsGet(LS_PENDING) || "{}"), out = {};
      if (v && typeof v === "object") Object.keys(v).forEach(function (k) { var c = cleanPending(v[k]); if (c) out[k] = c; });
      return out;
    } catch (e) { return {}; }
  }
  function savePending() {
    var out = {};
    Object.keys(st.pending).forEach(function (k) { var c = cleanPending(st.pending[k]); if (c) out[k] = c; });
    lsSet(LS_PENDING, JSON.stringify(out));
  }
  function scheduleSend(layer) {
    var lid = lidOf(layer);
    if (!lid || !st.tracked.has(layer)) return;
    var known = st.known.get(lid), prev = st.pending[lid];
    // Noch nicht bestätigte Änderungen behalten ihre Basisrevision; jede Änderung erhält eine neue Laufnummer.
    st.pending[lid] = { geometry: geometryOf(layer), style: styleOf(layer),
      baseRev: prev ? prev.baseRev : (known ? known.rev : undefined), seq: (prev ? prev.seq : 0) + 1 };
    savePending();
    renderStatus();
    clearTimeout(st.timers[lid]);
    st.timers[lid] = setTimeout(function () { sendPending(lid); }, EDIT_DEBOUNCE_MS);
  }
  // Je Verknüpfung höchstens eine Anfrage gleichzeitig. Bestätigt wird nur die gesendete Fassung;
  // eine inzwischen neuere Änderung bleibt erhalten und wird mit der neuen Revision nachgesendet.
  function sendPending(lid) {
    var p = st.pending[lid];
    if (!p || st.inflight[lid] !== undefined) return;
    if (!st.online) { renderStatus(); return; }
    var seq = p.seq, sent = { geometry: p.geometry, style: p.style };
    st.inflight[lid] = seq;
    api("PATCH", API + "/" + encodeURIComponent(lid), { mapRevision: p.baseRev, geometry: sent.geometry, style: sent.style }).then(function (r) {
      delete st.inflight[lid];
      delete st.conflicts[lid];
      var k = st.known.get(lid) || {}, newRev = r.link ? r.link.mapRevision : k.rev;
      st.known.set(lid, { rev: newRev, title: k.title });
      var link = st.links.get(lid);
      if (link && r.link) { link.mapRevision = newRev; link.geometry = sent.geometry; }
      var cur = st.pending[lid];
      if (cur && cur.seq === seq) delete st.pending[lid];
      else if (cur) { cur.baseRev = newRev; setTimeout(function () { sendPending(lid); }, 0); }
      savePending();
      renderStatus();
    }).catch(function (e) {
      delete st.inflight[lid];
      if (e.status === 409) { st.conflicts[lid] = e.message; renderStatus(); return; }
      if (e.status === 404) {
        delete st.pending[lid]; savePending();
        layersByLid(lid).forEach(function (l) { stripLink(l); });
        notice("Verknüpfte ESAS-Kachel nicht mehr vorhanden – Zeichnung bleibt als normale Zeichnung.");
        return;
      }
      if (e.status === 400 || e.status === 403 || e.status === 423) {
        delete st.pending[lid]; savePending();
        notice("Grenzänderung nicht übernommen: " + e.message + ". Letzter bestätigter ESAS-Stand wird angezeigt.", true);
        var link = st.links.get(lid), layer = layersByLid(lid)[0];
        if (link && layer) materialize(link, layer);
        return;
      }
      st.online = false;
      renderStatus();
    });
  }
  // Während eines Schnitts meldet Geoman noch die alte Grenze; gesendet wird erst die fertige.
  function flushPending() { Object.keys(st.pending).filter(function (lid) { return !st.cutting[lid]; }).forEach(sendPending); }
  function resolveConflict(lid, keepMine) {
    var link = st.links.get(lid), layer = layersByLid(lid)[0];
    delete st.conflicts[lid];
    if (keepMine && st.pending[lid] && link) {
      st.pending[lid].baseRev = link.mapRevision;
      delete st.inflight[lid];
      savePending();
      api("GET", API).then(function (d) {
        var fresh = (d.links || []).filter(function (l) { return l.lid === lid; })[0];
        if (fresh) st.pending[lid].baseRev = fresh.mapRevision;
        sendPending(lid);
      });
    } else {
      delete st.pending[lid]; savePending();
      if (link && layer) materialize(link, layer);
    }
    renderStatus();
  }
  function onLayerGone(layer) {
    var lid = lidOf(layer);
    if (!lid || layer.__esasRemoving || groupOf(layer) || (st.map && st.map.hasLayer(layer))) return;
    if (hiddenGroupMember(layer)) { st.groupMembers.add(layer); return; }
    st.tracked.delete(layer);
    var link = st.links.get(lid);
    if (!link) return;
    // Zeichnung entfernt: ESAS-Kachel und Kräfte bleiben – der Benutzer entscheidet.
    st.removed[lid] = true;
    renderStatus();
  }

  // ---------------------------------------------------------------------------
  // Kontextmenü und Standarddialog
  // ---------------------------------------------------------------------------
  function openDialog(req, layer) {
    var id = uuid();
    req.requestId = id;
    req.expiresAt = Date.now() + 30 * 60 * 1000;
    try { localStorage.setItem(REQUEST_PREFIX + id, JSON.stringify(req)); }
    catch (e) { notice("Anfrage zu groß oder Speicher gesperrt – ESAS-Dialog kann nicht geöffnet werden.", true); return; }
    var w = window.open("/?lagekarteRequest=" + encodeURIComponent(id), "esas-lk-" + id, "popup=yes,width=760,height=880");
    if (!w) {
      try { localStorage.removeItem(REQUEST_PREFIX + id); } catch (e) {}
      notice("Das ESAS-Fenster wurde vom Browser blockiert. Bitte Pop-ups für diese Seite erlauben.", true);
      return;
    }
    var entry = { req: req, layer: layer, window: w, busy: true };
    st.requests[id] = entry;
    renderStatus();
    entry.poll = setInterval(function () {
      if (!entry.window || entry.window.closed) setTimeout(function () { finishRequest(id, { ok: false, cancelled: true }); }, 1500);
    }, 1000);
  }
  function finishRequest(id, result) {
    var entry = st.requests[id];
    if (!entry) return;
    delete st.requests[id];
    clearInterval(entry.poll);
    try { localStorage.removeItem(REQUEST_PREFIX + id); } catch (e) {}
    var layer = entry.layer;
    if (result && result.ok && (entry.req.op === "create" || entry.req.op === "link") && result.lid === entry.req.lid && layer) {
      layer.options.esasLink = { v: 1, lid: entry.req.lid };
      var link = { lid: entry.req.lid, incidentId: result.incidentId, title: result.title || labelOf(layer), color: result.color,
        mapRevision: result.mapRevision || 1, geometry: entry.req.geometry, style: entry.req.style, cardKind: result.cardKind };
      st.links.set(link.lid, link);
      adopt(layer, link);
      // Bezeichnung aus ESAS (führend) in die native Beschriftung übernehmen
      if (link.title && labelOf(layer) !== link.title && shapeOf(layer) === "area") materialize(link, layer);
      notice("Verknüpft mit ESAS: " + (link.title || ""));
      scheduleSync(800);
    } else if (result && result.error) {
      notice("ESAS: " + result.error + " – Zeichnung bleibt unverändert.", true);
    }
    renderStatus();
  }
  function handleMessage(e) {
    var m = e && e.data;
    if (!m || typeof m !== "object") return;
    if (m.type === "result" && st.requests[m.requestId]) finishRequest(m.requestId, m);
    if (m.type === "focus" && typeof m.lid === "string") {
      if (focusLid(m.lid)) try { channel.postMessage({ type: "focus-ack", lid: m.lid }); } catch (err) {}
    }
  }
  var channel = null;
  try { channel = new BroadcastChannel(CHANNEL); channel.onmessage = handleMessage; } catch (e) { log("BroadcastChannel nicht verfügbar"); }

  function busyFor(layer) {
    for (var k in st.requests) if (st.requests[k].layer === layer) return true;
    return false;
  }
  function startCreate(kind, layer) {
    var shape = shapeOf(layer), g = geometryOf(layer);
    if (!st.canEdit || !shape || !g || busyFor(layer)) return;
    if (kind === "section" && shape !== "area") { notice("Ein Einsatzabschnitt braucht eine Fläche.", true); return; }
    var allowed = shape === "area" ? ["section", "incident", "area"] : ["incident", "area"];
    openDialog({ op: "create", kind: kind, allowedKinds: allowed, lid: uuid(), geometry: g, style: styleOf(layer), label: labelOf(layer) }, layer);
  }
  function startLink(layer) {
    var g = geometryOf(layer);
    if (!st.canEdit || !shapeOf(layer) || !g || busyFor(layer)) return;
    openDialog({ op: "link", lid: uuid(), geometry: g, style: styleOf(layer), label: labelOf(layer) }, layer);
  }
  function openCard(layer, withTitle) {
    var link = st.links.get(lidOf(layer));
    if (!link) return;
    openDialog({ op: "open", incidentId: link.incidentId, titleSuggestion: withTitle ? labelOf(layer) : "" }, null);
  }
  function unlink(layer) {
    var lid = lidOf(layer), link = st.links.get(lid);
    if (!lid) return;
    if (!window.confirm("Sind Sie sicher? Die Verknüpfung mit „" + ((link && link.title) || labelOf(layer)) + "“ wird aufgehoben.\nKachel, Kräfte und Zeichnung bleiben bestehen.")) return;
    api("DELETE", API + "/" + encodeURIComponent(lid)).then(function () {
      stripLink(layer, "Verknüpfung aufgehoben – Zeichnung und ESAS-Kachel bleiben bestehen.");
      st.links.delete(lid); delete st.pending[lid]; savePending();
      renderStatus();
    }).catch(function (e) { notice("Verknüpfung konnte nicht aufgehoben werden: " + e.message, true); });
  }
  function target(e) { return (e && e.relatedTarget) || window.lastobj || null; }
  var MENU = [
    { separator: true, index: 900, check: function (l) { return st.ready && !!shapeOf(l); } },
    { text: "ESAS: Als Einsatzabschnitt übernehmen", check: function (l) { return st.ready && st.canEdit && !lidOf(l) && shapeOf(l) === "area" && !busyFor(l); },
      callback: function (e) { startCreate("section", target(e)); } },
    { text: "ESAS: Als Einsatzstelle übernehmen", check: function (l) { return st.ready && st.canEdit && !lidOf(l) && !!shapeOf(l) && !busyFor(l); },
      callback: function (e) { startCreate("incident", target(e)); } },
    { text: "ESAS: Als freien Bereich übernehmen", check: function (l) { return st.ready && st.canEdit && !lidOf(l) && !!shapeOf(l) && !busyFor(l); },
      callback: function (e) { startCreate("area", target(e)); } },
    { text: "ESAS: Mit bestehender Kachel verknüpfen …", check: function (l) { return st.ready && st.canEdit && !lidOf(l) && !!shapeOf(l) && !busyFor(l); },
      callback: function (e) { startLink(target(e)); } },
    { text: "ESAS: Kachel öffnen", check: function (l) { return st.ready && st.links.has(lidOf(l)); },
      callback: function (e) { openCard(target(e), false); } },
    { text: "ESAS: Bezeichnung in ESAS übernehmen …", check: function (l) {
        var link = st.links.get(lidOf(l)); return st.ready && st.canEdit && !!link && !!labelOf(l) && labelOf(l) !== link.title; },
      callback: function (e) { openCard(target(e), true); } },
    { text: "ESAS: Verknüpfung aufheben", check: function (l) { return st.ready && st.canEdit && !!lidOf(l); },
      callback: function (e) { unlink(target(e)); } }
  ];
  function addMenu(layer) {
    var items = layer && layer.options && layer.options.contextmenuItems;
    if (!Array.isArray(items) || items.__esas) return;
    if (!shapeOf(layer)) return;
    // Gleiche Reihung wie die Lagekarte; Einträge erscheinen nur, wenn check() zutrifft.
    MENU.forEach(function (m) { items.push(Object.assign({}, m, { index: undefined })); });
    try { Object.defineProperty(items, "__esas", { value: true }); } catch (e) { items.__esas = true; }
  }

  // ---------------------------------------------------------------------------
  // Hover: Bezeichnung, Verantwortlicher und Kontakt (nur berechtigt geladene Daten)
  // ---------------------------------------------------------------------------
  var CH = { phone: "Telefon", mobile: "Mobil", email: "E-Mail", radio: "Funk", fax: "Fax", other: "Kontakt" };
  var hoverEl = null;
  function showHover(layer, e) {
    var link = st.links.get(lidOf(layer));
    if (!link || !st.map) return;
    if (!hoverEl) {
      hoverEl = document.createElement("div");
      hoverEl.setAttribute("data-esas-link-hover", "");
      hoverEl.style.cssText = "position:absolute;z-index:1200;pointer-events:none;background:#1d3d6f;color:#fff;font:12px/1.35 Arial,sans-serif;padding:6px 8px;border-radius:4px;box-shadow:0 2px 6px rgba(0,0,0,.35);max-width:280px";
      st.map.getContainer().appendChild(hoverEl);
    }
    var r = link.responsible, kind = { section: "Einsatzabschnitt", area: "Freier Bereich", incident: "Einsatzstelle" }[link.cardKind] || "Kachel";
    var html = "<b>" + esc(link.title) + "</b> <span style='opacity:.8'>" + esc(link.humanId || "") + " · " + kind + "</span>";
    if (r && r.name) {
      html += "<br>Verantwortlich: " + esc(r.name) + (r.function ? " (" + esc(r.function) + ")" : "");
      if (r.channel && r.channel.value) html += "<br>" + esc(CH[r.channel.type] || "Kontakt") + ": " + esc(r.channel.value);
      if (r.channelHidden) html += "<br><i>Kontaktmöglichkeit nicht freigegeben</i>";
      if (r.contactMissing) html += "<br><i>Kontakt nicht mehr in der Kontaktdatenbank</i>";
    }
    var lid = link.lid;
    if (st.pending[lid]) html += "<br><span style='color:#ffd28a'>Änderung noch nicht in ESAS</span>";
    if (st.conflicts[lid]) html += "<br><span style='color:#ffb4a8'>Konflikt – siehe ESAS-Bedienfeld</span>";
    hoverEl.innerHTML = html;
    hoverEl.style.display = "block";
    moveHover(e);
  }
  function moveHover(e) {
    if (!hoverEl || !e || !e.containerPoint) return;
    hoverEl.style.left = (e.containerPoint.x + 14) + "px";
    hoverEl.style.top = (e.containerPoint.y + 14) + "px";
  }
  function hideHover() { if (hoverEl) hoverEl.style.display = "none"; }

  // ---------------------------------------------------------------------------
  // Sprungziel (aus dem Einsatzboard „In Lagekarte zeigen“)
  // ---------------------------------------------------------------------------
  function focusLid(lid) {
    var layer = layersByLid(lid)[0];
    if (!layer || !st.map) return false;
    try {
      if (layer.getBounds) st.map.fitBounds(layer.getBounds(), { maxZoom: 17, padding: [30, 30] });
      else if (layer.getLatLng) st.map.setView(layer.getLatLng(), Math.max(st.map.getZoom(), 16));
      window.focus();
    } catch (e) { return false; }
    return true;
  }
  var hashDone = false;
  function focusFromHash() {
    if (hashDone) return;
    var m = /esas-lid=([0-9a-f-]{36})/i.exec(location.hash || "");
    if (!m) { hashDone = true; return; }
    if (focusLid(m[1].toLowerCase())) hashDone = true;
  }

  // ---------------------------------------------------------------------------
  // Export: Verknüpfungs-ID optional, ESAS-Ebenen als eigenständige Momentaufnahme
  // ---------------------------------------------------------------------------
  function snapshotSettings() {
    try { var s = JSON.parse(lsGet(LS_SNAPSHOT) || "{}"); return Object.assign({ on: false, incidents: true, areas: true, vehicles: false, contacts: false }, s); }
    catch (e) { return { on: false, incidents: true, areas: true, vehicles: false, contacts: false }; }
  }
  function refreshSnapshotData() {
    Promise.all([
      fetch("/api/lagekarte/markers", { credentials: "include", cache: "no-store" }).then(function (r) { return r.ok ? r.json() : { markers: [] }; }),
      fetch("/api/board", { credentials: "include", cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; })
    ]).then(function (res) {
      var cards = {};
      if (res[1] && res[1].columns) Object.keys(res[1].columns).forEach(function (c) { (res[1].columns[c].items || []).forEach(function (i) { cards[i.id] = i; }); });
      st.snapshotData = { markers: res[0].markers || [], cards: cards, at: Date.now() };
    }).catch(function () {});
  }
  function contactText(r) {
    if (!r || !r.name) return "";
    var t = "Verantwortlich: " + r.name + (r.function ? " (" + r.function + ")" : "");
    if (r.channel && r.channel.value) t += " · " + (CH[r.channel.type] || "Kontakt") + ": " + r.channel.value;
    return t;
  }
  // Vor dem Original-Export (synchron im selben Klick) vorbereiten, danach sofort zurücksetzen.
  function prepareExport() {
    var undo = [];
    var s = snapshotSettings(), data = st.snapshotData, group = window.zeichnungen;
    if (s.on && data && group && window.L) {
      var linkedCards = {};
      st.links.forEach(function (l) { linkedCards[l.incidentId] = l; });
      var temp = [];
      data.markers.forEach(function (m) {
        if (!Number.isFinite(m.lat) || !Number.isFinite(m.lng)) return;
        if (m.kind === "incident") {
          if (linkedCards[m.id]) return;              // bereits als native Zeichnung vorhanden – keine Doppelobjekte
          var isArea = m.cardKind === "section" || m.cardKind === "area";
          if (isArea ? !s.areas : !s.incidents) return;
          var card = data.cards[m.id] || {};
          var color = card.areaColor || (isArea ? "#2563eb" : "#d32f2f");
          var c = L.circle([m.lat, m.lng], { radius: isArea ? 60 : 25, color: color, fillColor: color, fillOpacity: 0.45, weight: 2 });
          c.infoData = { label: (m.humanId ? m.humanId + " " : "") + (m.label || ""), textColor: "#000" };
          if (s.contacts && card.responsible) { var t = contactText(card.responsible); if (t) c.bindPopup(esc(t)); }
          temp.push(c);
        } else if (m.kind === "vehicle" && s.vehicles) {
          var v = L.circle([m.lat, m.lng], { radius: 12, color: "#1b5e20", fillColor: "#43a047", fillOpacity: 0.8, weight: 1 });
          v.infoData = { label: (m.label || "") + (m.unit ? " " + m.unit : ""), textColor: "#000" };
          temp.push(v);
        }
      });
      if (s.contacts) {
        st.links.forEach(function (link) {
          var t = contactText(link.responsible);
          if (!t) return;
          layersByLid(link.lid).forEach(function (l) {
            var had = l.getPopup && l.getPopup();
            var old = had ? had.getContent() : null;
            l.bindPopup(esc(t));
            undo.push(function () { if (had) l.bindPopup(old); else l.unbindPopup(); });
          });
        });
      }
      temp.forEach(function (c) { c.addTo(group); });
      undo.push(function () { temp.forEach(function (c) { try { group.removeLayer(c); } catch (e) {} }); });
    }
    // Zuletzt: Verknüpfungs-ID gemäß Admin-Einstellung weglassen (erst nach dem Zuordnen der Exportinformationen).
    if (!st.linkMetadata) {
      allLayers().forEach(function (l) {
        if (!lidOf(l)) return;
        var keep = l.options.esasLink;
        delete l.options.esasLink;
        undo.push(function () { l.options.esasLink = keep; });
      });
    }
    if (undo.length) setTimeout(function () { undo.forEach(function (f) { try { f(); } catch (e) {} }); }, 0);
  }
  document.addEventListener("click", function (ev) {
    var ok = ev.target && ev.target.closest ? ev.target.closest("#btn-custom") : null;
    if (!ok) return;
    if (document.querySelector("#customBody #export-format-select")) {
      if (window.__esasCapture) return;           // interne Auto-Sicherung: Verknüpfungen behalten, keine Momentaufnahme
      prepareExport();
    } else if (document.querySelector("#customBody #import-type-select") && !st.ownImport) {
      st.groupMembers.clear();
      // Nach einem Benutzer-Import importierte Verknüpfungen prüfen (keine ungewollte Zuordnung)
      setTimeout(function () { if (st.ready) applyLinks(Array.from(st.links.values())); }, 400);
    }
  }, true);

  // ---------------------------------------------------------------------------
  // Bedienfeld (im vorhandenen ESAS-Panel)
  // ---------------------------------------------------------------------------
  var noticeTimer = null;
  function notice(text, isError) {
    st.notices = [{ text: text, error: !!isError, at: Date.now() }];
    renderStatus();
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(function () { st.notices = []; renderStatus(); }, isError ? 20000 : 8000);
  }
  function renderStatus() {
    var ui = st.ui;
    if (!ui) return;
    var pending = Object.keys(st.pending).length, conflicts = Object.keys(st.conflicts), removed = Object.keys(st.removed);
    var open = Object.keys(st.requests).length;
    var line = !st.ready && !st.online ? "Verknüpfung: ESAS nicht erreichbar" :
      !st.online ? "Verknüpfung: Synchronisierung unterbrochen" : "Verknüpft: " + st.links.size + " Objekt(e)";
    if (pending) line += " · " + pending + " Änderung(en) ausstehend";
    if (open) line += " · ESAS-Dialog geöffnet";
    if (st.queue.length && document.querySelector("#customModal.show")) line += " · Anzeige wartet, bis der Dialog der Lagekarte geschlossen ist";
    ui.status.textContent = line;
    ui.status.style.color = !st.online ? "#ffb4a8" : pending ? "#ffd28a" : "";
    var html = "";
    conflicts.forEach(function (lid) {
      var link = st.links.get(lid);
      html += "<div style='margin-top:4px;color:#ffb4a8'>Konflikt bei „" + esc(link ? link.title : lid) + "“: die Fläche wurde inzwischen geändert.<br>" +
        "<button type='button' data-esas-conflict='" + lid + "' data-keep='0'>ESAS-Stand laden</button> " +
        "<button type='button' data-esas-conflict='" + lid + "' data-keep='1'>Meinen Stand senden</button></div>";
    });
    removed.forEach(function (lid) {
      var link = st.links.get(lid);
      if (!link) { delete st.removed[lid]; return; }
      html += "<div style='margin-top:4px'>Zeichnung „" + esc(link.title) + "“ entfernt – die ESAS-Kachel und ihre Kräfte bleiben bestehen.<br>" +
        "<button type='button' data-esas-removed='" + lid + "' data-act='unlink'>Verknüpfung aufheben</button> " +
        "<button type='button' data-esas-removed='" + lid + "' data-act='restore'>Zeichnung wiederherstellen</button></div>";
    });
    st.notices.forEach(function (n) { html += "<div style='margin-top:4px;" + (n.error ? "color:#ffb4a8" : "") + "'>" + esc(n.text) + "</div>"; });
    ui.detail.innerHTML = html;
  }
  function buildUi(ext) {
    if (!ext || st.ui) return;
    var box = document.createElement("div");
    box.setAttribute("data-esas-link-panel", "");
    box.style.cssText = "margin-top:6px;border-top:1px solid rgba(255,255,255,.25);padding-top:6px";
    var s = snapshotSettings();
    box.innerHTML =
      "<div data-role='status' title='Zeichnungen, die mit Kacheln des Einsatzboards verknüpft sind. Rechtsklick auf eine Fläche: ESAS-Einträge im Kontextmenü.'></div>" +
      "<div data-role='detail'></div>" +
      "<label title='Beim Export (Daten exportieren) zusätzlich ESAS-Inhalte als eigenständige Kartenobjekte mitspeichern. Verknüpfte Flächen sind immer enthalten.' style='display:block;margin-top:4px'>" +
      "<input type='checkbox' data-snap='on'" + (s.on ? " checked" : "") + "> ESAS-Ebenen in Export aufnehmen</label>" +
      "<div data-role='snapopts' style='margin-left:16px;" + (s.on ? "" : "display:none") + "'>" +
      "<label title='Einsatzstellen mit Position als Kreis mit Beschriftung'><input type='checkbox' data-snap='incidents'" + (s.incidents ? " checked" : "") + "> Einsatzstellen</label><br>" +
      "<label title='Nicht verknüpfte Abschnitte und freie Bereiche als Kreis an ihrer Position'><input type='checkbox' data-snap='areas'" + (s.areas ? " checked" : "") + "> Abschnitte/Bereiche</label><br>" +
      "<label title='Fahrzeugpositionen (Momentaufnahme)'><input type='checkbox' data-snap='vehicles'" + (s.vehicles ? " checked" : "") + "> Fahrzeuge</label><br>" +
      "<label title='Verantwortliche und freigegebene Kontaktmöglichkeit als Objektinformation – nur bei ausdrücklicher Auswahl'><input type='checkbox' data-snap='contacts'" + (s.contacts ? " checked" : "") + "> Verantwortliche/Kontakte</label>" +
      "</div>";
    ext.appendChild(box);
    st.ui = { box: box, status: box.querySelector("[data-role=status]"), detail: box.querySelector("[data-role=detail]") };
    box.addEventListener("change", function (e) {
      var key = e.target && e.target.getAttribute("data-snap");
      if (!key) return;
      var cur = snapshotSettings(); cur[key] = !!e.target.checked;
      lsSet(LS_SNAPSHOT, JSON.stringify(cur));
      box.querySelector("[data-role=snapopts]").style.display = cur.on ? "" : "none";
      if (cur.on) refreshSnapshotData();
    });
    box.addEventListener("click", function (e) {
      var b = e.target;
      if (!b || !b.getAttribute) return;
      var lid = b.getAttribute("data-esas-conflict");
      if (lid) return resolveConflict(lid, b.getAttribute("data-keep") === "1");
      lid = b.getAttribute("data-esas-removed");
      if (lid) {
        delete st.removed[lid];
        if (b.getAttribute("data-act") === "unlink") {
          api("DELETE", API + "/" + encodeURIComponent(lid)).then(function () { st.links.delete(lid); notice("Verknüpfung aufgehoben – ESAS-Kachel bleibt bestehen."); })
            .catch(function (err) { notice("Verknüpfung konnte nicht aufgehoben werden: " + err.message, true); });
        } else {
          var link = st.links.get(lid); if (link) materialize(link, null);
        }
        renderStatus();
      }
    });
    renderStatus();
  }

  // ---------------------------------------------------------------------------
  // Start
  // ---------------------------------------------------------------------------
  function connectSocket() {
    function connect() {
      try {
        var socket = window.io({ path: "/socket.io", withCredentials: true, transports: ["websocket", "polling"] });
        socket.on("operational:changed", function () { scheduleSync(500); });
        socket.on("connect", function () { scheduleSync(200); });
      } catch (e) { log("Socket.IO nicht verfügbar – nur Abfrage alle 30 s"); }
    }
    if (window.io) return connect();
    var s = document.createElement("script");
    s.src = "/socket.io/socket.io.js";
    s.onload = connect;
    s.onerror = function () { log("Socket.IO-Client nicht ladbar – nur Abfrage alle 30 s"); };
    document.head.appendChild(s);
  }
  function start(map) {
    if (st.map) return;
    st.map = map;
    map.on("layeradd", function (e) {
      addMenu(e.layer);
      // Vom eigenen Import angelegte Fläche sofort überwachen (nicht erst nach Schließen des Dialogs)
      var lid = lidOf(e.layer), link = lid && st.materializing[lid];
      if (link && link !== true && shapeOf(e.layer)) adopt(e.layer, link);
    });
    map.on("pm:globalcutmodetoggled", function (e) { if (e.enabled) rememberCutObjects(); });
    map.on("pm:drawstart", function (e) { if (e.shape === "Cut") rememberCutObjects(); });
    map.on("pm:cut", finishCut);
    allLayers().forEach(addMenu);
    // Nach dem Laden der lokal gespeicherten Zeichnungen (IndexedDB) erstmals abgleichen.
    loadSettings().then(function () { setTimeout(sync, 1500); });
    setInterval(function () { sync(); }, POLL_MS);
    window.addEventListener("online", function () { scheduleSync(300); });
    connectSocket();
  }
  window.addEventListener("esas:map", function (e) { if (e.detail && e.detail.map) start(e.detail.map); });
  window.addEventListener("esas:panel", function (e) { if (e.detail) buildUi(e.detail.ext); });
  if (window.__esasMap) start(window.__esasMap);
  var existing = document.querySelector("[data-esas-ext]");
  if (existing) buildUi(existing);

  // Für Tests und Diagnose (keine Schreibfunktionen nach außen)
  window.__esasLinkState = function () {
    return { ready: st.ready, online: st.online, links: Array.from(st.links.keys()), pending: Object.keys(st.pending),
      conflicts: Object.keys(st.conflicts), removed: Object.keys(st.removed), requests: Object.keys(st.requests).length, linkMetadata: st.linkMetadata,
      busy: st.importing || st.queue.length > 0 || Object.keys(st.materializing).length > 0 };
  };
})();
