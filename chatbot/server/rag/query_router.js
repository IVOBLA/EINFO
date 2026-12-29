import {readRegionalContext} from "../regional_context.js";
// chatbot/server/rag/query_router.js
// Query-Router mit Intent Detection
// Leitet Anfragen an die passenden RAG-Systeme

import { getKnowledgeContextVector } from "./rag_vector.js";
import { getCurrentSession } from "./session_rag.js";
import { searchInRadius, geocodeAddress, findNearestLocations, findMunicipalityInQuery, loadedMunicipalityInQuery, getMunicipalityIndex, getGeoIndex, haversineDistance, formatDistance } from "./geo_search.js";
import { searchMemory } from "../memory_manager.js";
import { logDebug } from "../logger.js";
import { CONFIG, getTaskConfig, GEO_RAG_EXCLUDE_DOC_TYPES } from "../config.js";
import { detectContextualScope, detectExplicitScope, stripUnboundedGeoScope, shouldApplyGeoFence, resolveCenterPoint } from "./geo_scope.js";

// PostGIS-Integration (optional, Fallback auf JSONL wenn nicht verfügbar)
import { isPostgisAvailable, nearestPoi, poiNearPoints, listPoi, countBuildings, searchProviders, listByMunicipality, getGeoKeywords, getCriticalInfraCategoryNorms, refreshGeoKeywords, getDistrictNames, getMunicipalityNames, findAddress, catchmentAtPoint, catchmentOfWater, riverOutletPoint } from "../geo/postgis_geo.js";
import { detectMunicipalityScope, resolveMunicipalityScope, extractRadius, resolveFullGeoScope } from "../geo/geo_scope.js";
import { formatPoiContext, formatProviderContext, formatBuildingCountContext, formatGeoError, formatCatchmentContext } from "../geo/geo_context_formatter.js";
import { GEO_ERROR_CODES, geoError } from "../geo/geo_errors.js";
import { extractCategoryFromQuery, queryWords, hasKeyword, asksForCategory, askedNoun, needsFireWaterNote, FIRE_WATER_NOTE, unknownObjectKind } from "../geo/object_kinds.js";
import { resolveReference } from "../geo/reference_point.js";
import { mentionsOperationalObject } from "../../../server/utils/operationalQuestion.mjs";
import { selectIncidents } from "../geo/incident_filter.js";
import { districtInText, districtLabel, resolveOwnDistrict, unknownDistrict, unknownMunicipality } from "../geo/place_names.js";
import { getWeatherContext } from "../weather/weather_context.js"; // Wetter (GeoSphere) – eigenes Modul
import { getPegelContext } from "../pegel/pegel_context.js"; // Pegel (BMLUK/eHYD) – eigenes Modul

/**
 * Intent-Typen
 */
export const IntentTypes = {
  SEMANTIC: "semantic",              // Allgemeine semantische Suche
  GEO_RADIUS: "geo_radius",          // Radius-Suche um Punkt
  GEO_NEAREST: "geo_nearest",        // Nächste Locations
  GEO_NEAREST_POI: "geo_nearest_poi", // Nächste POI nach Kategorie (deterministisch)
  GEO_COUNT: "geo_count",            // Zähle Geo-Objekte (deterministisch)
  GEO_LIST: "geo_list",              // Liste Geo-Objekte (deterministisch)
  GEO_ADDRESS: "geo_address",        // Adresse suchen/geocoden
  GEO_PROVIDER_SEARCH: "geo_provider_search", // Provider/Ressourcen geo-Suche
  GEO_INCIDENT_POI: "geo_incident_poi", // Einsatzstellen in der Nähe von Einrichtungen (nur Lage-Chat)
  GEO_CATCHMENT: "geo_catchment",    // Einzugsgebiet an einem Punkt (deterministisch, INSPIRE)
  RESOURCE: "resource",              // Ressourcen-Suche
  RELATIONAL: "relational",          // Beziehungs-Abfrage
  SESSION: "session",                // Aktuelle Session-Daten
  HYBRID: "hybrid"                   // Kombinierte Suche
};

const DEFAULT_GEO_CONFIG = {
  bboxFilterEnabled: true,
  bboxFilterMode: "both",
  bboxFilterDocTypes: ["address", "poi", "building"],
  geoScope: "BBOX"
};

const GEO_FILTER_MODES = new Set(["request_only", "auto_municipality", "both"]);
const GEO_FILTER_DOC_TYPES = new Set(["address", "poi", "building"]);
const GEO_SCOPES = new Set(["BBOX", "GLOBAL"]);

// Geo-Quelle aus der Task-Config lesen (Default "db"): "db"=nur PostGIS,
// "rag"=nur RAG, "both"=beides.
async function resolveGeoSource(taskKey) {
  const v = (await getTaskConfig(taskKey)).geo?.geoSource;
  return (v === "db" || v === "rag" || v === "both") ? v : "db";
}

function normalizeGeoConfig(geo) {
  const bboxFilterEnabled = typeof geo?.bboxFilterEnabled === "boolean"
    ? geo.bboxFilterEnabled
    : DEFAULT_GEO_CONFIG.bboxFilterEnabled;
  const bboxFilterMode = GEO_FILTER_MODES.has(geo?.bboxFilterMode)
    ? geo.bboxFilterMode
    : DEFAULT_GEO_CONFIG.bboxFilterMode;
  const docTypes = Array.isArray(geo?.bboxFilterDocTypes)
    ? geo.bboxFilterDocTypes.filter((type) => GEO_FILTER_DOC_TYPES.has(type))
    : [];
  const geoScope = GEO_SCOPES.has(geo?.geoScope)
    ? geo.geoScope
    : DEFAULT_GEO_CONFIG.geoScope;
  return {
    bboxFilterEnabled,
    bboxFilterMode,
    bboxFilterDocTypes: docTypes.length ? docTypes : [...DEFAULT_GEO_CONFIG.bboxFilterDocTypes],
    geoScope
  };
}

function normalizeBbox(bbox) {
  if (!Array.isArray(bbox) || bbox.length !== 4) return null;
  const parsed = bbox.map((value) => Number(value));
  if (parsed.some((value) => Number.isNaN(value))) return null;
  return parsed;
}

async function resolveMunicipalityBbox(municipality) {
  if (!municipality) return null;
  const index = await getMunicipalityIndex();
  const lower = municipality.toLowerCase();
  const entry = index.find((item) => item.municipality?.toLowerCase() === lower);
  return normalizeBbox(entry?.bbox);
}

// Hardcoded fallback keywords (used when Config DB keywords are unavailable)
const CATCHMENT_RE = /(einzugsgebiet|oberlieger|unterlieger|entw(ä|ae)sserungsgebiet|oberliegend|unterliegend)/i;

const DEFAULT_GEO_KEYWORDS = [
  "adresse", "straße", "strasse", "plz", "postleitzahl",
  "ort", "gemeinde", "stadt",
  "nächste", "naechste", "nähe",
  "wieviele", "wie viele", "anzahl",
  "wo ist", "wo sind", "wo befindet", "wo liegt",
  "gibt es", "im umkreis", "im radius", "entfernung",
  "koordinaten", "standort",
  "gebäude", "gebaeude", "adressen",
  "einsatzgebiet", "einsatzraum", "lage",
  "schwerpunkt", "hotspot",
];

// "nächste Schicht", "nächster Schritt" oder "nächste Maßnahmen" sind Fachfragen. "nächste/r/s" zählt nur mit
// Ortsbezug als Ortssuche: POI-Kategorie, Adresse, Gemeinde oder ausdrückliches Ortswort.
const NEXT_RE = /(?<!\p{L})n(?:ä|ae)chste[rnsm]?(?!\p{L})/iu;
const PLACE_WORD_RE = /(?<!\p{L})(?:wo\s+(?:ist|sind|liegt|liegen|befindet|befinden)|n(?:ä|ae)he|nahe(?:gelegene[rnsm]?)?|umkreis|entfern\p{L}*|km|kilometer|adressen?|standorte?|koordinaten|gemeinde|ortschaft|bezirk)(?!\p{L})/iu;
const STREET_NAME_RE = /(?<!\p{L})\p{L}*(?:straße|strasse|gasse|weg|platz|allee)(?!\p{L})/iu;
const STREET_RE = /(?<!\p{L})\p{L}*(?:straße|strasse|gasse|weg|platz)\s+\d+/iu;
function hasPlaceReference(query) {
  return PLACE_WORD_RE.test(query) || STREET_RE.test(query) || Boolean(extractCategoryFromQuery(query) || loadedMunicipalityInQuery(query));
}

/**
 * Prüft ob eine Anfrage Geo-Kontext hat.
 * Keywords werden aus der Config-Datenbank geladen (Admin-wartbar) mit Fallback auf Defaults.
 */
export function hasGeoContext(query) {
  if (!query || typeof query !== "string") return false;
  const lower = query.toLowerCase();

  // Evaluate the current turn first; previous geographic history must not
  // turn a question about operational impacts into a static inventory.
  const current = query.split("\n")[0];
  if (OPERATIONAL_STATUS_RE.test(stripUnboundedGeoScope(current))) return false;
  if (CRITICAL_INFRA_RE.test(query)) return true;
  const intent = detectIntent(current);
  // „Wie viele …“ und „Anzahl“ allein sind kein Ortsbezug, erst eine Objektart oder ein Gebiet macht daraus eine Geo-Frage.
  if (intent.type === IntentTypes.GEO_COUNT ? Boolean(intent.params.categoryNorm || explicitCountDocType(current) || extractRadius(current).radiusM) : intent.type.startsWith("geo_")) return true;
  if (/\bbezirk\b/i.test(current)) return true;

  // Einzugsgebiete sind immer eine Geo-Frage (PostGIS), unabhängig von der Keyword-Konfiguration
  if (CATCHMENT_RE.test(query)) return true;
  if (extractCategoryFromQuery(query)) return true;

  // Geo-Indikator-Keywords: aus Config oder Fallback
  const keywords = getGeoKeywords() || DEFAULT_GEO_KEYWORDS;
  // "nächste" allein ist kein Ortsbezug (siehe hasPlaceReference)
  const ignoreNext = !hasPlaceReference(current);
  return keywords.some(kw => !(ignoreNext && /^n(?:ä|ae)chst/i.test(kw)) && !WEAK_KEYWORDS.has(kw.trim().toLowerCase()) && matchesKeyword(lower, kw));
}
// Wörter der Konfiguration, die auch in Fachfragen stehen („Wie ist die Lage?“). Allein machen sie keine Geo-Frage.
const WEAK_KEYWORDS = new Set(["anzahl", "wieviele", "wie viele", "gibt es", "lage"]);
// Nur ganze Wörter mit deutschen Endungen („ort“ steckt sonst in „sofort“), Straßenwörter auch am Wortende („Hauptstraße“).
const keywordPatterns = new Map();
function matchesKeyword(text, keyword) {
  const kw = keyword.trim().toLowerCase();
  if (!kw) return false;
  if (!keywordPatterns.has(kw)) {
    const street = /^(?:straße|strasse|gasse|weg|platz)$/.test(kw);
    keywordPatterns.set(kw, new RegExp(`${street ? "" : "(?<![\\p{L}\\p{N}])"}${kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}(?:e|en|n|er|ern|em|s|es)?(?![\\p{L}\\p{N}])`, "u"));
  }
  return keywordPatterns.get(kw).test(text);
}

