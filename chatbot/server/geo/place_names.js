// Bezirks- und Gemeindenamen in Fragen erkennen: exakter Abgleich mit der Namensliste der Geo-Datenbank,
// bei Tippfehlern nur Vorschläge. Ein ähnlicher Name wird nie still eingesetzt, denn eine Liste für den falschen
// Bezirk wäre im Stab eine falsche Lageinformation.
import { GEO_ERROR_CODES, geoError } from "./geo_errors.js";

const MAX_SUGGESTIONS = 3;
// Wörter, die nach „Bezirk“ stehen können, aber kein Name sind (Verbpartikel, Präpositionen, Füllwörter, Verben).
const FUNCTION_WORDS = new Set(("auf an aus ein hin her mit vor zu ab durch nach um bitte gibt gesamt ganzen gesamte alle insgesamt " +
  "am bei bis das dem den der des die es fuer hat haben im in ist sind und oder ohne ueber unter von wie wo was welche " +
  "aktuell anzeigen auflisten auch bereits danke derzeit doch dort existieren finden hier jetzt liegen liegt mal nahe nennen " +
  "anzuzeigen aufzulisten aufzaehlen ausgeben befinden befindet betroffen betroffene betroffenen erfasst erfasste gelegen gelegene gelegenen " +
  "oeffentliche oeffentlichen registriert registrierte verfuegbar verfuegbare verfuegbaren " +
  "noch nur stehen suchen vorhanden vorhandene vorhandenen wird werden zeigen zur zum").split(" "));
// „jeder Bezirk“, „im Nachbarbezirk“ usw. meinen nicht den eigenen Bezirk.
const OTHER_DISTRICT_RE = /(?<!\p{L})(?:welch|jed|ander|benachbart|angrenzend|mehrer|kein|pro|je)\p{L}*\s+$/iu;

/** Kleinschreibung, Umlaute und ß ausgeschrieben, „St.“ als „Sankt“, Bindestriche als Leerzeichen. */
export function foldPlaceName(value) {
  return String(value ?? "").normalize("NFC").toLowerCase()
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/(^| )st(?= )/g, "$1sankt");
}
const withoutPrefix = (name) => String(name).replace(/^\s*bezirk\s+/i, "").trim();
export const districtLabel = (name) => "Bezirk " + withoutPrefix(name);

/** Bearbeitungsabstand mit Vertauschung benachbarter Buchstaben (Optimal String Alignment). */
export function editDistance(a, b) {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) rows[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
  }
  return rows[a.length][b.length];
}

/** Ähnliche Namen, ähnlichste zuerst, höchstens drei. Auch unvollständige Namen („Sankt Veit“) zählen. */
export function similarPlaceNames(input, names) {
  const wanted = foldPlaceName(input);
  if (wanted.length < 3) return [];
  const found = new Map();
  for (const name of names || []) {
    const label = withoutPrefix(name), folded = foldPlaceName(label);
    const distance = folded.startsWith(wanted + " ") ? 1 : editDistance(wanted, folded);
    if (distance <= (folded.length >= 6 ? 2 : 1) && !found.has(label)) found.set(label, distance);
  }
  return [...found].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0], "de")).slice(0, MAX_SUGGESTIONS).map(([label]) => label);
}
function suggestion(names) {
  if (!names.length) return "";
  const quoted = names.map((name) => `„${name}“`);
  return " Meinten Sie " + (quoted.length > 1 ? quoted.slice(0, -1).join(", ") + " oder " : "") + quoted.at(-1) + "?";
}
export const unknownDistrict = (name, names) => geoError(GEO_ERROR_CODES.DISTRICT_UNKNOWN,
  `Bezirk „${String(name).slice(0, 60)}“ nicht gefunden.` + suggestion(similarPlaceNames(name, names)));
export const unknownMunicipality = (name, names) => geoError(GEO_ERROR_CODES.MUNICIPALITY_UNKNOWN,
  `Gemeinde „${String(name).slice(0, 60)}“ nicht eindeutig gefunden.` + suggestion(similarPlaceNames(name, names)));

