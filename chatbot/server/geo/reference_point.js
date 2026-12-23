// Bezugspunkt für Entfernungen im Lage-Chat. Reihenfolge: Koordinaten in der Frage → Einsatzstelle (Nummer, Titel, Adresse) →
// Adresse der Geo-Datenbank → Gemeinde oder Bezirk. Nur ohne jede Ortsangabe gilt der Mittelpunkt der Einsatzstellen.
// Nicht gefunden oder mehrdeutig führt zur Rückfrage: Ein falscher Ausgangspunkt kann Kilometer danebenliegen.
import { normalizeText } from "../../../server/utils/operationalQuestion.mjs";
import { haversineDistance } from "../rag/geo_search.js";
import { GEO_ERROR_CODES, geoError } from "./geo_errors.js";
import { extractRadius } from "./geo_scope.js";
import { extractCategoryFromQuery } from "./object_kinds.js";
import { foldPlaceName } from "./place_names.js";
import { findAddress, findDistrict } from "./postgis_geo.js";

const MAX_STREET_KM = 0.5; // Straße ohne Hausnummer: nur verwenden, wenn alle Adressen so nah beieinander liegen
const PREPOSITION = "(?:rund\\s+um|um|bei|beim|von|vom|zu|zur|zum|nahe|ab|in|am|an)";
const LEAD_RE = new RegExp(`^(?:${PREPOSITION}\\s+)?(?:(?:der|die|das|dem|den|des)\\s+)?(?:(?:Einsatzstelle|Einsatz|Adresse|Gemeinde|Marktgemeinde|Stadtgemeinde|Stadt)\\s+)?`, "iu");
const PHRASE_RE = new RegExp(`(?<!\\p{L})${PREPOSITION}\\s+(?:(?:der|die|das|dem|den|des|einer|eines|einem)\\s+)?(?=[\\p{Lu}\\d])([^?!;]+)`, "gu");
const LOWER_PHRASE_RE = new RegExp(`(?<!\\p{L})(?:rund\\s+um|um|bei|beim|von|vom|zur|zum|nahe|in|am)\\s+(?:(?:der|die|das|dem|den|des|einer|eines|einem)\\s+)?(?=\\p{Ll})([^?!;]+)`, "gu");
const FILLER_RE = /^(?:uns|mir|mich|dir|hier|dort|da|denen?|allen?|meine\p{L}*|unsere\p{L}*|eine\p{L}*|bitte|jetzt|aktuell|derzeit|der|die|das|den|dem|des|n(?:ä|ae)he|betrieb|\d+\s*(?:km|m|meter|kilometer))(?!\p{L})/iu;
const TAIL_RE = /\s*(?:[?!.]+|(?:bitte|danke|aus|entfernt|gelegen|gibt\s+es|liegen|liegt|sind|ist|befinden\s+sich|vorhanden|an|auf)[?!.]*)\s*$/iu;
const GENERIC_RE = /^(?:Umkreis|Radius|Nähe|Umgebung|Einsatz(?:stellen?|gebiets?|bereichs?|raum(?:es|s)?|ort(?:es|s)?)?|(?:eigenen\s+)?Bezirks?|Gemeinde|Stadt|Ort|Hier|Dort|Uns|Mir)(?:\s+von\b.*)?$/iu;
const clean = (text) => {
  let result = text.split(/\s+(?:welche[rsnm]?|wie\s*viele?|gibt|liegen|befinden)(?!\p{L})/iu)[0].trim();
  for (let i = 0; i < 4; i++) result = result.replace(TAIL_RE, "").trim();
  return result.replace(LEAD_RE, "").trim();
};
/** Ortsangabe einer Frage („… im Umkreis von 2 km um Probeweg 3?“ → „Probeweg 3“) oder null. */
export function placePhrase(question) {
  const { raw } = extractRadius(question);
  const candidates = [];
  if (raw) candidates.push(question.slice(question.indexOf(raw) + raw.length).split(/[?!;]/)[0]);
  const rest = (raw ? question.replace(raw, " ; ") : question).replace(/(?<!\p{L})in\s+der\s+N(?:ä|ae)he(?:\s+von)?(?!\p{L})/giu, "bei");
  for (const match of rest.matchAll(PHRASE_RE)) candidates.push(match[1]);
  // Kleinschreibung („um probeweg 3“) kommt erst danach, weil dann auch Füllwörter in Frage kommen. Findet ESAS einen so
  // genannten Ort nicht, fragt es nach. Der Mittelpunkt wäre eine falsche Antwort.
  const lower = candidates.length;
  for (const match of rest.matchAll(LOWER_PHRASE_RE)) candidates.push(match[1]);
  const kinds = new Set((question.match(/[\p{L}-]+/gu) ?? []).map(word => extractCategoryFromQuery(word)?.categoryNorm).filter(Boolean));
  for (const [index, candidate] of candidates.entries()) {
    const phrase = clean(candidate);
    if (!phrase || GENERIC_RE.test(phrase) || FILLER_RE.test(phrase)) continue;
    if (index >= lower && !/^[\p{L}\d]/u.test(phrase)) continue;
    // „in der Nähe von Schulen“: Das ist die gesuchte Objektart und kein Ort. Bei zwei Arten ist die zweite der Bezugspunkt.
    if (/^[\p{L}-]+$/u.test(phrase) && extractCategoryFromQuery(phrase) && kinds.size < 2) continue;
    return phrase;
  }
  return null;
}