const SPATIAL_RE = /(?<!\p{L})(?:umkreis|radius|n(?:ä|ae)he|nahe\p{L}*|n(?:ä|ae)chstgelegen\p{L}*|entfern\p{L}*|luftlinie|umgebung)(?!\p{L})/iu;
const COORDINATE_RE = /\d{1,2}\.\d+\s*[,;]\s*\d{1,2}\.\d+/;
const ADDRESS_QUESTION_RE = /(?<!\p{L})(?:wo\s+(?:ist|liegt|befindet\s+sich)|adresse\s+(?:von|für)|koordinaten\s+(?:von|für)|finden?)\s+/iu;
/**
 * Geht die Frage im Lage-Chat an die Geo-Datenbank? Strenger als hasGeoContext, weil Geo-Ergebnisse direkt angezeigt werden
 * und die Einsatzdaten dann nicht gefragt werden: „Wie viele Bewohner müssen aus dem Pflegeheim?“ sucht keine Pflegeheime.
 * @param {string|string[]} questions aktuelle Frage zuerst, danach frühere Fragen einer Folgefrage
 */
export function isGeoQuestion(questions) {
  for (const question of [questions].flat()) {
    if (typeof question !== "string" || !question.trim()) continue;
    const spatial = SPATIAL_RE.test(question) || COORDINATE_RE.test(question), nearest = NEXT_RE.test(question);
    const category = extractCategoryFromQuery(question);
    // Fragen zu Einsatzstellen, Meldungen, Aufgaben und Einheiten beantwortet ESAS, außer sie fragen nach dem Umkreis.
    if (mentionsOperationalObject(question) && !((spatial || nearest) && (category || extractRadius(question).radiusM))) return false;
    if (OPERATIONAL_STATUS_RE.test(stripUnboundedGeoScope(question))) return false;
    if (CRITICAL_INFRA_RE.test(question) || CATCHMENT_RE.test(question) || COORDINATE_RE.test(question)) return true;
    if (spatial || (nearest && (category || /(?<!\p{L})wo(?!\p{L})/iu.test(question)))) return true;
    if (category && asksForCategory(question)) return true;
    if (explicitCountDocType(question) && /(?:wie\s*viele|anzahl)/i.test(question)) return true;
    if (ADDRESS_QUESTION_RE.test(question) && STREET_NAME_RE.test(question)) return true;
    if (detectIntent(question).type === IntentTypes.GEO_PROVIDER_SEARCH && /(?<!\p{L})(?:wer\s+hat|wo|welche[rn]?|firmen?|vermiet\p{L}*|verleih\p{L}*)(?!\p{L})/iu.test(question) && !/(?<!\p{L})(?:unser|mein)\p{L}*/iu.test(question)) return true;
    // Eigene Schlüsselwörter aus dem Adminpanel („Geo-Keywords“) gelten auch hier, die mitgelieferten sind zu allgemein.
    if ((getGeoKeywords() ?? []).some(kw => !DEFAULT_GEO_KEYWORDS.includes(kw.trim().toLowerCase()) && matchesKeyword(question.toLowerCase(), kw))) return true;
    // Nur bei Folgefragen ohne eigenen Inhalt („Seite 2“, „und im Bezirk Musterbezirk?“) entscheidet die Frage davor.
  }
  return false;
}

/** Absicht im Lage-Chat: wie detectContextualIntent, zusätzlich „Welche Einsatzstellen liegen in der Nähe eines Krankenhauses?“. */
export function detectChatIntent(query, questions = [query]) {
  const current = questions[0] ?? query, noun = askedNoun(current), category = extractCategoryFromQuery(current);
  if (category && noun && /^eins(?:a|ä)tz(?:e|en|stellen?)?$/iu.test(noun) && (SPATIAL_RE.test(current) || extractRadius(current).radiusM))
    return { type: IntentTypes.GEO_INCIDENT_POI, params: { categoryNorm: category.categoryNorm, keyword: noun, query: current }, confidence: 0.95, pattern: "geo_incident_poi" };
  const intent = detectContextualIntent(query, questions);
  // „Wo sind Sammelplätze?“
  return intent.type === IntentTypes.SEMANTIC && category && asksForCategory(current)
    ? { type: IntentTypes.GEO_LIST, params: { categoryNorm: category.categoryNorm, query: query.toLowerCase() }, confidence: 0.85, pattern: "geo_list_wo" } : intent;
}

function bboxCenter(bbox) {
  if (!Array.isArray(bbox) || bbox.length !== 4) return null;
  return {
    lat: (bbox[1] + bbox[3]) / 2,
    lon: (bbox[0] + bbox[2]) / 2
  };
}

async function resolveBboxCandidate(query, context, taskGeo) {
  if (!taskGeo?.bboxFilterEnabled) return null;
  // geoScope=GLOBAL -> kein BBox-Filter
  if (taskGeo?.geoScope === "GLOBAL") return null;

  let bboxCandidate = null;
  const mode = taskGeo.bboxFilterMode;

  if ((mode === "request_only" || mode === "both") && context?.bbox) {
    bboxCandidate = normalizeBbox(context.bbox);
  }

  if (!bboxCandidate && (mode === "auto_municipality" || mode === "both")) {
    if (context?.municipality) {
      bboxCandidate = await resolveMunicipalityBbox(context.municipality);
    }
    if (!bboxCandidate) {
      const municipalityMatch = await findMunicipalityInQuery(query);
      bboxCandidate = normalizeBbox(municipalityMatch?.bbox);
    }
  }

  return bboxCandidate;
}

/**
 * Erkennt den Intent einer Anfrage
 * @param {string} query - Die Suchanfrage
 * @returns {object} - { type, params, confidence }
 */
const OPERATIONAL_STATUS_RE = /\b(?:beeinträchtig\p{L}*|(?:ein|einge)schränk\p{L}*|ausf(?:all|älle|allen|ällen)|beschädig\p{L}*|gesperr\p{L}*|betroffen\p{L}*)\b/iu;
const CRITICAL_INFRA_RE = /kritisch(?:e|en|er|es|em)\s+infrastruktur/i;
function criticalInfrastructureNorms() {
  const defaults = [
    "amenity:hospital", "amenity:fire_station", "amenity:police",
    "amenity:pharmacy", "power:substation", "man_made:water_works",
  ];
  const categoryNorms = getCriticalInfraCategoryNorms();
  if (Array.isArray(categoryNorms) && categoryNorms.length) return categoryNorms;
  logDebug("QueryRouter: criticalInfraCategoryNorms leer/fehlend, verwende Defaults", { defaults });
  return defaults;
}

function explicitCountDocType(query) {
  return /gebäude|gebaeude|building/i.test(query) ? "building" : /adresse[n]?/i.test(query) ? "address" : null;
}

