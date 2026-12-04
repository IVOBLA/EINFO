/**
 * Wetter-Anbieter: Verzeichnis und Auswahl. Welcher Anbieter welche Aufgabe übernimmt, steht in
 * Config-Modul weather unter "providers" (im Admin-Panel unter Wetter-Einstellungen → Anbieter umschaltbar):
 *
 *   providers.warnings  – Wetterwarnungen je Gemeinde         (geosphere | none)
 *   providers.measured  – Werte der letzten Stunden im Raster (geosphere | openmeteo | none)
 *   providers.nowcast   – nächste ca. 3 h im Raster            (geosphere | openmeteo | none)
 *   providers.forecast  – Prognose ca. 48 h im Raster          (geosphere | openmeteo | none)
 *   providers.stations  – Messstationen, Liste von Quellen     ("geosphere" = TAWES, sonst Name aus stationSources)
 *
 * Ein neuer Anbieter ist eine Datei in diesem Ordner mit denselben Funktionen
 * (warnings.{lastModified, forPoint, thunderstorms}, fetchDataset, loadStations) und ein Eintrag unten.
 * Karte, Einsatzstellen, Hinweise und KI bleiben unverändert – sie arbeiten mit den Kennwerten.
 */
import * as geosphere from "./geosphere.js";
import * as openmeteo from "./openmeteo.js";
import * as stationsGeojson from "./stationsGeojson.js";

export const WARNING_PROVIDERS = { geosphere: geosphere.warnings };
export const GRID_PROVIDERS = { geosphere, openmeteo };
/** Arten von Stationsquellen (stationSources.<name>.type); "geosphere" ist die feste TAWES-Quelle. */
export const STATION_TYPES = { geojson: stationsGeojson };

export const PROVIDER_LABELS = { geosphere: "GeoSphere Austria", openmeteo: "Open-Meteo", none: "aus" };

/** Auswahlmöglichkeiten je Aufgabe (Admin-Panel). */
export function providerOptions(cfg) {
  return {
    warnings: ["geosphere", "none"],
    measured: ["geosphere", "openmeteo", "none"],
    nowcast: ["geosphere", "openmeteo", "none"],
    forecast: ["geosphere", "openmeteo", "none"],
    stations: ["geosphere", ...Object.keys(cfg.stationSources || {})],
  };
}

/** Quellenangabe eines Anbieters (für Karte/KI). */
export function attributionOf(cfg, name) {
  if (name === "geosphere") return cfg.geosphere?.attribution || "Datenquelle: GeoSphere Austria (CC BY 4.0)";
  if (name === "openmeteo") return cfg.openmeteo?.attribution || "Wetterdaten: Open-Meteo.com (CC BY 4.0)";
  return cfg.stationSources?.[name]?.attribution || null;
}

export function gridProvider(name) { return GRID_PROVIDERS[name] || null; }
export function warningProvider(name) { return WARNING_PROVIDERS[name] || null; }

/** Stationsquelle laden: "geosphere" (TAWES) oder eine Quelle aus stationSources. */
export async function loadStationSource(cfg, name, bbox, cache) {
  if (name === "geosphere") return geosphere.loadStations(cfg, null, bbox, cache);
  const src = cfg.stationSources?.[name];
  if (!src) throw new Error(`Stationsquelle „${name}“ ist nicht definiert`);
  if (src.error) throw new Error(src.error);
  const type = STATION_TYPES[src.type];
  if (!type) throw new Error(`Stationsquelle „${name}“: unbekannter Typ „${src.type}“`);
  return type.loadStations(cfg, { ...src, name }, bbox, cache);
}

/** Rohdaten einer Stationsquelle (Admin, Kontrolle der Feldzuordnung). */
export async function rawStationSource(cfg, name) {
  const src = cfg.stationSources?.[name];
  if (!src) throw new Error(`Stationsquelle „${name}“ ist nicht definiert`);
  const type = STATION_TYPES[src.type];
  if (!type?.rawStations) throw new Error(`Stationsquelle „${name}“: keine Rohdaten für Typ „${src.type}“`);
  return { source: name, ...(await type.rawStations(cfg, { ...src, name })) };
}

export { clearMetaCache } from "./geosphere.js";
