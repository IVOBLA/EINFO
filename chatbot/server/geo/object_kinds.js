// Objektarten der Geo-Suche: deutsche Wörter → Kategorie der Sicht einfo.poi_src. Unbekannte Wörter werden benannt und nie
// durch eine Suche ohne Artfilter ersetzt, denn deren Treffer hätten mit der Frage nichts zu tun.
import { GEO_ERROR_CODES, geoError } from "./geo_errors.js";

// ============================================================
// CATEGORY_KEYWORDS: Deutsch -> category_norm Mapping
// ============================================================
const CATEGORY_KEYWORDS = {
  // Kritische Infrastruktur
  krankenhaus: "amenity:hospital", krankenhäuser: "amenity:hospital", krankenhaeuser: "amenity:hospital", spital: "amenity:hospital", klinik: "amenity:hospital",
  arzt: "amenity:doctors", ärzte: "amenity:doctors", aerzte: "amenity:doctors", hausarzt: "amenity:doctors", "ärztin": "amenity:doctors",
  zahnarzt: "amenity:dentist",
  apotheke: "amenity:pharmacy", pharmacy: "amenity:pharmacy",
  polizei: "amenity:police", polizeidienststelle: "amenity:police", polizeistation: "amenity:police", polizeiinspektion: "amenity:police",
  feuerwehr: "amenity:fire_station", feuerwehrhaus: "amenity:fire_station", feuerwehrhäuser: "amenity:fire_station", feuerwehrhaeuser: "amenity:fire_station", feuerwehrstation: "amenity:fire_station", feuerwache: "amenity:fire_station",
  tankstelle: "amenity:fuel",
  pflegeheim: "amenity:social_facility", altenheim: "amenity:social_facility",
  altenwohnheim: "amenity:social_facility", seniorenheim: "amenity:social_facility", seniorenwohnheim: "amenity:social_facility", pflegeeinrichtung: "amenity:social_facility",

  // Unterbringung / Evakuierung
  hotel: "tourism:hotel", pension: "tourism:guest_house", unterkunft: "tourism:hotel",
  notunterkunft: "amenity:shelter", notunterkünfte: "amenity:shelter", notunterkuenfte: "amenity:shelter", shelter: "amenity:shelter",
  gemeindezentrum: "amenity:community_centre", gemeindezentren: "amenity:community_centre", gemeindesaal: "amenity:community_centre",
  sporthalle: "leisure:sports_hall", turnhalle: "leisure:sports_hall",
  schule: "amenity:school", volksschule: "amenity:school",
  kindergarten: "amenity:kindergarten", kindergärten: "amenity:kindergarten", kindergaerten: "amenity:kindergarten", kita: "amenity:kindergarten",
  camping: "tourism:camp_site", campingplatz: "tourism:camp_site", campingplätze: "tourism:camp_site", campingplaetze: "tourism:camp_site",

  // Verpflegung
  restaurant: "amenity:restaurant", gasthof: "amenity:restaurant", gasthaus: "amenity:restaurant",
  supermarkt: "shop:supermarket", supermärkte: "shop:supermarket", supermaerkte: "shop:supermarket", lebensmittel: "shop:supermarket",
  "bäckerei": "shop:bakery", baeckerei: "shop:bakery", "bäcker": "shop:bakery",
  metzger: "shop:butcher", metzgerei: "shop:butcher", fleischer: "shop:butcher",
  kantine: "amenity:canteen", canteen: "amenity:canteen",

  // Sonstiges
  kirche: "amenity:place_of_worship",
  bank: "amenity:bank", bankfiliale: "amenity:bank", bankstelle: "amenity:bank",
  post: "amenity:post_office", postamt: "amenity:post_office", postämter: "amenity:post_office", postaemter: "amenity:post_office",
  "café": "amenity:cafe", cafe: "amenity:cafe", kaffeehaus: "amenity:cafe",
  parkplatz: "amenity:parking", parkplätze: "amenity:parking", parkplaetze: "amenity:parking",
  spielplatz: "leisure:playground",
  sportplatz: "leisure:pitch",
  friedhof: "amenity:grave_yard",
  rathaus: "amenity:townhall", gemeindeamt: "amenity:townhall",

  // Optionale Infrastruktur
  umspannwerk: "power:substation", trafostation: "power:substation",
  wasserwerk: "man_made:water_works",

  // Löschwasser und Versorgung
  hydrant: "emergency:fire_hydrant", "überflurhydrant": "emergency:fire_hydrant", ueberflurhydrant: "emergency:fire_hydrant", unterflurhydrant: "emergency:fire_hydrant",
  saugstelle: "emergency:suction_point", "löschwasserentnahme": "emergency:suction_point", loeschwasserentnahme: "emergency:suction_point",
  "löschwasserentnahmestelle": "emergency:suction_point", loeschwasserentnahmestelle: "emergency:suction_point",
  "löschteich": "emergency:fire_water_pond", loeschteich: "emergency:fire_water_pond",
  "löschwasserbehälter": "emergency:water_tank", loeschwasserbehaelter: "emergency:water_tank",
  "hochbehälter": "man_made:reservoir_covered", hochbehaelter: "man_made:reservoir_covered",
  wasserturm: "man_made:water_tower", "wassertürme": "man_made:water_tower", wassertuerme: "man_made:water_tower",
  pumpwerk: "man_made:pumping_station", "kläranlage": "man_made:wastewater_plant", klaeranlage: "man_made:wastewater_plant", kraftwerk: "power:plant",
  defibrillator: "emergency:defibrillator", defi: "emergency:defibrillator",
  sammelplatz: "emergency:assembly_point", "sammelplätze": "emergency:assembly_point", sammelplaetze: "emergency:assembly_point",
  sirene: "emergency:siren",
};