const point = (lat, lon, label, source) => ({ lat, lon, label, source });
const describe = (i) => `${i.nr} ${i.title}`.trim() + ([...new Set([i.address, i.place])].filter(Boolean).length ? ` (${[...new Set([i.address, i.place])].filter(Boolean).join(", ")})` : "");
const quoted = (text) => `„${String(text).slice(0, 80)}“`;
const listed = (items) => items.slice(0, 3).join(" oder ") + (items.length > 3 ? ` (und ${items.length - 3} weitere)` : "");

function fromIncident(incident) {
  if (incident.lat == null || incident.lon == null)
    throw geoError(GEO_ERROR_CODES.REFERENCE_WITHOUT_COORDINATES, `Die Einsatzstelle ${describe(incident)} hat keine Koordinaten. Bitte eine Adresse oder einen anderen Bezugspunkt angeben.`);
  return point(incident.lat, incident.lon, `Einsatzstelle ${describe(incident)}`, "INCIDENT");
}
function incidentByNumber(question, incidents) {
  for (const [, letter, hyphen, digits] of question.matchAll(/(?<![\p{L}\d])([EM])(-?)\s?(\d{1,5})(?![\p{L}\d])/gu)) {
    const nr = `${letter}-${Number(digits)}`, found = incidents.find(i => i.nr === nr);
    if (found) return fromIncident(found);
    if (hyphen) throw geoError(GEO_ERROR_CODES.REFERENCE_UNKNOWN, `Einsatzstelle ${nr} gibt es in diesem Einsatz nicht.`);
  }
  return null;
}
function incidentByText(phrase, incidents) {
  const words = normalizeText(phrase).split(" ").filter(word => word && !["in", "der", "die", "das", "dem", "den", "des", "bei", "am", "im", "an"].includes(word));
  if (!words.some(word => word.length >= 4)) return null;
  let hits = incidents.filter(i => {
    const own = new Set(normalizeText(`${i.title} ${i.address}`).split(" ")), all = new Set([...own, ...normalizeText(i.place).split(" ")]);
    // Der Ort allein („Musterdorf“) meint die Gemeinde und nicht eine der Einsatzstellen dort.
    return words.every(word => all.has(word)) && words.some(word => word.length >= 4 && own.has(word));
  });
  if (hits.length > 1 && hits.some(i => i.status !== "Erledigt")) hits = hits.filter(i => i.status !== "Erledigt");
  if (!hits.length) return null;
  if (hits.length > 1 && new Set(hits.map(i => `${i.lat},${i.lon}`)).size > 1)
    throw geoError(GEO_ERROR_CODES.REFERENCE_AMBIGUOUS, `${quoted(phrase)} passt zu mehreren Einsatzstellen: ${listed(hits.map(describe))}. Bitte die Nummer angeben.`);
  return fromIncident(hits[0]);
}
async function addressPoint(phrase, find) {
  const [head, ...tail] = phrase.split(/\s+in\s+|\s*,\s*/u), municipalityName = tail.join(" ").replace(/^\d{4}\s+/, "").replace(LEAD_RE, "").trim() || null;
  const match = head.trim().match(/^(.*?\D)\s*(\d+\s*[a-zA-Z]?)$/u), street = (match ? match[1] : head).trim(), housenumber = match ? match[2].replace(/\s+/g, "") : null;
  if (street.length < 3) return null;
  let rows = (await find({ street, housenumber, municipalityName, limit: 200, strict: true })).filter(r => Number.isFinite(r.lat) && Number.isFinite(r.lon));
  const exact = rows.filter(r => foldPlaceName(r.street) === foldPlaceName(street));
  if (exact.length) rows = exact;
  if (!rows.length) return null;
  const groups = new Map(rows.map(r => [`${foldPlaceName(r.street)}|${foldPlaceName(r.municipality)}`, r]));
  if (groups.size > 1) throw geoError(GEO_ERROR_CODES.REFERENCE_AMBIGUOUS,
    `Die Adresse ${quoted(phrase)} gibt es mehrfach: ${listed([...groups.values()].map(r => `${r.street}${housenumber ? " " + housenumber : ""}, ${r.municipality || r.city || "Gemeinde unbekannt"}`))}. Bitte die Gemeinde angeben.`);
  const first = rows[0];
  if (rows.some(r => haversineDistance(first.lat, first.lon, r.lat, r.lon) > MAX_STREET_KM))
    throw geoError(GEO_ERROR_CODES.REFERENCE_AMBIGUOUS, `Für ${quoted(phrase)} bitte auch die Hausnummer angeben.`);
  return point(first.lat, first.lon, housenumber ? `Adresse ${first.address_full || phrase}` : `${first.street}, ${first.municipality || first.city} (ohne Hausnummer, ungefähr)`, "ADDRESS");
}