function exactDistrict(text, names) {
  const folded = foldPlaceName(text) + " ";
  let best = null;
  for (const name of names) {
    const own = foldPlaceName(withoutPrefix(name));
    if (own && folded.startsWith(own + " ") && own.length > (best?.length ?? 0)) best = { name, length: own.length };
  }
  if (!best) return null;
  // „Villach-Lnad“ darf nicht als „Villach“ gelten: Folgt mit Bindestrich ein weiterer Namensteil oder ähnelt die
  // längere Wortfolge einem längeren Bezirksnamen, ist der kurze Name nicht gemeint.
  const own = foldPlaceName(withoutPrefix(best.name)), words = folded.trim().split(" ");
  const longer = names.filter((name) => foldPlaceName(withoutPrefix(name)).startsWith(own + " "));
  for (let count = own.split(" ").length + 1; count <= words.length && !FUNCTION_WORDS.has(words[count - 1]); count++) {
    if (similarPlaceNames(words.slice(0, count).join(" "), longer).length) return null;
  }
  // Ende des Namens in der Schreibweise der Frage; „Villach-Land“ und „Villach Land“ gelten gleich.
  let end = 1;
  while (end < text.length && foldPlaceName(text.slice(0, end)) !== own) end++;
  return /^-\p{L}/u.test(text.slice(end)) ? null : best.name;
}

/**
 * Bezirksangabe einer einzelnen Frage.
 * @param {string} text
 * @param {string[]|null} names Bezirke der Geo-Datenbank; null: Liste nicht verfügbar
 * @param {(word:string)=>boolean} isCategory erstes Wort ist eine Objektart statt eines Namens („im Bezirk Krankenhäuser“)
 * @returns {null|{name:string}|{unknown:string}|{unnamed:"own"|"other"}} null: kein Bezirk genannt
 */
export function districtInText(text, names, isCategory = () => false) {
  let result = null;
  for (const match of String(text ?? "").matchAll(/(?<!\p{L})bezirk(?!\p{L})/giu)) {
    // Der Name steht unmittelbar danach; ein Satzzeichen trennt ihn ab („im Bezirk, bitte“).
    const rest = text.slice(match.index + match[0].length).match(/^\s*:?\s*[„“"'»]?((?:\p{L}|(?<=St)\.|[ -])+)/u)?.[1].trim() || "";
    const words = rest.split(/\s+/).filter(Boolean);
    const exact = names?.length ? exactDistrict(rest, names) : null;
    if (exact) return { name: exact };
    const unnamed = { unnamed: OTHER_DISTRICT_RE.test(text.slice(0, match.index)) ? "other" : "own" };
    const first = words[0] || "";
    // Eigennamen: Folgewörter gehören nur mit Großbuchstaben oder als Verbindungswort dazu.
    const phrase = rest.match(/^[\p{L}.-]+(?:\s+(?:an|am|im|der|den|\p{Lu}[\p{L}-]+))*/u)?.[0].trim() || "";
    if (!first || FUNCTION_WORDS.has(foldPlaceName(first)) || isCategory(first)) { result ??= unnamed; continue; }
    if (!names?.length) {
      if (/^\p{Lu}/u.test(first)) return { name: phrase };
      // Ein kleingeschriebenes Wort kann ein Name sein. Ohne Liste nachfragen, nie den eigenen Bezirk annehmen.
      result ??= { unnamed: "other" };
      continue;
    }
    // Längste ähnliche Wortfolge, sonst nur das erste Wort nennen.
    const parts = words.slice(0, 6);
    let unknown = null;
    for (let count = parts.length; count > 0 && !unknown; count--) {
      const part = parts.slice(0, count).join(" ");
      if (similarPlaceNames(part, names).length) unknown = part;
    }
    if (!result?.unknown) result = { unknown: unknown || first };
  }
  return result;
}

/** Eigener Bezirk aus den Einstellungen, geprüft gegen die Bezirksliste. */
export function resolveOwnDistrict(ownDistrict, names) {
  if (!ownDistrict) throw geoError(GEO_ERROR_CODES.DISTRICT_UNSPECIFIED, "Welcher Bezirk ist gemeint? Bitte den Namen angeben, z. B. „im Bezirk …“.");
  if (!names?.length) return ownDistrict;
  const found = names.find((name) => foldPlaceName(withoutPrefix(name)) === foldPlaceName(withoutPrefix(ownDistrict)));
  if (!found) throw geoError(GEO_ERROR_CODES.DISTRICT_UNKNOWN,
    `Der eigene Bezirk „${ownDistrict}“ aus den Einstellungen wurde in der Geo-Datenbank nicht gefunden.${suggestion(similarPlaceNames(ownDistrict, names))} Bitte im Adminpanel unter „KI-Kontextparameter“ prüfen.`);
  return found;
}
