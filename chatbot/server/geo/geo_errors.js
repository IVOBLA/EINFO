// Feste, für Anwender verständliche Geo-Fehler. Die Zuordnung erfolgt nur über error.code, nie über den Text.
import { logError } from "../logger.js";

export const GEO_ERROR_CODES = Object.freeze({
  DISTRICT_UNKNOWN: "GEO_DISTRICT_UNKNOWN",
  DISTRICT_UNSPECIFIED: "GEO_DISTRICT_UNSPECIFIED",
  DISTRICTS_MISSING: "GEO_DISTRICTS_MISSING",
  MUNICIPALITY_UNKNOWN: "GEO_MUNICIPALITY_UNKNOWN",
  DATABASE_UNAVAILABLE: "GEO_DATABASE_UNAVAILABLE",
  CATEGORY_UNSUPPORTED: "GEO_CATEGORY_UNSUPPORTED",
  OBJECT_KIND_UNKNOWN: "GEO_OBJECT_KIND_UNKNOWN",
  REFERENCE_UNKNOWN: "GEO_REFERENCE_UNKNOWN",
  REFERENCE_AMBIGUOUS: "GEO_REFERENCE_AMBIGUOUS",
  REFERENCE_WITHOUT_COORDINATES: "GEO_REFERENCE_WITHOUT_COORDINATES",
  INCIDENT_FILTER_UNKNOWN: "GEO_INCIDENT_FILTER_UNKNOWN"
});
const KNOWN = new Set(Object.values(GEO_ERROR_CODES));
export const GEO_QUERY_FAILED = "Geo-Datenbankabfrage fehlgeschlagen";

export const geoError = (code, message) => Object.assign(new Error(message), { code });
export const isKnownGeoError = (error) => KNOWN.has(error?.code);

/** Anzeigetext eines Geo-Fehlers. Unbekannte Ursachen stehen nur im Serverlog, mit höchstens 200 Zeichen der Frage. */
export function geoErrorMessage(error, question, log = logError) {
  if (isKnownGeoError(error)) return error.message;
  log(GEO_QUERY_FAILED, { error: String(error), question: String(question ?? "").slice(0, 200) });
  return GEO_QUERY_FAILED;
}