export function detectIntent(query) {
  const lowerQuery = query.toLowerCase().trim();
  if (OPERATIONAL_STATUS_RE.test(stripUnboundedGeoScope(query))) return { type: IntentTypes.SESSION, params: { query: lowerQuery }, confidence: 0.9, pattern: "operational_impact" };

  // ============================================================
  // Geo-Intent: Radius-Suche
  // ============================================================
  const radiusPatterns = [
    /im umkreis von (\d+(?:\.\d+)?)\s*(km|m|meter|kilometer)/i,
    /im radius von (\d+(?:\.\d+)?)\s*(km|m|meter|kilometer)/i,
    /(\d+(?:\.\d+)?)\s*(km|m|meter|kilometer)\s*(?:um|von|entfernt)/i
  ];

  for (const pattern of radiusPatterns) {
    const match = query.match(pattern);
    if (match) {
      if (/(wieviele|wie\s*viele|anzahl)/i.test(query)) break; // an explicit count wins over its radius filter
      let radius = parseFloat(match[1]);
      const unit = match[2].toLowerCase();
      if (unit === "m" || unit === "meter") {
        radius = radius / 1000; // Konvertiere zu km
      }
      return {
        type: IntentTypes.GEO_RADIUS,
        params: { radius },
        confidence: 0.9,
        pattern: pattern.source
      };
    }
  }

  // ============================================================
  // Geo-Intent: Kritische Infrastruktur → GEO_LIST / GEO_COUNT (multi-category)
  // ============================================================
  if (CRITICAL_INFRA_RE.test(query)) {
    const categoryNorms = criticalInfrastructureNorms();
    const isCount = /(wieviele|wie\s*viele|anzahl)/i.test(query);
    return {
      type: isCount ? IntentTypes.GEO_COUNT : IntentTypes.GEO_LIST,
      params: {
        categoryNorm: null,
        categoryNorms,
        ...(isCount ? { docTypeFilter: "poi" } : {}),
        query: lowerQuery,
        isCriticalInfra: true,
      },
      confidence: 0.95,
      pattern: "critical_infrastructure",
    };
  }

  // ============================================================
  // Geo-Intent: Deterministisch - GEO_CATCHMENT (Einzugsgebiet)
  // Muss VOR GEO_COUNT stehen ("wie viele km² hat das Einzugsgebiet ...")
  // ============================================================
  if (CATCHMENT_RE.test(query)) {
    return {
      type: IntentTypes.GEO_CATCHMENT,
      params: { query: lowerQuery },
      confidence: 0.95,
      pattern: "geo_catchment"
    };
  }

  // ============================================================
  // Geo-Intent: Deterministisch - GEO_COUNT
  // ============================================================
  if (/(wieviele|wie\s*viele|anzahl)/i.test(query)) {
    const catMatch = extractCategoryFromQuery(query);
    const docTypeFilter = explicitCountDocType(query) || (catMatch ? "poi" : null);
    return {
      type: IntentTypes.GEO_COUNT,
      params: {
        categoryNorm: catMatch?.categoryNorm || null,
        docTypeFilter: docTypeFilter || "poi",
        query: lowerQuery
      },
      confidence: 0.9,
      pattern: "geo_count"
    };
  }

  // ============================================================
  // Geo-Intent: Deterministisch - GEO_LIST
  // ============================================================
  if (/(alle|liste|sämtliche|saemtliche)/i.test(query)) {
    const catMatch = extractCategoryFromQuery(query);
    if (catMatch) {
      return {
        type: IntentTypes.GEO_LIST,
        params: { categoryNorm: catMatch.categoryNorm, query: lowerQuery },
        confidence: 0.88,
        pattern: "geo_list_alle"
      };
    }
  }

  // ============================================================
  // Geo-Intent: Nächste Location (mit Kategorie -> GEO_NEAREST_POI)
  // ============================================================
  const nearestPatterns = [
    ...(hasPlaceReference(query) ? [/(?<!\p{L})n(?:ä|ae)chste[rnsm]?\s+(.+)/iu] : []),
    /in der n(?:ä|ae)he von\s+(.+)/i,
    /(?<!\p{L})nahe(?:gelegene[rnsm]?)?\s+(.+)/iu
  ];

  for (const pattern of nearestPatterns) {
    const match = query.match(pattern);
    if (match) {
      const catMatch = extractCategoryFromQuery(query);
      if (catMatch) {
        return {
          type: IntentTypes.GEO_NEAREST_POI,
          params: { searchFor: match[1].trim(), categoryNorm: catMatch.categoryNorm },
          confidence: 0.92,
          pattern: "geo_nearest_poi"
        };
      }
      return {
        type: IntentTypes.GEO_NEAREST,
        params: { searchFor: match[1].trim() },
        confidence: 0.85,
        pattern: pattern.source
      };
    }
  }

  // ============================================================
  // Geo-Intent: Koordinaten im Query
  // ============================================================
  const coordPattern = /(\d{1,2}\.\d+)\s*[,;]\s*(\d{1,2}\.\d+)/;
  const coordMatch = query.match(coordPattern);
  if (coordMatch) {
    const lat = parseFloat(coordMatch[1]);
    const lon = parseFloat(coordMatch[2]);
    // Prüfe ob plausible Koordinaten (Österreich-Bereich)
    if (lat >= 46 && lat <= 49 && lon >= 9 && lon <= 18) {
      return {
        type: IntentTypes.GEO_RADIUS,
        params: { lat, lon, radius: 1 }, // Default 1km
        confidence: 0.95,
        pattern: "coordinates"
      };
    }
  }

  // ============================================================
  // Geo-Intent: Adresssuche
  // ============================================================
  const addressPatterns = [
    /wo (?:ist|liegt|befindet sich)\s+(.+)/i,
    /adresse (?:von|für)\s+(.+)/i,
    /koordinaten (?:von|für)\s+(.+)/i,
    /finde[n]?\s+(.+straße|.+weg|.+gasse|.+platz)/i
  ];

  for (const pattern of addressPatterns) {
    const match = query.match(pattern);
    if (match) {
      return {
        type: IntentTypes.GEO_ADDRESS,
        params: { address: match[1].trim() },
        confidence: 0.8,
        pattern: pattern.source
      };
    }
  }

  // ============================================================
  // Geo-Intent: Provider/Ressourcen-Suche (Bagger, Baufirma, Bus etc.)
  // ============================================================
  const providerKeywords = [
    "bagger", "baufirma", "tiefbau", "erdbau", "transporte",
    "bus", "reisebus", "busunternehmen", "fuhrpark",
    "lkw", "kran", "radlader", "aggregate",
    "abbruch", "abbruchfirma", "transporter",
  ];
  // As with category keywords, match words rather than arbitrary fragments.
  // Otherwise "Krankenhäuser" is misrouted as a search for a Kran.
  const providerWords = queryWords(query);
  const providerAliases = {
    krane: "kran", kräne: "kran", kraene: "kran", autokran: "kran", autokräne: "kran", autokraene: "kran", mobilkran: "kran", mobilkräne: "kran", mobilkraene: "kran",
    minibagger: "bagger", radbagger: "bagger", kettenbagger: "bagger", baggerfirma: "bagger",
    baufirmen: "baufirma", bauunternehmen: "baufirma",
    busse: "bus", reisebusse: "reisebus", transportunternehmen: "transporte",
    notstromaggregat: "aggregate", stromaggregat: "aggregate", abbruchunternehmen: "abbruchfirma",
  };
  const providerMatch = Object.entries(providerAliases).find(([alias]) => hasKeyword(providerWords, alias))?.[1]
    ?? providerKeywords.find(kw => hasKeyword(providerWords, kw));
  if (providerMatch) {
    return {
      type: IntentTypes.GEO_PROVIDER_SEARCH,
      params: { searchTerm: providerMatch, query: lowerQuery },
      confidence: 0.88,
      pattern: "geo_provider_search"
    };
  }

  // ============================================================
  // Ressourcen-Intent (Fallback — ohne Geo)
  // ============================================================
  const resourcePatterns = [
    /wer hat (?:einen? |ein )?(.+)/i,
    /ressource[n]?\s+(?:für|zum|zur)/i,
    /verfügbar[e]?\s+(.+)/i,
    /einsatzbereit[e]?\s+(.+)/i
  ];

  for (const pattern of resourcePatterns) {
    if (pattern.test(query)) {
      return {
        type: IntentTypes.RESOURCE,
        params: { query: lowerQuery },
        confidence: 0.75,
        pattern: pattern.source
      };
    }
  }

  // ============================================================
  // Beziehungs-Intent (Relational)
  // ============================================================
  const relationalPatterns = [
    /welche .+ sind .+ zugewiesen/i,
    /wer arbeitet an/i,
    /status von (?:einsatz|incident)/i,
    /einsatz #?(\d+)/i,
    /incident #?(\d+)/i,
    /aufgaben (?:von|für)\s+(.+)/i
  ];

  for (const pattern of relationalPatterns) {
    const match = query.match(pattern);
    if (match) {
      return {
        type: IntentTypes.RELATIONAL,
        params: { query: lowerQuery, match: match[1] },
        confidence: 0.8,
        pattern: pattern.source
      };
    }
  }

  // ============================================================
  // Session-Intent (aktuelle Einsatzdaten)
  // ============================================================
  const sessionPatterns = [
    /aktuelle[rns]?\s+(lage|situation|status)/i,
    /was (?:ist|war) (?:gerade|zuletzt)/i,
    /letzte[rns]?\s+(meldung|nachricht|update)/i,
    /offene[rns]?\s+(aufgaben|einsätze|incidents)/i
  ];

  for (const pattern of sessionPatterns) {
    if (pattern.test(query)) {
      return {
        type: IntentTypes.SESSION,
        params: { query: lowerQuery },
        confidence: 0.7,
        pattern: pattern.source
      };
    }
  }

  // ============================================================
  // Geo-Intent: "Gibt es in ... ein Restaurant" -> GEO_LIST
  // ============================================================
  if (/gibt es/i.test(query)) {
    const catMatch = extractCategoryFromQuery(query);
    if (catMatch) {
      return {
        type: IntentTypes.GEO_LIST,
        params: { categoryNorm: catMatch.categoryNorm, query: lowerQuery },
        confidence: 0.82,
        pattern: "geo_list_gibt_es"
      };
    }
  }

  // ============================================================
  // A named POI category plus an explicit geographic area is an inventory
  // request even without an imperative such as "Liste".
  const scopedCategory = extractCategoryFromQuery(query);
  if (scopedCategory && (/\b(?:bezirk|gemeinde|stadt|einsatzbereich|einsatzgebiet|einsatzraum|welche|weitere)\b/i.test(query) || detectMunicipalityScope(query).municipalityName || query.trim().split(/\s+/).length === 1)) {
    return { type: IntentTypes.GEO_LIST, params: { categoryNorm: scopedCategory.categoryNorm, query: lowerQuery }, confidence: 0.88, pattern: "geo_list_area" };
  }

  // Default: Semantische Suche
  // ============================================================
  return {
    type: IntentTypes.SEMANTIC,
    params: { query: lowerQuery },
    confidence: 0.5,
    pattern: "default"
  };
}

// Keep the newest explicit intent/category. Older user questions may fill
// missing parameters but must not replace the current request.
export function detectContextualIntent(query, questions = [query]) {
  const turns = questions.length ? questions : [query];
  const current = detectIntent(turns[0]);
  if (turns.length === 1) return current;
  const previous = turns.slice(1).map(detectIntent);
  const recentCategory = turns.map(extractCategoryFromQuery).find(Boolean)?.categoryNorm ?? null;
  const currentCategory = extractCategoryFromQuery(turns[0])?.categoryNorm ?? null;
  const recentPoiReference = turns.map(turn => {
    if (CRITICAL_INFRA_RE.test(turn)) return { categoryNorm: null, categoryNorms: criticalInfrastructureNorms(), isCriticalInfra: true };
    const categoryNorm = extractCategoryFromQuery(turn)?.categoryNorm;
    return categoryNorm ? { categoryNorm } : null;
  }).find(Boolean);
  let intent = current;
  if (intent.type === IntentTypes.SEMANTIC) {
    // A category-only elliptical follow-up inherits a compatible operation
    // (e.g. list/count); otherwise list the newly named POI category.
    const inherited = previous.find(item => item.type !== IntentTypes.SEMANTIC);
    if (recentPoiReference && /\b(?:alle|liste|sämtliche|saemtliche)\b/i.test(turns[0])) {
      intent = { type: IntentTypes.GEO_LIST, confidence: 0.88, pattern: "contextual_list", params: recentPoiReference };
    } else if (currentCategory && ![IntentTypes.GEO_LIST, IntentTypes.GEO_COUNT, IntentTypes.GEO_NEAREST_POI,
      IntentTypes.GEO_NEAREST, IntentTypes.GEO_RADIUS].includes(inherited?.type)) {
      intent = { type: IntentTypes.GEO_LIST, confidence: 0.82, pattern: "contextual_category", params: {} };
    } else if (inherited) {
      intent = inherited;
    }
  }
  const params = { ...intent.params };
  if ("query" in params || intent.type === IntentTypes.GEO_LIST) params.query = query.toLowerCase();
  if ([IntentTypes.GEO_LIST, IntentTypes.GEO_COUNT, IntentTypes.GEO_NEAREST_POI,
    IntentTypes.GEO_NEAREST, IntentTypes.GEO_RADIUS].includes(intent.type)) {
    const countReference = intent.type === IntentTypes.GEO_COUNT
      ? turns.map(turn => {
        if (CRITICAL_INFRA_RE.test(turn)) return { documentType: "poi", categoryNorms: criticalInfrastructureNorms(), isCriticalInfra: true };
        const documentType = explicitCountDocType(turn);
        if (documentType) return { documentType };
        const categoryNorm = extractCategoryFromQuery(turn)?.categoryNorm;
        return categoryNorm ? { documentType: "poi", categoryNorm } : null;
      }).find(Boolean)
      : null;
    if (countReference) {
      params.categoryNorm = countReference.categoryNorm || null;
      params.docTypeFilter = countReference.documentType;
      delete params.categoryNorms;
      delete params.isCriticalInfra;
      if (countReference.categoryNorms) {
        params.categoryNorms = countReference.categoryNorms;
        params.isCriticalInfra = countReference.isCriticalInfra;
      }
    } else if (intent.type === IntentTypes.GEO_LIST && recentPoiReference) {
      delete params.categoryNorms;
      delete params.isCriticalInfra;
      Object.assign(params, recentPoiReference);
    } else if (recentCategory && (!params.isCriticalInfra || currentCategory)) {
      params.categoryNorm = recentCategory;
      if (currentCategory && params.isCriticalInfra) {
        delete params.categoryNorms;
        delete params.isCriticalInfra;
      }
      if (intent.type === IntentTypes.GEO_COUNT) params.docTypeFilter = "poi";
      if (intent.type === IntentTypes.GEO_NEAREST) intent = { ...intent, type: IntentTypes.GEO_NEAREST_POI };
    }
  }
  if (intent.type === IntentTypes.GEO_COUNT) {
    // The newest explicit radius/scope wins even when the operation changes.
    params.radiusM = null;
    for (const turn of turns) {
      const radius = extractRadius(turn).radiusM;
      if (radius) { params.radiusM = radius; params.radiusQuery = turn; break; }
      const radiusIntent = detectIntent(turn);
      if (radiusIntent.type === IntentTypes.GEO_RADIUS && radiusIntent.params.lat && radiusIntent.params.lon) {
        params.radiusM = radiusIntent.params.radius * 1000;
        params.radiusQuery = turn;
        break;
      }
      if (detectExplicitScope(turn).mode !== "AUTO") break;
    }
  }
  return { ...intent, params };
}

