// server/utils/lagekarteExport.mjs
// Prüft den Inhalt einer Lagekarte-Sicherung, bevor er die einzige Sicherungsdatei
// (server/data/lage_export/lagekarte_aktuell.<ext>) überschreibt. Verhindert, dass z. B. eine
// Fehlermeldung des Servers ({"ok":false,...}) eine gültige Sicherung ersetzt.

const GEOJSON_TYPES = new Set(["FeatureCollection", "Feature", "GeometryCollection"]);

/**
 * @param {Buffer|string} buf  Inhalt
 * @param {string} ext         bereinigte Dateiendung (json|geojson|kml|gpx|…)
 * @returns {{ ok: true } | { ok: false, error: string }}
 */
export function validateLagekarteExport(buf, ext) {
  const text = Buffer.isBuffer(buf) ? buf.toString("utf8") : String(buf ?? "");
  const body = text.replace(/^﻿/, "").trim();
  if (!body) return { ok: false, error: "Leerer Export-Inhalt" };

  if (ext === "json" || ext === "geojson") {
    let data;
    try { data = JSON.parse(body); } catch { return { ok: false, error: "Export ist kein gültiges JSON" }; }
    if (!data || typeof data !== "object") return { ok: false, error: "Export ist kein JSON-Objekt" };
    if (data.ok === false && "error" in data) {
      return { ok: false, error: "Export enthält eine Fehlermeldung statt Kartendaten" };
    }
    if (ext === "geojson" && !GEOJSON_TYPES.has(data.type)) {
      return { ok: false, error: "Export ist kein GeoJSON (type fehlt)" };
    }
    return { ok: true };
  }
  if (ext === "kml" || ext === "gpx") {
    if (!body.startsWith("<")) return { ok: false, error: `Export ist kein ${ext.toUpperCase()} (XML erwartet)` };
    return { ok: true };
  }
  return { ok: true };
}