export function queryWords(query) {
  return new Set(query.toLowerCase().normalize("NFC").match(/[\p{L}\p{N}]+/gu) || []);
}

export function hasKeyword(words, keyword) {
  return ["", "e", "en", "n", "er", "ern", "s", "es", "in", "innen"].some(suffix => words.has(keyword + suffix));
}

export function extractCategoryFromQuery(query) {
  const words = queryWords(query);
  for (const [keyword, categoryNorm] of Object.entries(CATEGORY_KEYWORDS)) {
    // Match complete words and common German inflections, never substrings of place names.
    if (hasKeyword(words, keyword)) {
      return { keyword, categoryNorm };
    }
  }
  return null;
}

const FIRE_WATER = new Set(["emergency:fire_hydrant", "emergency:suction_point", "emergency:fire_water_pond", "emergency:water_tank"]);
export const FIRE_WATER_NOTE = "Quelle OpenStreetMap, möglicherweise unvollständig. Maßgeblich ist der örtliche Hydrantenplan.";
export const needsFireWaterNote = (categoryNorms) => (categoryNorms ?? []).some((norm) => FIRE_WATER.has(norm));

// Bezeichnung in Antworten, wenn die Frage selbst kein passendes Wort enthält (Lageanalyse).
const LABELS = { "amenity:hospital": "Krankenhaus", "amenity:social_facility": "Heim", "amenity:school": "Schule", "amenity:kindergarten": "Kindergarten",
  "amenity:fuel": "Tankstelle", "power:substation": "Umspannwerk", "man_made:water_works": "Wasserwerk" };
export const SENSITIVE_CATEGORY_NORMS = Object.keys(LABELS);
export const categoryLabel = (norm) => LABELS[norm] ?? norm;

const FILLER = "(?:der|die|das|den|dem|ein|eine|einen|einem|einer|mir|uns|bitte|alle|noch|weitere[nr]?|offenen?|aktiven?|laufenden?|öffentlichen?|n(?:ä|ae)chst\\p{L}*|nahe\\p{L}*|andere[nr]?)";
const ASKED_RE = new RegExp(`(?<!\\p{L})(?:welche[rsnm]?|wie\\s*viele?|anzahl|alle|sämtliche|liste|zeige?n?|nenne?n?|suche?n?|finde?n?|gibt\\s+es|wo\\s+(?:ist|sind|gibt\\s+es|liegt|liegen))\\s+(?:${FILLER}\\s+)*([\\p{L}-]+)`, "iu");
/** Wonach gefragt wird: das Hauptwort nach dem Fragewort („Wie viele Bewohner …“ → „Bewohner“), sonst null. */
export function askedNoun(question) {
  const noun = ASKED_RE.exec(question)?.[1] ?? null;
  return noun && !/^(?:im|in|am|an|auf|bei|zum|zur|von|vom|um|sind|ist|liegen|liegt|hat|haben)$/i.test(noun) ? noun : null;
}
/** Die Frage richtet sich auf Objekte einer bekannten Art, nicht nur auf etwas, das bei ihnen passiert. */
export function asksForCategory(question) {
  const noun = askedNoun(question);
  if (noun) return Boolean(extractCategoryFromQuery(noun));
  const wanted = /(?<!\p{L})gibt\s+es\s.*?(?<!\p{L})(?:eine?n?|irgendwo)\s+([\p{L}-]+)/iu.exec(question)?.[1];
  if (wanted) return Boolean(extractCategoryFromQuery(wanted));
  // „Krankenhäuser im Bezirk Feldkirchen“, „Tankstellen“: Die Objektart steht am Anfang.
  return Boolean(extractCategoryFromQuery((question.trim().match(/^[\p{L}-]+/u) ?? [""])[0]));
}
/** Fehler für die Umkreis- und Nächstensuche ohne bekannte Objektart. */
export function unknownObjectKind(question) {
  const noun = askedNoun(question);
  return geoError(GEO_ERROR_CODES.OBJECT_KIND_UNKNOWN, noun && /^\p{Lu}/u.test(noun) && !/^(?:Objekte?|Einrichtungen?|Orte?|Was)$/u.test(noun)
    ? `Die Objektart „${noun.slice(0, 60)}“ kennt die Geo-Suche nicht.`
    : "Bitte eine Objektart angeben, zum Beispiel Krankenhaus, Schule, Tankstelle oder Hydrant.");
}