/**
 * Bezirksangabe der neuesten Frage, die ein Gebiet nennt (Rückgabe siehe districtInText).
 * @param {string[]} questions neueste zuerst
 * @param {string[]|null} districts Bezirke der Geo-Datenbank, null wenn nicht verfügbar
 */
export function resolveDistrictReference(questions, districts = null) {
  for (const turn of questions) {
    const reference = districtInText(turn, districts, (text) => CRITICAL_INFRA_RE.test(text) || /^kritische/i.test(text) || Boolean(extractCategoryFromQuery(text)));
    if (reference) return reference;
    if (detectExplicitScope(turn).mode !== "AUTO" || /\bgemeinde\s+\p{L}/iu.test(turn) || detectMunicipalityScope(turn).municipalityName) return null;
  }
  return null;
}
/** Name des genannten Bezirks oder null. */
export function resolveContextualDistrict(questions, districts = null) {
  return resolveDistrictReference(questions, districts)?.name ?? null;
}

export function resolveContextualMunicipality(questions) {
  for (const turn of questions) {
    if (/\bbezirk\b/i.test(turn) || detectExplicitScope(turn).mode !== "AUTO") return null;
    const { municipalityName } = detectMunicipalityScope(turn);
    if (municipalityName) return municipalityName;
  }
  return null;
}

// Isolierte Abfrage (context.isolated) für den KI-Modellbenchmark: gleiche Absichtserkennung, Suche,
// Formatierung und Grenzen wie im Betrieb, aber ohne Einsatzdaten. Sitzung, Einsatz-Memory, Wetter, Pegel,
// Einsatzstellen und die echte Geodatenbank werden nicht gelesen. Der Aufrufer übergibt
//   taskConfig  bestätigte Aufgaben-Konfiguration (statt Config-Datenbank)
//   geo         { listPoi, nearestPoi, findMunicipality } mit fiktivem Bestand
//   knowledge   Optionen für die Wissenssuche (strict, onChunks, embedding)
const isolatedUnsupported = (type) => Object.assign(new Error(`Isolierte Abfrage unterstützt ${type} nicht`), { code: "ISOLATED_QUERY_UNSUPPORTED" });
const ISOLATED_GEO_TYPES = new Set(["geo_list", "geo_count", "geo_nearest", "geo_nearest_poi"]);

/**
 * Routet eine Anfrage basierend auf dem erkannten Intent
 * @param {string} query - Die Suchanfrage
 * @param {object} context - Zusätzlicher Kontext
 * @returns {object} - { intent, results, context }
 */
export async function routeQuery(query, context = {}) {
  const isolated = context.isolated || null;
  if (!isolated) await refreshGeoKeywords();
  // Gemeindenamen für "nächste ..." bereitstellen (einmaliges Laden, danach gecacht)
  if (!isolated && NEXT_RE.test(query)) await getMunicipalityIndex().catch(() => []);
  const chat = context.operationalChat === true;
  const intent = (chat ? detectChatIntent : detectContextualIntent)(query, context.scopeQuestions || [query]);
  const taskKey = context?.taskType || "chat";
  const rawGeo = (isolated ? isolated.taskConfig : await getTaskConfig(taskKey)).geo;
  if (isolated && intent.type.startsWith("geo_") && !ISOLATED_GEO_TYPES.has(intent.type)) throw isolatedUnsupported(intent.type);
  const taskGeo = normalizeGeoConfig(rawGeo);
  const geoSource = rawGeo.geoSource;

  // Geo-Fence-Entscheidung über zentrale Logik
  const explicitScope = detectContextualScope(context.scopeQuestions || [query]);
  const geoFenceActive = shouldApplyGeoFence({
    question: query,
    intent: intent.type,
    hasGeoContext: hasGeoContext(query),
    explicitScope,
  });

  // PostGIS-Verfügbarkeit prüfen (gecacht)
  const postgisReady = isolated ? true : await isPostgisAvailable();

  // Municipality-Scope erkennen (für PostGIS-Gemeindegrenzen)
  let municipalityScope = null;
  const poiQuery = [IntentTypes.GEO_LIST, IntentTypes.GEO_COUNT].includes(intent.type);
  const questions = context.scopeQuestions || [query];
  let districtName = null, ownDistrict = false;
  if (poiQuery && resolveDistrictReference(questions)) {
    if (!postgisReady) throw geoError(GEO_ERROR_CODES.DATABASE_UNAVAILABLE, "Geo-Datenbank für Bezirksabfrage nicht verfügbar");
    const districts = isolated ? await isolated.geo.listDistricts?.() ?? null : await getDistrictNames();
    const reference = resolveDistrictReference(questions, districts);
    if (reference?.unknown) throw unknownDistrict(reference.unknown, districts);
    ownDistrict = !reference?.name;
    // „im Bezirk“ ohne Namen meint den eigenen Bezirk, „in jedem Bezirk“ nicht.
    districtName = reference?.name ?? resolveOwnDistrict(reference?.unnamed === "own" ? (isolated ? isolated.geo.ownDistrict : CONFIG.ownDistrict) : "", districts);
  }
  const districtPoi = Boolean(districtName);
  if (postgisReady && !districtPoi) {
    const municipalityName = resolveContextualMunicipality(context.scopeQuestions || [query]);
    if (municipalityName) {
      municipalityScope = isolated ? await isolated.geo.findMunicipality(municipalityName) : await resolveMunicipalityScope(municipalityName);
      if (!municipalityScope && [IntentTypes.GEO_LIST, IntentTypes.GEO_COUNT].includes(intent.type) && /\b(?:gemeinde|stadtgemeinde|marktgemeinde)\s+/i.test(query)) {
        throw unknownMunicipality(municipalityName, isolated ? await isolated.geo.listMunicipalities?.() : await getMunicipalityNames());
      }
    }
  }

  // Nur BBox auflösen wenn Geo-Fence aktiv
  let bboxFilter = { applyBbox: false };
  if (geoFenceActive && taskGeo.bboxFilterEnabled) {
    // Wenn Municipality-Scope erkannt: deren BBox verwenden
    if (municipalityScope) {
      bboxFilter = {
        bbox: municipalityScope.bbox,
        applyBbox: true,
        docTypes: taskGeo.bboxFilterDocTypes,
      };
    } else {
      const bboxCandidate = await resolveBboxCandidate(query, context, taskGeo);
      if (bboxCandidate) {
        bboxFilter = {
          bbox: bboxCandidate,
          applyBbox: true,
          docTypes: taskGeo.bboxFilterDocTypes,
        };
      } else if (taskGeo.bboxFilterMode === "auto_municipality" || taskGeo.bboxFilterMode === "both") {
        logDebug("QueryRouter: BBOX filter enabled but no bbox resolved; falling back to unbounded retrieval", {
          bboxFilterMode: taskGeo.bboxFilterMode,
          query: query.slice(0, 80)
        });
      }
    }
  }

  // Lage-Chat: Jede Entfernung hat einen genannten Ausgangspunkt. Ein nicht gefundener Ort führt zur Rückfrage, nie zu
  // einer Liste vom Mittelpunkt aller Einsatzstellen aus. Gebietsgrenzen schneiden die Suche dann nicht mehr ab.
  let reference = null;
  if (chat && postgisReady && needsReference(intent, questions)) {
    reference = await resolveReference({ questions, incidents: context.incidents, municipality: municipalityScope, findMunicipality: resolveMunicipalityScope,
      fallback: () => resolveCenterPoint({ scenarioConfig: context?.scenarioConfig, requestBbox: context?.bbox || null,
        einsatzboardData: { points: (context.incidents ?? []).filter(i => i.lat != null && i.lon != null) } }) });
    municipalityScope = null;
    bboxFilter = { applyBbox: false };
  }

  // Center-Point für Distanzberechnung auflösen
  const centerPoint = reference ? { lat: reference.lat, lon: reference.lon, source: reference.source } : municipalityScope?.center
    ? { ...municipalityScope.center, source: "MUNICIPALITY" }
    : await resolveCenterPoint({
        scenarioConfig: context?.scenarioConfig,
        ...(isolated ? { einsatzboardData: { points: [] } } : {}),
        requestBbox: bboxFilter.applyBbox ? bboxFilter.bbox : (context?.bbox || null),
      });

  logDebug("QueryRouter: Intent erkannt", {
    query: query.slice(0, 50),
    type: intent.type,
    confidence: intent.confidence,
    explicitScope: explicitScope.mode,
    applyGeoFence: geoFenceActive,
    bboxActive: bboxFilter.applyBbox,
    centerSource: centerPoint.source,
    postgisReady,
    municipalityScope: municipalityScope?.name || null,
  });

  const results = {
    intent,
    data: {},
    context: "",
    bboxFilter
  };

  // PostGIS-erweiterter Kontext für Handler
  const pgCtx = { postgisReady, municipalityScope, districtName, ownDistrict, reference, chat, geo: isolated?.geo };

  try {
    switch (intent.type) {
      case IntentTypes.GEO_RADIUS:
        results.data = await handleGeoRadius(query, intent.params, context, bboxFilter, centerPoint, pgCtx);
        results.context = results.data._postgisContext || (geoSource === "db" ? "" : formatGeoContext(results.data));
        break;

      case IntentTypes.GEO_NEAREST:
        results.data = await handleGeoNearest(query, intent.params, context, bboxFilter, centerPoint, pgCtx);
        results.context = results.data._postgisContext || (geoSource === "db" ? "" : formatGeoContext(results.data));
        break;

      case IntentTypes.GEO_NEAREST_POI:
        results.data = await handleGeoNearestPoi(query, intent.params, context, bboxFilter, centerPoint, pgCtx);
        results.context = results.data._postgisContext || (geoSource === "db" ? "" : formatGeoContext(results.data));
        break;

      case IntentTypes.GEO_COUNT:
        results.data = await handleGeoCount(query, intent.params, context, bboxFilter, centerPoint, pgCtx);
        results.context = results.data._postgisContext || (geoSource === "db" ? "" : formatGeoCountContext(results.data));
        break;

      case IntentTypes.GEO_INCIDENT_POI:
        results.data = await handleIncidentPoi(intent.params, context.incidents ?? [], context.areas ?? []);
        results.context = results.data._postgisContext;
        break;

      case IntentTypes.GEO_CATCHMENT:
        results.data = await handleGeoCatchment(query, bboxFilter, centerPoint, pgCtx);
        results.context = results.data._postgisContext;
        break;

      case IntentTypes.GEO_LIST:
        results.data = await handleGeoList(query, intent.params, context, bboxFilter, centerPoint, pgCtx);
        results.context = results.data._postgisContext || (geoSource === "db" ? "" : formatGeoContext(results.data));
        break;

      case IntentTypes.GEO_ADDRESS:
        results.data = await handleGeoAddress(intent.params.address, bboxFilter, pgCtx);
        results.context = results.data._postgisContext || (geoSource === "db" ? "" : formatGeoContext(results.data));
        break;

      case IntentTypes.GEO_PROVIDER_SEARCH:
        results.data = await handleGeoProviderSearch(query, intent.params, context, bboxFilter, centerPoint, pgCtx);
        results.context = results.data._postgisContext || (geoSource === "db" ? "" : formatGeoContext(results.data));
        break;

      case IntentTypes.RESOURCE:
        results.data = await handleResourceQuery(query, intent.params, isolated);
        results.context = formatResourceContext(results.data);
        break;

      case IntentTypes.RELATIONAL:
        results.data = await handleRelationalQuery(query, intent.params, isolated);
        results.context = formatRelationalContext(results.data);
        break;

      case IntentTypes.SESSION:
        results.data = await handleSessionQuery(query, intent.params, isolated);
        results.context = formatSessionContext(results.data);
        break;

      case IntentTypes.SEMANTIC:
      default:
        results.data = await handleSemanticQuery(query, context, bboxFilter);
        results.context = results.data.knowledge || "";
        break;
    }
    if (chat && intent.type.startsWith("geo_")) addNotes(results.data, reference);
    results.context = chat && results.data._postgisContext ? results.data._postgisContext : results.context;
  } catch (error) {
    logDebug("QueryRouter: Fehler", { error: String(error) });
    // Kennzeichnung für den Chat: Unbekannte Ursachen werden dort allgemein gemeldet.
    if (intent.type.startsWith("geo_") && error && typeof error === "object") error.geoQuery = true;
    if (isolated || intent.type.startsWith("geo_")) throw error;
    // Fallback auf semantische Suche
    results.data = await handleSemanticQuery(query, context, bboxFilter);
    results.context = results.data.knowledge || "";
  }

  return results;
}