/**
 * @param {object} input questions: aktuelle Frage zuerst; incidents: Einsatzstellen aus createOperationalData;
 *   municipality: bereits erkannte Gemeinde; fallback(): Mittelpunkt der Einsatzstellen bzw. des Einsatzbereichs
 * @returns {Promise<{lat:number,lon:number,label:string,source:string}>}
 */
export async function resolveReference({ questions, incidents = [], municipality = null, findMunicipality, fallback, find = findAddress, district = findDistrict }) {
  for (const question of questions) {
    const coordinates = question.match(/(\d{1,2}\.\d+)\s*[,;]\s*(\d{1,2}\.\d+)/);
    if (coordinates && +coordinates[1] >= 46 && +coordinates[1] <= 49 && +coordinates[2] >= 9 && +coordinates[2] <= 18)
      return point(+coordinates[1], +coordinates[2], `Koordinaten ${coordinates[1]}, ${coordinates[2]}`, "COORDINATES");
    const numbered = incidentByNumber(question, incidents);
    if (numbered) return numbered;
    const phrase = placePhrase(question);
    if (!phrase) continue;
    const districtName = /^Bezirk\s+(.+)$/iu.exec(phrase)?.[1];
    if (districtName) {
      const area = await district(districtName);
      if (area) return point(area.lat, area.lon, `Bezirk ${area.name} (Mittelpunkt)`, "DISTRICT");
      throw geoError(GEO_ERROR_CODES.REFERENCE_UNKNOWN, `Den Bezirk ${quoted(districtName)} kennt die Geo-Datenbank nicht.`);
    }
    const found = incidentByText(phrase, incidents) ?? await addressPoint(phrase, find);
    if (found) return found;
    const area = await findMunicipality(phrase);
    if (area) return point(area.center.lat, area.center.lon, `Gemeinde ${area.name} (Mittelpunkt)`, "MUNICIPALITY");
    throw geoError(GEO_ERROR_CODES.REFERENCE_UNKNOWN, `Den Ort ${quoted(phrase)} finde ich weder bei den Einsatzstellen noch in der Geo-Datenbank. Bitte Straße mit Hausnummer und Gemeinde, eine Einsatzstelle (z. B. E-6) oder Koordinaten angeben.`);
  }
  if (municipality?.center) return point(municipality.center.lat, municipality.center.lon, `Gemeinde ${municipality.name} (Mittelpunkt)`, "MUNICIPALITY");
  const center = await fallback();
  if (center?.source === "EINSATZSTELLEN") return point(center.lat, center.lon, "Mittelpunkt aller Einsatzstellen (in der Frage ist kein Ort angegeben)", "CENTER");
  if (center?.source === "BBOX") return point(center.lat, center.lon, "Mittelpunkt des Einsatzbereichs (in der Frage ist kein Ort angegeben)", "CENTER");
  throw geoError(GEO_ERROR_CODES.REFERENCE_UNKNOWN, "Bitte einen Bezugspunkt angeben, zum Beispiel eine Adresse, eine Einsatzstelle (E-6) oder eine Gemeinde.");
}
