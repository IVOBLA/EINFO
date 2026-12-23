// Welche Einsatzstellen meint „Welche Einsatzstellen in Musterdorf liegen in der Nähe einer Schule?“. Die Antwort geht ohne
// Sprachmodell hinaus. Deshalb wird jede Einschränkung angewendet, und ein unbekanntes Wort führt zur Rückfrage.
import { normalizeText } from "../../../server/utils/operationalQuestion.mjs";
import { GEO_ERROR_CODES, geoError } from "./geo_errors.js";
import { extractRadius } from "./geo_scope.js";
import { extractCategoryFromQuery } from "./object_kinds.js";

const PLAIN = new Set(`welche welcher welches welchen wie viele wieviele anzahl einsatz einsatze einsatzen einsatzstelle einsatzstellen gibt es
  liegen liegt sind ist befinden befindet sich in im der die das den dem des ein eine einer eines einem einen nahe umkreis umgebung radius von vom um bei
  beim zu zur zum an am bitte mir uns zeig zeige zeigen nenne liste alle unsere unserer aktuell derzeit gerade jetzt momentan noch entfernt luftlinie nachsten`.split(/\s+/));
const STATUS = [[/ (?:nicht (?:erledigt|abgeschlossen)|offen)(?:en|e)? /, "offen"], [/ (?:in bearbeitung|laufend(?:en|e)?) /, "In Bearbeitung"],
  [/ neu(?:en|e)? /, "Neu"], [/ (?:erledigt|abgeschlossen)(?:en|e)? /, "Erledigt"]];

/** @returns {{selected:object[], description:string}} ohne Statusangabe nur offene Einsatzstellen */
export function selectIncidents(question, incidents, areas = []) {
  const { raw } = extractRadius(question);
  let rest = ` ${normalizeText(raw ? question.replace(raw, " ") : question)} `;
  const take = pattern => { const found = pattern.test(rest); if (found) rest = rest.replace(pattern, " "); return found; };
  const named = values => [...new Set(values.filter(Boolean))].sort((a, b) => normalizeText(b).length - normalizeText(a).length)
    .filter(value => normalizeText(value) && take(new RegExp(` ${normalizeText(value)} `)));
  const status = STATUS.find(([pattern]) => take(pattern))?.[1] ?? "offen";
  const areaTitle = named(areas.map(a => a.title))[0], area = areas.find(a => a.title === areaTitle);
  // „Bezirk Feldkirchen“ ist nicht die Gemeinde Feldkirchen.
  const places = / bezirk/.test(rest) ? [] : named(incidents.map(i => i.place));
  const words = question.match(/[\p{L}\p{N}]+/gu) ?? [], wanted = extractCategoryFromQuery(question)?.categoryNorm;
  const known = new Set(words.filter(word => extractCategoryFromQuery(word)?.categoryNorm === wanted).map(normalizeText));
  const open = rest.split(" ").find(word => word && !PLAIN.has(word) && !known.has(word));
  if (open) throw geoError(GEO_ERROR_CODES.INCIDENT_FILTER_UNKNOWN,
    `Die Angabe „${(words.find(word => normalizeText(word) === open) ?? open).slice(0, 60)}“ kann ich bei dieser Frage nicht auswerten. Möglich sind eine Objektart, ein Umkreis sowie Ort, Abschnitt und Status der Einsatzstellen.`);
  const inPlace = i => places.some(place => ` ${normalizeText(`${i.place} ${i.address}`)} `.includes(` ${normalizeText(place)} `));
  return {
    selected: incidents.filter(i => (status === "offen" ? i.status !== "Erledigt" : i.status === status) && (!places.length || inPlace(i)) && (!area || i.area === area.id)),
    description: [status === "Erledigt" ? "erledigt" : status, places.length && "in " + places.join(" und "), area && "im " + area.title].filter(Boolean).join(", ")
  };
}