// ============================================================
// Handler für verschiedene Intent-Typen
// ============================================================

const REFERENCE_INTENTS = new Set([IntentTypes.GEO_RADIUS, IntentTypes.GEO_NEAREST, IntentTypes.GEO_NEAREST_POI, IntentTypes.GEO_PROVIDER_SEARCH]);
const needsReference = (intent, questions) => REFERENCE_INTENTS.has(intent.type) ||
  ([IntentTypes.GEO_COUNT, IntentTypes.GEO_LIST].includes(intent.type) && questions.some(question => extractRadius(question).radiusM));
// Bezugspunkt und Vollständigkeit gehören zu jeder Antwort im Lage-Chat.
function addNotes(data, reference) {
  const norms = data.categoryNorms ?? [data.categoryNorm].filter(Boolean);
  const notes = [reference && `Bezugspunkt: ${reference.label}. Alle Entfernungen sind Luftlinie.`, needsFireWaterNote(norms) && FIRE_WATER_NOTE].filter(Boolean);
  if (!notes.length) return;
  data.note = notes.join("\n");
  if (data._postgisContext) data._postgisContext = data._postgisContext.trimEnd() + "\n\n" + data.note + "\n";
}

const metres = value => value < 1000 ? `${Math.round(value)} m` : `${(value / 1000).toFixed(1).replace(".", ",")} km`;
/** Offene Einsatzstellen im Umkreis einer Einrichtung (Standard 1 km), mit Einrichtung und Entfernung. Eine SQL-Abfrage. */
export async function handleIncidentPoi({ categoryNorm, query }, incidents, areas = []) {
  const radiusM = extractRadius(query).radiusM || 1000, { selected, description } = selectIncidents(query, incidents, areas);
  const located = selected.filter(i => i.lat != null && i.lon != null), missing = selected.length - located.length;
  const rows = located.length ? await poiNearPoints({ points: located, categoryNorms: [categoryNorm], radiusM, limitPerPoint: 1 }) : [];
  const word = extractCategoryFromQuery(query).keyword, label = word[0].toUpperCase() + word.slice(1);
  const lines = rows.sort((a, b) => a.distance_m - b.distance_m).map(row => {
    const i = located[row.point];
    return `- ${i.nr} ${i.title} (${[...new Set([i.address, i.place])].filter(Boolean).join(", ")}): ${row.name || label + " ohne Namen"}, ${metres(row.distance_m)}`;
  });
  return { type: "geo_incident_poi", categoryNorm, count: rows.length, locations: rows,
    _postgisContext: `${rows.length} von ${located.length} geprüften Einsatzstellen (${description}) liegen im Umkreis von ${metres(radiusM)} (Luftlinie) um eine Einrichtung der Art „${label}“${lines.length ? ":\n" + lines.join("\n") : "."}` +
      (missing ? `\n\n${missing} ${missing === 1 ? "Einsatzstelle" : "Einsatzstellen"} ohne Koordinaten nicht geprüft.` : "") };
}

// Resolve a location turn by turn: a newly mentioned address or coordinates
// must never be overridden by coordinates from an older question.
export async function resolveRadiusCenter(questions, params, centerPoint) {
  for (const turn of questions) {
    const coordinates = turn.match(/(\d{1,2}\.\d+)\s*[,;]\s*(\d{1,2}\.\d+)/);
    if (coordinates && +coordinates[1] >= 46 && +coordinates[1] <= 49 && +coordinates[2] >= 9 && +coordinates[2] <= 18) {
      return { lat: +coordinates[1], lon: +coordinates[2] };
    }
    const raw = extractRadius(turn).raw;
    let candidate = null;
    if (raw) {
      const rest = turn.slice(turn.indexOf(raw) + raw.length).trim();
      candidate = /(?:um|von)\s*$/i.test(raw) ? rest : rest.match(/^(?:um|bei|von|in)\s+(.+)/i)?.[1];
    } else {
      candidate = turn.match(/\b(?:um|bei|in)\s+([^,]+(?:,\s*\d{4,5})?)/i)?.[1];
    }
    if (!candidate) continue;
    const address = candidate.replace(/[,;]\s*(?:bitte|danke).*$/i, "").replace(/[.!?]+$/, "").trim();
    if (!address || /^(?:dort|hier|davon|dem einsatzgebiet|dem einsatzbereich|der nähe|\d+\s*(?:km|m)\b)/i.test(address)) continue;
    const geocoded = await geocodeAddress(address, { applyBbox: false });
    if (geocoded.length > 0) return { lat: geocoded[0].lat, lon: geocoded[0].lon };
    // Unresolved new address: do not silently reuse the previous location.
    return { lat: centerPoint.lat, lon: centerPoint.lon };
  }
  return { lat: params.lat || centerPoint.lat, lon: params.lon || centerPoint.lon };
}

async function handleGeoRadius(query, params, context, bboxFilter, centerPoint, pgCtx = {}) {
  const { radius } = params;
  const { lat, lon } = pgCtx.reference ?? await resolveRadiusCenter(context.scopeQuestions || [query], params, centerPoint);

  // PostGIS: Radius-Suche
  if (pgCtx.postgisReady) {
    const radiusM = (radius || 5) * 1000; // km -> m
    const categoryNorm = params.categoryNorm ?? extractCategoryFromQuery(query)?.categoryNorm;
    if (pgCtx.chat && !categoryNorm) throw unknownObjectKind(context.scopeQuestions?.[0] ?? query);
    const categoryNorms = categoryNorm ? [categoryNorm] : null;

    const rows = await listPoi({
      categoryNorms,
      center: { lat, lon },
      radiusM,
      bbox: bboxFilter?.applyBbox ? bboxFilter.bbox : null,
      limit: 20,
    });

    const scope = `Radius ${radius || 5} km um ${pgCtx.reference?.label ?? `${lat.toFixed(4)}, ${lon.toFixed(4)}`}`;
    return {
      type: "geo_radius",
      center: { lat, lon },
      radius,
      categoryNorm,
      locations: rows,
      count: rows.length,
      _postgisContext: formatPoiContext(rows, { type: "geo_radius", categoryNorm, scope }),
    };
  }

  // Fallback: JSONL-basierte Suche
  const locations = await searchInRadius(lat, lon, radius || 5, {
    limit: 20,
    ...bboxFilter
  });

  return {
    type: "geo_radius",
    center: { lat, lon },
    radius,
    locations,
    count: locations.length
  };
}

async function handleGeoNearest(query, params, context, bboxFilter, centerPoint, pgCtx = {}) {
  const { searchFor } = params;

  // Versuche Typ zu erkennen
  let type = null;
  if (/hotel|unterkunft|pension/i.test(searchFor)) type = "hotel";
  if (/feuerwehr/i.test(searchFor)) type = "fire_station";
  if (/krankenhaus|spital/i.test(searchFor)) type = "hospital";
  if (/polizei/i.test(searchFor)) type = "police";
  if (/schule/i.test(searchFor)) type = "school";
  if (/kirche/i.test(searchFor)) type = "church";

  const lat = centerPoint.lat;
  const lon = centerPoint.lon;

  // PostGIS: category_norm Mapping für nearest-Suche
  if (pgCtx.postgisReady) {
    const categoryNorm = params.categoryNorm ?? extractCategoryFromQuery(query)?.categoryNorm;
    if (pgCtx.chat && !categoryNorm) throw unknownObjectKind(context.scopeQuestions?.[0] ?? query);
    const categoryNorms = categoryNorm ? [categoryNorm] : null;

    const rows = await (pgCtx.geo?.nearestPoi ?? nearestPoi)({
      categoryNorms,
      center: { lat, lon },
      bbox: bboxFilter?.applyBbox ? bboxFilter.bbox : null,
      limit: 10,
    });

    const scope = pgCtx.municipalityScope
      ? `Gemeinde ${pgCtx.municipalityScope.name}`
      : (bboxFilter?.applyBbox ? "Einsatzbereich (BBox)" : "gesamt");

    return {
      type: "geo_nearest",
      searchFor,
      filterType: type,
      locations: rows,
      count: rows.length,
      _postgisContext: formatPoiContext(rows, { type: "geo_nearest", categoryNorm, scope }),
    };
  }

  // Fallback: JSONL
  const locations = await findNearestLocations(lat, lon, 10, {
    type,
    namedOnly: true,
    ...bboxFilter
  });

  return {
    type: "geo_nearest",
    searchFor,
    filterType: type,
    locations,
    count: locations.length
  };
}

// Zerlegt "Hauptstrasse 5" in { street, housenumber } fuer die PostGIS-Suche.
function parseAddress(address) {
  const raw = String(address || "").trim();
  const m = raw.match(/^(.*?)[\s,]+(\d+\s*[a-zA-Z]?)\s*$/);
  if (m) return { street: m[1].trim(), housenumber: m[2].replace(/\s+/g, "") };
  return { street: raw, housenumber: null };
}

/**
 * Mögliche Gewässernamen aus einer Frage (max. 4, Reihenfolge = Priorität).
 * Großgeschriebene Namen nach Artikel/Präposition (zweiwortig nur bei echter
 * Großschreibung, z.B. "Glan Kanal"), danach jeweils das erste Wort allein.
 * Kleingeschriebene Eingabe: Wort nach "einzugsgebiet der/des/..." bzw. "oberlieger/unterlieger der/des/...".
 */
