// Einsatzdaten der Lageanalyse: gleiche Aufbereitung wie im Lage-Chat, als Überblick ohne Frage. Der gemeinsame Prompt aller
// Rollen enthält Aufgaben nur als Anzahl je Stelle, damit keine Rolle fremde Aufgaben sieht.
import { createOperationalWorkerLink } from "../../server/utils/operationalFetcherLink.mjs";
import { OPERATIONAL_EMPTY, analysisFigures, buildOperationalOverview, topIncidents } from "../../server/utils/operationalContext.mjs";
import { poiNearPoints, isPostgisAvailable } from "./geo/postgis_geo.js";
import { SENSITIVE_CATEGORY_NORMS, categoryLabel } from "./geo/object_kinds.js";
import { logError } from "./logger.js";

const NEAR_METRES = 500, NEAR_INCIDENTS = 5, NEAR_PER_INCIDENT = 3;
export const readAnalysisData = (request = createOperationalWorkerLink()) => request("chatbot-operational");

/** Empfindliche Einrichtungen bei den fünf wichtigsten offenen Einsatzstellen. Ohne Geo-Datenbank entfällt der Absatz. */
export async function nearbyFacilities(data, rules, { available = isPostgisAvailable, query = poiNearPoints } = {}) {
  const points = topIncidents(data, rules, NEAR_INCIDENTS).filter(i => i.lat != null && i.lon != null);
  if (!points.length || !await available()) return "";
  let rows;
  try { rows = await query({ points, categoryNorms: SENSITIVE_CATEGORY_NORMS, radiusM: NEAR_METRES, limitPerPoint: NEAR_PER_INCIDENT }); }
  catch (error) { logError("Lageanalyse: Einrichtungen im Umkreis nicht verfügbar", { error: String(error) }); return ""; }
  const lines = points.map((i, index) => ({ i, own: rows.filter(row => row.point === index) })).filter(({ own }) => own.length)
    .map(({ i, own }) => `- ${i.nr} ${i.title}: ` + own.map(row => `${categoryLabel(row.category_norm)}${row.name ? " " + row.name : ""} ${Math.round(row.distance_m)} m`).join("; "));
  return lines.length ? `EINRICHTUNGEN IM UMKREIS VON ${NEAR_METRES} M (OpenStreetMap, Luftlinie)\n` + lines.join("\n") : "";
}

/** @returns {{build:(maxChars:number)=>string, result:()=>object|null}} build kürzt auf die Länge, result liefert enthaltene und gesamte Anzahl */
export async function createAnalysisOverview(data, rules, options) {
  if (data?.status !== "ok") return { build: () => OPERATIONAL_EMPTY, result: () => null };
  const near = await nearbyFacilities(data, rules, options), extra = analysisFigures(data, rules);
  let last = null;
  return { result: () => last, build: maxChars => {
    const attached = near && near.length < maxChars / 3 ? "\n\n" + near : "";
    last = buildOperationalOverview(data, { budget: maxChars - attached.length, rules, extra });
    return last.text + attached;
  } };
}
