// server/utils/lagekarteExport.mjs
// Prüft den Inhalt einer Lagekarte-Sicherung, bevor er die einzige Sicherungsdatei
// (server/data/lage_export/lagekarte_aktuell.<ext>) überschreibt. Verhindert, dass z. B. eine
// Fehlermeldung des Servers ({"ok":false,...}) oder eine abgeschnittene Datei eine gültige
// Sicherung ersetzt.
//
// Das native Format „Lagekarte“ (Dateiendung .json) ist eine FeatureCollection mit
// name "map", deren features wiederum je Ebene eine FeatureCollection mit eigenem name sind
// (nachgewiesen an echten Exporten der Original-Lagekarte, siehe tools/lagekarte-native-roundtrip.mjs).

import { mkdir, copyFile } from "node:fs/promises";
import path from "node:path";
import { writeFileAtomic } from "./atomicFile.mjs";

const GEOJSON_TYPES = new Set(["FeatureCollection", "Feature", "GeometryCollection"]);
const GEOMETRY_TYPES = new Set(["Point", "MultiPoint", "LineString", "MultiLineString", "Polygon", "MultiPolygon", "GeometryCollection"]);

/**
 * Prüft die Struktur einer nativen Lagekarte-Datei.
 * @returns {{ ok: true, layers: number, objects: number } | { ok: false, error: string }}
 */
export function validateNativeLagekarte(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return { ok: false, error: "Export ist kein JSON-Objekt" };
  if (data.type !== "FeatureCollection" || data.name !== "map" || !Array.isArray(data.features)) {
    return { ok: false, error: "Export ist keine Lagekarte-Datei (FeatureCollection „map“ erwartet)" };
  }
  let objects = 0;
  for (const layer of data.features) {
    if (!layer || layer.type !== "FeatureCollection" || typeof layer.name !== "string" || !Array.isArray(layer.features)) {
      return { ok: false, error: "Lagekarte-Datei enthält eine ungültige Ebene" };
    }
    for (const f of layer.features) {
      if (!f || f.type !== "Feature" || !f.properties || typeof f.properties !== "object") {
        return { ok: false, error: `Ebene „${layer.name}“ enthält ein ungültiges Objekt` };
      }
      if (f.geometry != null && !GEOMETRY_TYPES.has(f.geometry.type)) {
        return { ok: false, error: `Ebene „${layer.name}“ enthält eine unbekannte Geometrie` };
      }
      objects++;
    }
  }
  return { ok: true, layers: data.features.length, objects };
}

/**
 * @param {Buffer|string} buf  Inhalt
 * @param {string} ext         bereinigte Dateiendung (json|geojson|kml|gpx|…)
 * @returns {{ ok: true, objects?: number } | { ok: false, error: string }}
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
    if (ext === "json") {
      const native = validateNativeLagekarte(data);
      return native.ok ? { ok: true, objects: native.objects } : native;
    }
    if (!GEOJSON_TYPES.has(data.type)) {
      return { ok: false, error: "Export ist kein GeoJSON (type fehlt)" };
    }
    return { ok: true };
  }
  if (ext === "kml" || ext === "gpx") {
    if (!body.startsWith("<")) return { ok: false, error: `Export ist kein ${ext.toUpperCase()} (XML erwartet)` };
    if (!new RegExp(`</${ext}\\s*>\\s*$`, "i").test(body)) return { ok: false, error: `Export ist unvollständig (</${ext}> fehlt)` };
    return { ok: true };
  }
  return { ok: true };
}

/** Dateiname der vorherigen Sicherung (wird bei jedem Überschreiben behalten). */
export function previousExportName(ext) {
  return `lagekarte_vorher.${ext}`;
}

/**
 * Speichert einen geprüften Export: die bisherige Datei wird als „lagekarte_vorher.<ext>“ behalten,
 * die neue Datei atomar geschrieben (Leser sehen nie eine halb geschriebene Sicherung).
 * @returns {Promise<string>} Dateiname der aktuellen Sicherung
 */
export async function storeLagekarteExport(dir, ext, buf) {
  await mkdir(dir, { recursive: true });
  const fileName = `lagekarte_aktuell.${ext}`;
  const target = path.join(dir, fileName);
  try {
    await copyFile(target, path.join(dir, previousExportName(ext)));
  } catch (err) {
    if (err?.code !== "ENOENT") throw err;
  }
  await writeFileAtomic(target, buf);
  return fileName;
}