export function extractWaterCandidates(query) {
  const out = [];
  const add = (n) => { const v = String(n || "").trim(); if (v && !out.includes(v)) out.push(v); };
  const re = /\b(?:der|die|des|dem|den|vom|von|zur|zum)\s+([A-ZÄÖÜ][\wäöüß\-]+(?:\s+[A-ZÄÖÜ][\wäöüß\-]+)?)/g;
  let m;
  while ((m = re.exec(query))) {
    add(m[1]);
    if (m[1].includes(" ")) add(m[1].split(/\s+/)[0]);
  }
  const lower = query.match(/(?:einzugsgebiet(?:es)?|oberlieger|unterlieger|oberliegend\w*|unterliegend\w*)\s+(?:von der|von dem|der|die|des|dem|den|vom|von)\s+([a-zäöüß][\wäöüß\-]+)/i);
  if (lower) add(lower[1]);
  // Ohne Artikel direkt nach dem Auslöser: "Einzugsgebiet Tiebel", "Oberlieger Tiebel"
  const STOP = new Set(["der", "die", "das", "des", "dem", "den", "vom", "von", "zur", "zum", "bei", "beim", "für", "an", "am",
    "im", "in", "auf", "ist", "sind", "hat", "haben", "wie", "was", "welche", "welcher", "welches", "gibt", "es",
    "groß", "gross", "fläche", "hier", "dort", "und", "oder", "einer", "eines", "ein", "eine", "unseres", "meines"]);
  const bare = query.match(/(?:einzugsgebiet(?:es)?|oberlieger|unterlieger|oberliegend\w*|unterliegend\w*)\s+([A-Za-zÄÖÜäöüß][\wäöüß\-]+)/i);
  if (bare && !STOP.has(bare[1].toLowerCase())) {
    // Zweiwortige Namen ("Glan Kanal") wie oben nur bei echter Großschreibung
    const rest = query.slice(bare.index + bare[0].length - bare[1].length);
    const multi = rest.match(/^([A-ZÄÖÜ][\wäöüß\-]+\s+[A-ZÄÖÜ][\wäöüß\-]+)/);
    if (multi) add(multi[1]);
    add(bare[1]);
  }
  // Kleingeschrieben mit Verb dazwischen: "welches einzugsgebiet hat die tiebel?"
  // -> jedes "Artikel + Wort" ist ein Kandidat (wird gegen OSM geprüft)
  const anyLower = /\b(?:von der|von dem|der|die|des|dem|den|vom|von)\s+([a-zäöüß][\wäöüß\-]+)/gi;
  let lm;
  while ((lm = anyLower.exec(query))) {
    if (!STOP.has(lm[1].toLowerCase())) add(lm[1]);
  }
  return out.slice(0, 4);
}

/**
 * Einzugsgebiet: Bezugspunkt auflösen, dann deterministisch aus PostGIS.
 * Reihenfolge: 1) Adresse in der Frage  2) Gewässername ("der Tiebel")
 *              3) genannte Gemeinde / Einsatzmittelpunkt (centerPoint)
 */
async function handleGeoCatchment(query, bboxFilter, centerPoint, pgCtx = {}) {
  if (!pgCtx.postgisReady) {
    return {
      type: "geo_catchment",
      found: false,
      _postgisContext: formatGeoError("PostGIS ist nicht verfügbar – Einzugsgebiete können nicht abgefragt werden."),
    };
  }

  const bbox = bboxFilter?.applyBbox ? bboxFilter.bbox : null;
  let point = null;
  let pointLabel = "";

  // 1) Adresse ("... Hauptstraße 12 ...")
  // Ohne i-Flag: Straßennamen beginnen groß, sonst würde "der Hauptstraße" als Straße erkannt
  const addrMatch = query.match(/((?:(?:St|Dr|Hl)\.\s*)?[A-ZÄÖÜ][\wäöüßÄÖÜ\-]*\s+(?:Straße|Strasse|Gasse|Weg|Platz|Allee|Ring)|[A-ZÄÖÜ0-9][\wäöüßÄÖÜ.\-]*(?:straße|strasse|str\.|gasse|weg|platz|allee|ring))\s*(\d+\s*[a-zA-Z]?)?/);
  if (addrMatch) {
    const rows = await findAddress({
      street: addrMatch[1].trim(),
      housenumber: addrMatch[2] ? addrMatch[2].replace(/\s+/g, "") : null,
      municipalityName: pgCtx.municipalityScope?.name || null,
      bbox,
      limit: 1,
    });
    if (rows[0] && Number.isFinite(rows[0].lat)) {
      point = { lat: rows[0].lat, lon: rows[0].lon };
      pointLabel = `Adresse ${rows[0].address_full || addrMatch[0]}`;
    }
  }

  // 2a) Gewässer direkt aus INSPIRE (amtliche Gewässerordnung, Einzugsgebiet an der Mündung)
  if (!point) {
    for (const name of extractWaterCandidates(query)) {
      const wc = await catchmentOfWater({ name, bbox });
      if (wc) {
        logDebug("GEO_CATCHMENT", { pointLabel: `Gewässer ${wc.waterName}`, found: true, basinId: wc.basinId });
        return {
          type: "geo_catchment",
          point: null,
          ...wc,
          _postgisContext: formatCatchmentContext(wc, { pointLabel: `Mündung des Gewässers ${wc.waterName} (INSPIRE)` }),
        };
      }
    }
  }

  // 2b) Gewässer – für alle Formulierungen ("Einzugsgebiet der Tiebel", "Welche Oberlieger hat die Tiebel?").
  //    Kandidaten nach Artikel/Präposition, jeweils gegen OSM geprüft (kein Treffer -> nächster Kandidat).
  if (!point) {
    for (const name of extractWaterCandidates(query)) {
      const outlet = await riverOutletPoint({ name, bbox });
      if (outlet) {
        point = { lat: outlet.lat, lon: outlet.lon };
        pointLabel = `Unterlauf/Mündung des Gewässers ${outlet.name} (OSM)`;
        break;
      }
    }
  }

  // 3) Gemeinde bzw. Einsatzmittelpunkt
  if (!point && centerPoint && Number.isFinite(centerPoint.lat)) {
    point = { lat: centerPoint.lat, lon: centerPoint.lon };
    pointLabel = pgCtx.municipalityScope?.name
      ? `Gemeinde ${pgCtx.municipalityScope.name} (Mittelpunkt)`
      : `Einsatzmittelpunkt (${centerPoint.source || "Standard"})`;
  }

  const cat = point ? await catchmentAtPoint({ center: point }) : { found: false, error: "Kein Bezugspunkt ermittelbar" };
  logDebug("GEO_CATCHMENT", { pointLabel, found: cat.found, basinId: cat.basinId || null });
  return {
    type: "geo_catchment",
    point,
    ...cat,
    _postgisContext: formatCatchmentContext(cat, { pointLabel }),
  };
}

async function handleGeoAddress(address, bboxFilter, pgCtx = {}) {
  // db-Modus: Adresse aus PostGIS (addr_src)
  if (pgCtx.postgisReady) {
    const { street, housenumber } = parseAddress(address);
    const muniName = pgCtx.municipalityScope?.name || null;
    const rows = await findAddress({
      street,
      housenumber,
      municipalityName: muniName,
      bbox: bboxFilter?.applyBbox ? bboxFilter.bbox : null,
      limit: 10,
    });
    if (rows.length) {
      const scope = muniName
        ? `Gemeinde ${muniName}`
        : (bboxFilter?.applyBbox ? "Einsatzbereich (BBox)" : "");
      return {
        type: "geo_address",
        query: address,
        locations: rows,
        count: rows.length,
        _postgisContext: formatPoiContext(rows, { type: "geo_address", scope }),
      };
    }
    // A successful empty database result is authoritative, not a reason to search stale indexes.
    return { type: "geo_address", query: address, locations: [], count: 0,
      _postgisContext: formatPoiContext([], { type: "geo_address", scope: muniName || "Abfragegebiet" }) };
  }

  // Fallback JSONL-GeoIndex (nur relevant bei geoSource != db)
  const locations = await geocodeAddress(address, bboxFilter);
  return {
    type: "geo_address",
    query: address,
    locations,
    count: locations.length
  };
}

async function handleGeoNearestPoi(query, params, context, bboxFilter, centerPoint, pgCtx = {}) {
  const { categoryNorm } = params;

  // PostGIS: KNN-Suche
  if (pgCtx.postgisReady) {
    const muniName = pgCtx.municipalityScope?.name || null;
    const rows = muniName
      ? await (pgCtx.geo?.listByMunicipality ?? listByMunicipality)({ municipalityName: muniName, categoryNorms: [categoryNorm], limit: 10 })
      : await (pgCtx.geo?.nearestPoi ?? nearestPoi)({
          categoryNorms: [categoryNorm],
          center: { lat: centerPoint.lat, lon: centerPoint.lon },
          bbox: bboxFilter?.applyBbox ? bboxFilter.bbox : null,
          limit: 10,
        });

    const scope = muniName
      ? `Gemeinde ${muniName}`
      : (bboxFilter?.applyBbox ? "Einsatzbereich (BBox)" : "nächstgelegen");

    logDebug("GEO_NEAREST_POI (PostGIS)", {
      categoryNorm,
      returned: rows.length,
      scope,
    });

    return {
      type: "geo_nearest_poi",
      categoryNorm,
      locations: rows,
      count: rows.length,
      _postgisContext: formatPoiContext(rows, { type: "geo_nearest_poi", categoryNorm, scope }),
    };
  }

  // Fallback: JSONL
  const geoIndex = await getGeoIndex();
  const candidates = await geoIndex.findByCategoryNorm(categoryNorm, {
    bbox: bboxFilter?.applyBbox ? bboxFilter.bbox : null
  });

  const center = centerPoint;
  const withDistance = candidates.map(loc => {
    const dist = haversineDistance(center.lat, center.lon, loc.lat, loc.lon);
    return { ...loc, distance: dist, distanceFormatted: formatDistance(dist) };
  }).sort((a, b) => a.distance - b.distance);

  const top = withDistance.slice(0, 10);

  logDebug("GEO_NEAREST_POI", {
    categoryNorm,
    candidatesBefore: candidates.length,
    returned: top.length,
    bboxActive: bboxFilter?.applyBbox || false
  });

  return {
    type: "geo_nearest_poi",
    categoryNorm,
    locations: top,
    count: top.length
  };
}

const districtScope = ({ districtName, ownDistrict }) => districtLabel(districtName) + (ownDistrict ? " (eigener Bezirk)" : "");

export async function handleGeoCount(query, params, context, bboxFilter, centerPoint, pgCtx = {}) {
  const { categoryNorm, docTypeFilter, isCriticalInfra } = params;
  const effectiveNorms = [...new Set(params.categoryNorms?.length ? params.categoryNorms : categoryNorm ? [categoryNorm] : [])];
  const radiusM = Object.hasOwn(params, "radiusM") ? params.radiusM : extractRadius(query).radiusM;
  if (pgCtx.chat && !effectiveNorms.length && docTypeFilter !== "building") throw docTypeFilter === "address"
    ? geoError(GEO_ERROR_CODES.CATEGORY_UNSUPPORTED, "Adressen kann die Geo-Suche nicht zählen.") : unknownObjectKind(context.scopeQuestions?.[0] ?? query);
  const center = pgCtx.reference ?? (radiusM ? await resolveRadiusCenter(context.scopeQuestions || [params.radiusQuery || query], params, centerPoint) : null);
  const bbox = bboxFilter?.applyBbox ? bboxFilter.bbox : null;
  const muniName = pgCtx.municipalityScope?.name || null;

  if (pgCtx.districtName && (!pgCtx.postgisReady || !effectiveNorms.length)) throw geoError(GEO_ERROR_CODES.CATEGORY_UNSUPPORTED, "Bezirkszählung für diese Objektkategorie nicht verfügbar");

  // PostGIS: Count-Query (Gebäude, POIs, etc.)
  if (pgCtx.postgisReady && (!effectiveNorms.length && docTypeFilter === "building")) {
    const result = await countBuildings({
      bbox,
      radiusM,
      center,
      municipalityName: muniName,
    });

    logDebug("GEO_COUNT (PostGIS buildings)", {
      count: result.count,
      scope: result.scope,
    });

    return {
      type: "geo_count",
      categoryNorm: null,
      docTypeFilter: "building",
      count: result.count,
      bboxActive: bboxFilter?.applyBbox || false,
      locations: [],
      _postgisContext: formatBuildingCountContext(result),
    };
  }

  // PostGIS: Count für POI-Kategorien
  if (pgCtx.postgisReady && effectiveNorms.length) {
    const { rows, total } = await (pgCtx.geo?.listPoi ?? listPoi)({
      categoryNorms: effectiveNorms,
      municipalityName: muniName,
      districtName: pgCtx.districtName,
      bbox: pgCtx.districtName ? null : ((!muniName || radiusM) ? bbox : null),
      radiusM, center,
      limit: 5, includeTotal: true, strict: true,
    });

    logDebug("GEO_COUNT (PostGIS POI)", {
      categoryNorm,
      count: total,
    });

    return {
      type: "geo_count",
      categoryNorm,
      ...(isCriticalInfra ? {isCriticalInfra:true, categoryNorms:effectiveNorms} : {}),
      docTypeFilter: "poi",
      scope: pgCtx.districtName ? districtScope(pgCtx) : muniName ? `Gemeinde ${muniName}` : radiusM ? `Radius ${radiusM} m${pgCtx.reference ? ` um ${pgCtx.reference.label}` : ""}` : bbox ? "Einsatzbereich" : "gesamt",
      count: total,
      bboxActive: bboxFilter?.applyBbox || false,
      locations: rows.slice(0, 5),
      _postgisContext: formatPoiContext(rows.slice(0, 5), {
        type: "geo_count",
        categoryNorm: isCriticalInfra ? "Kritische Infrastruktur" : categoryNorm,
        scope: pgCtx.districtName ? districtScope(pgCtx) : radiusM ? `Radius ${radiusM / 1000} km` : muniName ? `Gemeinde ${muniName}` : (bboxFilter?.applyBbox ? "Einsatzbereich" : "gesamt"),
      }).replace(/###.*###/, `### GEO_COUNT (PostGIS) — ${total} gezählt ###`),
    };
  }

  // Fallback: JSONL, count every matching object, not the default 50-row list.
  const geoIndex = await getGeoIndex();

  let candidates = [];
  if (effectiveNorms.length) {
    for (const norm of effectiveNorms) {
      for (const hit of await geoIndex.findByCategoryNorm(norm, { bbox, limit: Number.MAX_SAFE_INTEGER })) candidates.push(hit);
    }
  } else {
    candidates = geoIndex.locations.filter(loc => {
      if (docTypeFilter && loc.doc_type !== docTypeFilter) return false;
      if (bboxFilter?.applyBbox && bboxFilter.bbox) {
        const [minLon, minLat, maxLon, maxLat] = bboxFilter.bbox;
        if (loc.lat < minLat || loc.lat > maxLat || loc.lon < minLon || loc.lon > maxLon) return false;
      }
      return true;
    });
  }

  if (radiusM && center) candidates = candidates.filter(loc =>
    haversineDistance(center.lat, center.lon, loc.lat, loc.lon) <= radiusM / 1000);

  logDebug("GEO_COUNT", {
    categoryNorm, docTypeFilter,
    count: candidates.length,
    bboxActive: bboxFilter?.applyBbox || false
  });

  return {
    type: "geo_count",
    categoryNorm,
    ...(isCriticalInfra ? {isCriticalInfra:true, categoryNorms:effectiveNorms} : {}),
    docTypeFilter,
    count: candidates.length,
    radiusM,
    bboxActive: bboxFilter?.applyBbox || false,
    locations: candidates.slice(0, 5)
  };
}

export function geoListPage(questions) {
  const match=String(questions[0] || "").match(/\bseite\s+([1-9]\d{0,5})\b/i);
  return match ? Number(match[1]) : 1;
}

export async function handleGeoList(query, params, context, bboxFilter, centerPoint, pgCtx = {}) {
  const { categoryNorm } = params;
  // Support multi-category (e.g. critical infrastructure)
  const isCriticalInfra = !!params.isCriticalInfra;
  const effectiveNorms = Array.isArray(params.categoryNorms) && params.categoryNorms.length > 0
    ? params.categoryNorms
    : (categoryNorm ? [categoryNorm] : []);

  if (isCriticalInfra) {
    logDebug("GEO_LIST: Kritische Infrastruktur erkannt", {
      intent: "GEO_LIST",
      geoScope: pgCtx.municipalityScope?.name || (bboxFilter?.applyBbox ? "BBOX" : "GLOBAL"),
      categoryNormsCount: effectiveNorms.length,
      postgisReady: pgCtx.postgisReady,
    });
  }

  if (!pgCtx.postgisReady && pgCtx.districtName) throw geoError(GEO_ERROR_CODES.DATABASE_UNAVAILABLE, "Geo-Datenbank für Bezirksabfrage nicht verfügbar");
  // PostGIS: Listenabfrage
  if (pgCtx.postgisReady) {
    const muniName = pgCtx.municipalityScope?.name || null;
    const { radiusM } = extractRadius(query);

    const page = geoListPage(context.scopeQuestions || [query]);
    const offset = (page - 1) * 500;
    const { rows, total } = await (pgCtx.geo?.listPoi ?? listPoi)({
      categoryNorms: effectiveNorms,
      municipalityName: muniName,
      districtName: pgCtx.districtName,
      center: { lat: centerPoint.lat, lon: centerPoint.lon },
      bbox: (muniName || pgCtx.districtName) ? null : (bboxFilter?.applyBbox ? bboxFilter.bbox : null),
      radiusM: radiusM || null,
      limit: 500,
      offset,
      includeTotal: true,
      strict: true,
    });

    const scope = pgCtx.districtName ? districtScope(pgCtx) : muniName
      ? `Gemeinde ${muniName}`
      : radiusM
        ? `Radius ${radiusM} m${pgCtx.reference ? ` um ${pgCtx.reference.label}` : ""}`
        : (bboxFilter?.applyBbox ? "Einsatzbereich (BBox)" : "gesamt");

    const queryType = isCriticalInfra ? "GEO_LIST/criticalInfra" : "GEO_LIST";
    logDebug(`${queryType} (PostGIS)`, {
      categoryNorm: categoryNorm || null,
      categoryNormsCount: effectiveNorms.length,
      returned: rows.length,
      scope,
    });

    return {
      type: "geo_list",
      categoryNorm: categoryNorm || (isCriticalInfra ? "critical_infrastructure" : null),
      isCriticalInfra,
      locations: rows,
      count: rows.length,
      totalAvailable: total,
      page, offset,
      scope,
      _postgisContext: formatPoiContext(rows, {
        type: queryType,
        categoryNorm: isCriticalInfra ? "Kritische Infrastruktur" : categoryNorm,
        scope,
      }),
    };
  }

  // Fallback: JSONL
  const geoIndex = await getGeoIndex();
  let candidates = [];
  if (effectiveNorms.length > 1) {
    // Multi-category: merge results from all norms
    for (const norm of effectiveNorms) {
      const hits = await geoIndex.findByCategoryNorm(norm, {
        bbox: bboxFilter?.applyBbox ? bboxFilter.bbox : null,
      });
      candidates.push(...hits);
    }
  } else if (effectiveNorms.length === 1) {
    candidates = await geoIndex.findByCategoryNorm(effectiveNorms[0], {
      bbox: bboxFilter?.applyBbox ? bboxFilter.bbox : null,
    });
  }

  const center = centerPoint;
  const withDistance = candidates.map(loc => {
    const dist = haversineDistance(center.lat, center.lon, loc.lat, loc.lon);
    return { ...loc, distance: dist, distanceFormatted: formatDistance(dist) };
  }).sort((a, b) => a.distance - b.distance);

  const limited = withDistance.slice(0, 50);

  logDebug("GEO_LIST", {
    categoryNorm: categoryNorm || null,
    isCriticalInfra,
    total: candidates.length,
    returned: limited.length,
    bboxActive: bboxFilter?.applyBbox || false
  });

  return {
    type: "geo_list",
    categoryNorm: categoryNorm || (isCriticalInfra ? "critical_infrastructure" : null),
    isCriticalInfra,
    locations: limited,
    count: limited.length,
    totalAvailable: candidates.length
  };
}

/**
 * Handler für Provider/Ressourcen-Suche (Bagger, Baufirma, Bus etc.)
 * Sucht in OSM-Daten nach craft/office/industrial/shop Tags + Volltext
 */
async function handleGeoProviderSearch(query, params, context, bboxFilter, centerPoint, pgCtx = {}) {
  const { searchTerm } = params;

  // PostGIS: Provider-Suche mit Volltext
  if (pgCtx.postgisReady) {
    // Keyword -> providerType Mapping
    const providerTypeMap = {
      bagger: ["earthworks", "construction", "rental"],
      erdbau: ["earthworks"],
      tiefbau: ["construction"],
      baufirma: ["construction"],
      kran: ["crane", "rental"],
      radlader: ["earthworks", "rental"],
      bus: ["bus_company"],
      reisebus: ["bus_company"],
      busunternehmen: ["bus_company"],
      transporte: ["transport"],
      lkw: ["transport"],
      fuhrpark: ["transport"],
      aggregate: ["rental"],
      verleih: ["rental"],
    };

    const providerTypes = providerTypeMap[searchTerm.toLowerCase()] || null;
    const muniName = pgCtx.municipalityScope?.name || null;
    const { radiusM } = extractRadius(query);

    const rows = await searchProviders({
      queryText: searchTerm,
      providerTypes,
      center: { lat: centerPoint.lat, lon: centerPoint.lon },
      bbox: bboxFilter?.applyBbox ? bboxFilter.bbox : null,
      radiusM: radiusM || null,
      municipalityName: muniName,
      limit: 15,
    });

    const scope = muniName
      ? `Gemeinde ${muniName}`
      : radiusM
        ? `Radius ${radiusM}m`
        : (bboxFilter?.applyBbox ? "Einsatzbereich (BBox)" : "nächstgelegen");

    logDebug("GEO_PROVIDER_SEARCH (PostGIS)", {
      searchTerm,
      returned: rows.length,
      scope,
    });

    return {
      type: "geo_provider_search",
      searchTerm,
      locations: rows,
      count: rows.length,
      totalAvailable: rows.length,
      _postgisContext: formatProviderContext(rows, { searchTerm, scope }),
    };
  }

  // Fallback: JSONL
  const geoIndex = await getGeoIndex();
  const searchLower = searchTerm.toLowerCase();
  let candidates = geoIndex.locations.filter(loc => {
    if (bboxFilter?.applyBbox && bboxFilter.bbox) {
      const [minLon, minLat, maxLon, maxLat] = bboxFilter.bbox;
      if (loc.lat < minLat || loc.lat > maxLat || loc.lon < minLon || loc.lon > maxLon) return false;
    }
    if (!loc.name && !loc.address) return false;
    const fields = [
      loc.name, loc.type, loc.category_norm, loc.poi_class, loc.address,
    ].filter(Boolean).map(f => String(f).toLowerCase()).join(" ");
    return fields.includes(searchLower);
  });

  const center = centerPoint;
  const withDistance = candidates.map(loc => {
    const dist = haversineDistance(center.lat, center.lon, loc.lat, loc.lon);
    return {
      name: loc.name || null,
      category_norm: loc.category_norm || null,
      address_full: loc.address || null,
      distance_m: Math.round(dist * 1000),
      distanceFormatted: formatDistance(dist),
      lat: loc.lat,
      lon: loc.lon,
      osm_id: loc.id || null,
      doc_type: loc.doc_type || null,
      distance: dist,
    };
  }).sort((a, b) => a.distance - b.distance);

  const top = withDistance.slice(0, 15);

  logDebug("GEO_PROVIDER_SEARCH", {
    searchTerm,
    candidatesBefore: candidates.length,
    returned: top.length,
    bboxActive: bboxFilter?.applyBbox || false,
    centerSource: centerPoint.source,
  });

  return {
    type: "geo_provider_search",
    searchTerm,
    locations: top,
    count: top.length,
    totalAvailable: candidates.length,
  };
}

async function handleResourceQuery(query, params, isolated = null) {
  // Ressourcen-Suche - aktuell über semantische Suche
  // Später: Dedicated Resource-DB

  const knowledge = await getKnowledgeContextVector(query, { ...isolated?.knowledge, glossary: true });

  return {
    type: "resource",
    query: params.query,
    knowledge,
    note: "Ressourcen-Datenbank noch nicht implementiert"
  };
}

async function handleRelationalQuery(query, params, isolated = null) {
  if (isolated) return { type: "relational", sessionResults: [], memoryResults: [], totalResults: 0 };
  // Session-Daten durchsuchen
  const session = getCurrentSession();
  const sessionResults = await session.search(query, { topK: 5 });

  // Memory durchsuchen
  const memoryResults = await searchMemory({
    query,
    topK: 5,
    maxAgeMinutes: CONFIG.memoryRag.maxAgeMinutes
  });

  return {
    type: "relational",
    sessionResults,
    memoryResults,
    totalResults: sessionResults.length + memoryResults.length
  };
}

async function handleSessionQuery(query, params, isolated = null) {
  if (isolated) return { type: "session", results: [], stats: { totalItems: 0 }, count: 0 };
  const session = getCurrentSession();
  const results = await session.search(query, { topK: 10, minScore: 0.2 });
  const stats = session.getStats();

  return {
    type: "session",
    results,
    stats,
    count: results.length
  };
}

async function handleSemanticQuery(query, context, bboxFilter) {
  // Build structured filters from bboxFilter (geo-fence for semantic path)
  const filters = {};
  if (bboxFilter?.applyBbox && bboxFilter?.bbox) {
    filters.bbox = bboxFilter.bbox;
    filters.bboxDocTypes = bboxFilter.docTypes;
  }
  // geoSource="db": Geo-Dokumente nicht aus dem RAG ziehen
  const isolated = context?.isolated || null;
  const geoSource = isolated ? isolated.taskConfig.geo.geoSource : await resolveGeoSource(context?.taskType || "chat");
  if (geoSource === "db") {
    filters.excludeDocTypes = GEO_RAG_EXCLUDE_DOC_TYPES;
  }

  logDebug("handleSemanticQuery: BBOX-Status", {
    bboxActive: Boolean(filters.bbox),
    bbox: filters.bbox || null,
    docTypes: filters.bboxDocTypes || null
  });

  // Standard RAG-Suche (mit BBOX-Filter wenn aktiv)
  const knowledge = await getKnowledgeContextVector(query, { ...isolated?.knowledge, filters, glossary: true });
  if (isolated) return { type: "semantic", knowledge, sessionContext: "", memoryContext: "" };

  // Lage-Chat: Einsatzdaten kommen aus der Datenbank, nie aus dem Speicher der Simulation.
  if (context?.operationalChat) return { type: "semantic", knowledge, sessionContext: "", memoryContext: "" };

  // Zusätzlich Session-RAG
  const session = getCurrentSession();
  const sessionContext = await session.getContextForQuery(query, {
    maxChars: 1000,
    topK: 3
  });

  // Memory-RAG
  const memoryHits = await searchMemory({
    query,
    topK: 3,
    maxAgeMinutes: CONFIG.memoryRag.maxAgeMinutes
  });
  const memoryContext = memoryHits.map(h => h.text).join("\n");

  return {
    type: "semantic",
    knowledge,
    sessionContext,
    memoryContext
  };
}

// ============================================================
// Formatierung für LLM-Context
// ============================================================

function formatGeoContext(data) {
  if (!data.locations || data.locations.length === 0) {
    // Deterministisches Ergebnis: 0 gefunden ist valide Information
    const label = data.categoryNorm || data.type || "Objekte";
    return `### GEOGRAFISCHE ERGEBNISSE (0 gefunden) ###\n\n0 Ergebnisse für "${label}" im aktuellen Bereich. Dies ist ein gültiges deterministisches Ergebnis.\n`;
  }

  let context = `### GEOGRAFISCHE ERGEBNISSE (${data.count} gefunden) ###\n\n`;

  for (const loc of data.locations.slice(0, 10)) {
    const name = loc.name ? `**${loc.name}**: ` : "";
    const distance = loc.distanceFormatted ? `  Entfernung vom Bezugspunkt: ${loc.distanceFormatted}\n` : "";
    const type = loc.type ? ` [${loc.type}]` : "";

    context += `- ${name}${loc.address}${type}\n${distance}`;
    context += `  Koordinaten: ${loc.lat}, ${loc.lon}\n`;
  }

  return context;
}

function formatGeoCountContext(data) {
  const label = data.isCriticalInfra ? "Kritische Infrastruktur" : data.categoryNorm || data.docTypeFilter || "Objekte";
  const scope = data.radiusM ? `RADIUS ${data.radiusM} m` : data.bboxActive ? "BBOX" : "GLOBAL";

  logDebug("GEO_COUNT result (deterministic)", { count: data.count, scope, label });

  let context = `### GEO_COUNT ###\ncount: ${data.count}\nscope: ${scope}\nnote: ${data.count} ist ein gültiges deterministisches Ergebnis\n`;
  context += `\nEs gibt exakt ${data.count} Ergebnisse für "${label}"`;
  if (data.count > 0) {
    context += `.\n\nBeispiele:\n`;
    for (const loc of (data.locations || []).slice(0, 5)) {
      const name = loc.name ? `**${loc.name}**` : loc.address || "unbekannt";
      context += `- ${name} (${loc.lat}, ${loc.lon})\n`;
    }
  } else {
    context += ` im aktuellen Bereich. 0 ist ein gültiges Ergebnis – es wurden keine passenden Objekte gefunden.\n`;
  }
  return context;
}

function formatResourceContext(data) {
  // Ohne Fundstelle bleibt der Kontext leer; den Hinweis dazu setzt ESAS (prompts.js).
  if (!data.knowledge) return "";
  if (data.note) {
    return `### RESSOURCEN ###\n${data.note}\n\n${data.knowledge || ""}`;
  }
  return data.knowledge || "";
}

function formatRelationalContext(data) {
  let context = "### AKTUELLE EINSATZDATEN ###\n\n";

  if (data.sessionResults && data.sessionResults.length > 0) {
    context += "**Session-Daten:**\n";
    for (const r of data.sessionResults) {
      context += `- [${r.meta?.type || "info"}] ${r.text}\n`;
    }
    context += "\n";
  }

  if (data.memoryResults && data.memoryResults.length > 0) {
    context += "**Aus Memory:**\n";
    for (const r of data.memoryResults) {
      context += `- ${r.text}\n`;
    }
  }

  return context;
}

function formatSessionContext(data) {
  let context = `### AKTUELLE SESSION (${data.stats?.totalItems || 0} Items) ###\n\n`;

  if (data.results && data.results.length > 0) {
    for (const r of data.results) {
      context += `- [${r.meta?.type || "info"}] ${r.text}\n`;
    }
  } else {
    context += "Keine relevanten Session-Daten gefunden.\n";
  }

  return context;
}

/**
 * Kombiniert alle Kontexte für LLM
 */
export async function getEnhancedContext(query, options = {}) {
  const { maxChars = 4000, rag } = options;
  // Prefer caller-supplied maxChars (from taskConfig.rag.totalMaxChars), fallback to 4000
  const effectiveMaxChars = rag?.totalMaxChars ?? maxChars;

  const routed = await routeQuery(query, { ...options });

  let context = "";

  // Wetter (GeoSphere) bei Wetterfragen – zuerst, damit es beim Kürzen erhalten bleibt
  let regionalPromise;
  const regional=()=>regionalPromise ??= readRegionalContext();
  const isolated = Boolean(options.isolated);
  const weatherContext = isolated ? "" : await getWeatherContext({
    readSummary:async()=>(await regional())?.weather,query, purpose: "chat", maxChars: Math.min(2500, Math.floor(effectiveMaxChars * 0.6)),
  }).catch(() => "");
  if (weatherContext) context += weatherContext + "\n\n";
  // Pegel bei Pegel-/Hochwasserfragen – ebenfalls vorne
  const pegelContext = isolated ? "" : await getPegelContext({
    readSummary:async()=>(await regional())?.pegel,query, purpose: "chat", maxChars: Math.min(2000, Math.floor(effectiveMaxChars * 0.4)),
  }).catch(() => "");
  if (pegelContext) context += pegelContext + "\n\n";

  // Spezifischer Context vom Router
  if (routed.context) {
    context += routed.context + "\n\n";
  }

  // Bei semantischer Suche: Zusätzliche Kontexte
  if (routed.intent.type === IntentTypes.SEMANTIC && routed.data) {
    if (routed.data.sessionContext) {
      context += routed.data.sessionContext + "\n\n";
    }
    if (routed.data.memoryContext) {
      context += "### AUS EINSATZ-MEMORY ###\n" + routed.data.memoryContext + "\n\n";
    }
  }

  // Kürzen falls zu lang
  if (context.length > effectiveMaxChars) {
    context = context.slice(0, effectiveMaxChars) + "\n... (gekürzt)";
  }

  // true/false nur, wenn die Wissensbasis durchsucht wurde; null z. B. bei Orts- und Lagefragen.
  // Wetter, Pegel, Sitzung und Memory im Kontext sind keine Fundstellen.
  const knowledge = routed.data?.knowledge;

  return {
    context,
    knowledgeHit: typeof knowledge === "string" ? knowledge.trim() !== "" : null,
    intent: routed.intent,
    bboxFilter: routed.bboxFilter,
    data: routed.data,
    stats: {
      contextLength: context.length,
      intentType: routed.intent.type,
      confidence: routed.intent.confidence
    }
  };
}

export default routeQuery;
