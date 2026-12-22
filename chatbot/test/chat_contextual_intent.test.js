import {describe, it, expect, vi} from "vitest";
import {contextualChatQuestions} from "../server/chat_history.js";
import {hasGeoContext, detectIntent, detectContextualIntent, handleGeoCount, resolveRadiusCenter, resolveContextualDistrict, resolveContextualMunicipality, geoListPage, IntentTypes} from "../server/rag/query_router.js";
import {listPoi} from "../server/geo/postgis_geo.js";
import {getGeoIndex, geocodeAddress} from "../server/rag/geo_search.js";

vi.mock("../server/geo/postgis_geo.js", async importOriginal => ({
  ...(await importOriginal()), listPoi: vi.fn(),
}));
vi.mock("../server/rag/geo_search.js", async importOriginal => ({
  ...(await importOriginal()), geocodeAddress: vi.fn(async () => []), getGeoIndex: vi.fn(),
}));

const history = [{question:"Liste alle Kliniken in Wien.", answer:"Liste"}];
function resolve(question, past = history) {
  const questions = contextualChatQuestions(question, past);
  return detectContextualIntent(questions.join("\n"), questions);
}
describe("Intent und POI-Kategorie bei Folgefragen", () => {
  it("listet Apotheken statt Kliniken und behält Ortskontext", () => {
    const intent = resolve("Und welche Apotheken gibt es dort?");
    expect(intent.type).toBe(IntentTypes.GEO_LIST);
    expect(intent.params.categoryNorm).toBe("amenity:pharmacy");
    expect(intent.params.query).toContain("wien");
  });
  it("wechselt von einer Liste zu einer Anzahl", () => {
    const intent = resolve("Und wie viele davon?");
    expect(intent.type).toBe(IntentTypes.GEO_COUNT);
    expect(intent.params.categoryNorm).toBe("amenity:hospital");
  });
  it("wechselt von einer Anzahl zu einer Liste", () => {
    const intent = resolve("Und liste alle davon.", [{question:"Wie viele Kliniken gibt es in Wien?", answer:"Fünf"}]);
    expect(intent.type).toBe(IntentTypes.GEO_LIST);
    expect(intent.params.categoryNorm).toBe("amenity:hospital");
  });
  it("übernimmt bei einer expliziten Folgefrage keine alte Kategorie", () => {
    const intent = resolve("Und wie viele Gebäude gibt es dort?");
    expect(intent.type).toBe(IntentTypes.GEO_COUNT);
    expect(intent.params.docTypeFilter).toBe("building");
    expect(intent.params.categoryNorm).toBeNull();
  });
  it("behält bei elliptischen Anzahlfragen den zuletzt genannten Dokumenttyp", () => {
    for (const [noun, type] of [["Gebäude", "building"], ["Adressen", "address"]]) {
      const intent = resolve("Und wie viele davon?", [...history, {question:`Und wie viele ${noun} gibt es dort?`, answer:"Fünf"}]);
      expect(intent.type).toBe(IntentTypes.GEO_COUNT);
      expect(intent.params.docTypeFilter).toBe(type);
      expect(intent.params.categoryNorm).toBeNull();
    }
  });
  it("ersetzt den bisherigen Dokumenttyp durch eine neue POI-Kategorie", () => {
    const intent = resolve("Und wie viele Apotheken gibt es dort?", [{question:"Wie viele Gebäude gibt es in Wien?", answer:"Fünf"}]);
    expect(intent.params.docTypeFilter).toBe("poi");
    expect(intent.params.categoryNorm).toBe("amenity:pharmacy");
  });
  it("wechselt bei einer elliptischen Objektfrage von Adressen zu Gebäuden", () => {
    const intent = resolve("Und Gebäude dort?", [{question:"Wie viele Adressen gibt es in Wien?", answer:"Fünf"}]);
    expect(intent.type).toBe(IntentTypes.GEO_COUNT);
    expect(intent.params.docTypeFilter).toBe("building");
    expect(intent.params.categoryNorm).toBeNull();
  });
  it("übernimmt Radius und explizite Koordinaten in die SQL-Anzahl und zählt mehr als die Vorschau", async () => {
    const question = "Und wie viele davon?";
    const turns = contextualChatQuestions(question, [{question:"Liste alle Kliniken im Umkreis von 5 km um 46.62, 14.31.", answer:"Liste"}]);
    const query = turns.join("\n");
    const intent = detectContextualIntent(query, turns);
    expect(intent.type).toBe(IntentTypes.GEO_COUNT);
    expect(intent.params.radiusM).toBe(5000);
    listPoi.mockResolvedValueOnce({rows: [], total: 17});
    const result = await handleGeoCount(query, intent.params, {}, {applyBbox:false}, {lat:46.7,lon:14}, {postgisReady:true});
    expect(listPoi).toHaveBeenLastCalledWith(expect.objectContaining({categoryNorms:["amenity:hospital"],radiusM:5000,center:{lat:46.62,lon:14.31},includeTotal:true,limit:5}));
    expect(result.count).toBe(17);
  });
  it("behält Radius im JSONL-Fallback und lässt eine neu genannte globale Suche ihn ablösen", async () => {
    const past = [{question:"Liste alle Kliniken im Umkreis von 5 km.", answer:"Liste"}];
    const turns = contextualChatQuestions("Und wie viele davon?", past);
    const query = turns.join("\n");
    const intent = detectContextualIntent(query, turns);
    getGeoIndex.mockResolvedValueOnce({findByCategoryNorm: async () => [{lat:46.62,lon:14.31},{lat:46.72,lon:14.31}]});
    const result = await handleGeoCount(query, intent.params, {}, {applyBbox:false}, {lat:46.62,lon:14.31});
    expect(result.count).toBe(1);
    expect(resolve("Und wie viele davon österreichweit?", past).params.radiusM).toBeNull();
    expect(resolve("Wie viele Kliniken im Umkreis von 2 km?", []).type).toBe(IntentTypes.GEO_COUNT);
  });
  it("vererbt den vollständigen Infrastrukturfilter bei einer Anzahl im Datenbankmodus", async () => {
    const turns = contextualChatQuestions("Und wie viele davon?", [{question:"Liste kritische Infrastruktur im Einsatzbereich",answer:"Liste"}]);
    const query = turns.join("\n");
    const intent = detectContextualIntent(query, turns);
    expect(intent.type).toBe(IntentTypes.GEO_COUNT);
    expect(intent.params.isCriticalInfra).toBe(true);
    expect(intent.params.categoryNorms).toEqual(expect.arrayContaining(["amenity:hospital","amenity:pharmacy"]));
    listPoi.mockResolvedValueOnce({rows:[],total:99});
    const result = await handleGeoCount(query,intent.params,{}, {applyBbox:true,bbox:[14,46,15,47]}, {lat:46.5,lon:14.5},{postgisReady:true});
    expect(listPoi).toHaveBeenLastCalledWith(expect.objectContaining({categoryNorms:intent.params.categoryNorms,bbox:[14,46,15,47],includeTotal:true}));
    expect(result.count).toBe(99);
    expect(result.isCriticalInfra).toBe(true);
    const newCategory = resolve("Und wie viele Apotheken dort?", [{question:"Liste kritische Infrastruktur im Einsatzbereich",answer:"Liste"}]);
    expect(newCategory.params.categoryNorm).toBe("amenity:pharmacy");
    expect(newCategory.params.categoryNorms).toBeUndefined();
  });
  it("zählt auch im JSONL-Fallback alle Infrastrukturkategorien ohne Listenbegrenzung", async () => {
    const intent = resolve("Und wie viele davon?", [{question:"Liste kritische Infrastruktur im Einsatzbereich",answer:"Liste"}]);
    const findByCategoryNorm = vi.fn(async () => Array.from({length:60},()=>({lat:46.5,lon:14.5})));
    getGeoIndex.mockResolvedValueOnce({findByCategoryNorm});
    const result = await handleGeoCount("Und wie viele davon?",intent.params,{}, {applyBbox:false}, {lat:46.5,lon:14.5});
    expect(findByCategoryNorm).toHaveBeenCalledTimes(intent.params.categoryNorms.length);
    expect(findByCategoryNorm).toHaveBeenCalledWith(expect.any(String),expect.objectContaining({limit:Number.MAX_SAFE_INTEGER}));
    expect(result.count).toBe(intent.params.categoryNorms.length*60);
    expect(resolve("Wie viele Objekte der kritischen Infrastruktur?",[]).type).toBe(IntentTypes.GEO_COUNT);
  });
  it("wechselt von Infrastruktur-Anzahl zu einer Liste mit der selben Kategoriegruppe", () => {
    const past = [{question:"Wie viele Objekte der kritischen Infrastruktur gibt es im Einsatzbereich?",answer:"20"}];
    const intent = resolve("Und liste alle davon.",past);
    expect(intent.type).toBe(IntentTypes.GEO_LIST);
    expect(intent.params.isCriticalInfra).toBe(true);
    expect(intent.params.categoryNorms).toEqual(expect.arrayContaining(["amenity:hospital","amenity:pharmacy"]));
  });
  it("löst neue Ortsangabe vor älteren Koordinaten auf", async () => {
    const previous = "Liste Kliniken im Umkreis von 5 km um 46.62, 14.31.";
    const current = "Und Apotheken 2 km um Wien, bitte.";
    geocodeAddress.mockResolvedValueOnce([{lat:48.2,lon:16.37}]);
    expect(await resolveRadiusCenter([current,previous],{}, {lat:46.5,lon:14.5})).toEqual({lat:48.2,lon:16.37});
    expect(geocodeAddress).toHaveBeenLastCalledWith("Wien",{applyBbox:false});
    expect(await resolveRadiusCenter(["Und 2 km im Umkreis?",previous],{}, {lat:46.5,lon:14.5})).toEqual({lat:46.62,lon:14.31});
  });
  it("erhält den neuen Radius und die neue Kategorie", () => {
    const intent = resolve("Und Apotheken im Umkreis von 5 km?");
    expect(intent.type).toBe(IntentTypes.GEO_RADIUS);
    expect(intent.params.radius).toBe(5);
    expect(intent.params.categoryNorm).toBe("amenity:pharmacy");
  });
  it("erhält die aktuelle unabhängige Frage", () => {
    expect(resolve("Welche Aufgaben sind offen?").params.categoryNorm).toBeUndefined();
  });
  it("vererbt bei der elliptischen Kategoriefrage die passende Operation", () => {
    expect(resolve("Und Apotheken dort?").params.categoryNorm).toBe("amenity:pharmacy");
  });
});

 describe("Explizite Bezirksabfragen", () => {
  it("erkennt mehrteilige Bezirksnamen unabhängig von Großschreibung des Wortes Bezirk", () => {
    for (const prefix of ["Bezirk", "bezirk"]) expect(resolveContextualDistrict([`Liste Krankenhäuser im ${prefix} Sankt Veit an der Glan`])).toBe("Sankt Veit an der Glan");
  });
  it("vererbt den Bezirk nur bis zu einem expliziten Gebietswechsel", () => {
    const original = "Liste Krankenhäuser im Bezirk Feldkirchen";
    expect(resolveContextualDistrict(["Und wie viele davon?",original])).toBe("Feldkirchen");
    expect(resolveContextualDistrict(["Liste Krankenhäuser im Einsatzbereich",original])).toBeNull();
    expect(resolveContextualDistrict(["Liste Krankenhäuser in der Gemeinde Villach",original])).toBeNull();
  });
  it("zählt POIs im Bezirk ohne Einsatz-BBOX", async () => {
    listPoi.mockResolvedValueOnce({rows:[],total:123});
    const result = await handleGeoCount("Wie viele Krankenhäuser?",{categoryNorm:"amenity:hospital"}, {}, {applyBbox:true,bbox:[14,46,15,47]}, {lat:46.7,lon:14}, {postgisReady:true,districtName:"Feldkirchen"});
    expect(listPoi).toHaveBeenLastCalledWith(expect.objectContaining({districtName:"Feldkirchen",bbox:null,includeTotal:true,strict:true}));
    expect(result.count).toBe(123);
    expect(result.scope).toBe("Bezirk Feldkirchen");
  });
});

it("uses only the current explicit page and defaults to page one", () => {
  expect(geoListPage(["Seite 2", "Liste alle Krankenhäuser"])).toBe(2);
  expect(geoListPage(["Liste Apotheken", "Seite 3"])).toBe(1);
  expect(geoListPage(["Seite 0"])).toBe(1);
});

it("erhält bei Seitenfolgefragen den Listenintent, die Kategorie und das Gebiet", () => {
  const turns = contextualChatQuestions("Seite 2", [{question:"Liste Krankenhäuser im Bezirk Feldkirchen",answer:"Ergebnisse"}]);
  expect(turns).toEqual(["Seite 2","Liste Krankenhäuser im Bezirk Feldkirchen"]);
  const intent=detectContextualIntent(turns.join("\n"),turns);
  expect(intent.type).toBe(IntentTypes.GEO_LIST);
  expect(intent.params.categoryNorm).toBe("amenity:hospital");
  expect(resolveContextualDistrict(turns)).toBe("Feldkirchen");
  expect(geoListPage(turns)).toBe(2);
});

 describe("Automatische GEO-Inventarabfragen", () => {
  it.each(["Kritische Infrastruktur", "Kritische Infrastruktur im Bezirk Feldkirchen", "Krankenhäuser im Bezirk Feldkirchen", "Apotheken in der Gemeinde Feldkirchen", "Feuerwehren im Einsatzgebiet"])("erkennt %s ohne Listenbefehl", question => {
    expect(hasGeoContext(question)).toBe(true);
    expect(detectIntent(question).type).toBe(IntentTypes.GEO_LIST);
  });
  it.each(["Welche kritische Infrastruktur ist aktuell betroffen?", "Welche Krankenhäuser im Bezirk Feldkirchen sind beeinträchtigt?", "Gibt es Ausfälle bei Wasserwerken?"])("behandelt %s als Lagefrage", question => {
    expect(hasGeoContext(question + "\nListe kritische Infrastruktur im Bezirk Feldkirchen")).toBe(false);
    expect(detectIntent(question).type).toBe(IntentTypes.SESSION);
  });
});

 describe("GEO Ortsnamen und Gebietswechsel", () => {
  it.each(["Feldkirchen", "Kirchberg", "Bankgasse", "Postgasse"])("verwechselt %s nicht mit POI-Kategorien", name => {
    expect(detectIntent("Bezirk " + name).type).toBe(IntentTypes.SEMANTIC);
  });
  it.each(["Altenwohnheime", "Pflegeheime", "Seniorenwohnheime"])("erkennt %s im Bezirk", noun => {
    const intent = detectIntent("Liste die " + noun + " im Bezirk Feldkirchen auf");
    expect(intent.type).toBe(IntentTypes.GEO_LIST);
    expect(intent.params.categoryNorm).toBe("amenity:social_facility");
  });
  it("erhält kritische Infrastruktur beim reinen Gebietswechsel", () => {
    const turns = contextualChatQuestions("im Bezirk feldkirchen", [{question:"Liste die kritische Infrastruktur in Feldkirchen auf",answer:"Liste"}]);
    expect(turns).toHaveLength(2);
    const intent = detectContextualIntent(turns.join("\n"), turns);
    expect(intent.type).toBe(IntentTypes.GEO_LIST);
    expect(intent.params.isCriticalInfra).toBe(true);
    expect(intent.params.categoryNorms).toContain("amenity:hospital");
    expect(resolveContextualDistrict(turns, ["Feldkirchen"])).toBe("Feldkirchen");
  });
  it("erkennt Krankenhäuser trotz Umlaut und Mehrzahl", () => {
    expect(detectIntent("Krankenhäuser im Bezirk Feldkirchen").params.categoryNorm).toBe("amenity:hospital");
  });
});

 describe("GEO-Nachfragen ohne erfundene Treffer", () => {
  it.each(["Gibt es weitere?", "Welche noch?", "Weitere?"])("bindet %s an die DB-Kategorie", question => {
    const turns = contextualChatQuestions(question, [{question:"Liste Altenwohnheime im Bezirk Feldkirchen auf",answer:"Unverifizierter früherer Text"}]);
    expect(hasGeoContext(turns.join("\n"))).toBe(true);
    const intent = detectContextualIntent(turns.join("\n"), turns);
    expect(intent.type).toBe(IntentTypes.GEO_LIST);
    expect(intent.params.categoryNorm).toBe("amenity:social_facility");
    expect(resolveContextualDistrict(turns)).toBe("Feldkirchen");
  });
});

it("resolves newest explicit municipality before older generic location", () => {
  expect(resolveContextualMunicipality(["Gemeinde Villach", "Liste alle Kliniken in Wien."])).toBe("Villach");
  expect(resolveContextualMunicipality(["Liste alle Kliniken in der Gemeinde Villach"])).toBe("Villach");
  expect(resolveContextualMunicipality(["im Einsatzbereich", "Liste alle Kliniken in Wien."])).toBeNull();
  expect(resolveContextualMunicipality(["im Bezirk Feldkirchen", "Liste alle Kliniken in Wien."])).toBeNull();
});

it("routes eingeschränkt erreichbare Einrichtungen to the operational situation", () => {
  const question = "Welche Apotheken im Bezirk Feldkirchen sind eingeschränkt erreichbar?";
  expect(hasGeoContext(question)).toBe(false);
  expect(detectIntent(question).type).toBe(IntentTypes.SESSION);
});

it("preserves category filters for common compound nouns", () => {
  expect(detectIntent("Wo ist die nächste Bankfiliale?").params.categoryNorm).toBe("amenity:bank");
  expect(detectIntent("Feuerwehrhäuser im Bezirk Feldkirchen").params.categoryNorm).toBe("amenity:fire_station");
});

it("erkennt POI-Kategorien nicht innerhalb von Ortsnamen und erkennt echte Pluralformen", () => {
  const district = resolve("Seite 2", [{question:"Liste Krankenhäuser im Bezirk Feldkirchen",answer:"Ergebnisse"}]);
  expect(district.params.categoryNorm).toBe("amenity:hospital");
  const clinics = resolve("Liste Kliniken in Feldkirchen", []);
  expect(clinics.params.categoryNorm).toBe("amenity:hospital");
  const churches = resolve("Liste Kirchen in Wien", []);
  expect(churches.params.categoryNorm).toBe("amenity:place_of_worship");
});

it("erkennt österreichische zusammengesetzte Infrastrukturbegriffe", () => {
  expect(resolve("Wie viele Polizeiinspektionen gibt es in Wien?", []).params.categoryNorm).toBe("amenity:police");
  expect(resolve("Liste Feuerwehrhäuser in Feldkirchen", []).params.categoryNorm).toBe("amenity:fire_station");
});

describe("Ressourcensuche ohne Teilwortkollision", () => {
  it.each(["Krankenhäuser", "Krankenhaeuser", "Krankenhaus"])("erkennt %s als Infrastruktur statt Kran", noun => {
    const intent = detectIntent(noun + " im Bezirk Feldkirchen");
    expect(intent.type).toBe(IntentTypes.GEO_LIST);
    expect(intent.params.categoryNorm).toBe("amenity:hospital");
  });
  it.each([["Kran", "kran"], ["Kräne", "kran"], ["Mobilkräne", "kran"], ["Minibagger", "bagger"], ["Busse", "bus"], ["Reisebusse", "reisebus"], ["Baufirmen", "baufirma"], ["Notstromaggregate", "aggregate"]])("erkennt echte Ressource %s", (noun, expected) => {
    const intent = detectIntent(noun + " im Bezirk Feldkirchen");
    expect(intent.type).toBe(IntentTypes.GEO_PROVIDER_SEARCH);
    expect(intent.params.searchTerm).toBe(expected);
  });
});

describe("Explizit unbegrenzte geografische Bestandsabfrage", () => {
  it("unterscheidet geografische Einschränkung von betrieblichen Einschränkungen", async () => {
    const {detectExplicitScope,shouldApplyGeoFence}=await import("../server/rag/geo_scope.js");
    const query="Zeige Krankenhäuser ohne Einschränkung auf den Einsatzbereich.";
    const intent=detectIntent(query),explicitScope=detectExplicitScope(query);
    expect(intent.type).toBe(IntentTypes.GEO_LIST);
    expect(explicitScope.mode).toBe("GLOBAL");
    expect(shouldApplyGeoFence({question:query,intent:intent.type,hasGeoContext:hasGeoContext(query),explicitScope})).toBe(false);
    expect(detectIntent("Welche Krankenhäuser sind eingeschränkt oder gesperrt?").type).toBe(IntentTypes.SESSION);
    expect(detectIntent("Welche Krankenhäuser sind eingeschränkt, ohne Einschränkung auf den Einsatzbereich?").type).toBe(IntentTypes.SESSION);
  });
  it("erkennt unregelmäßige Plurale als vollständige POI-Begriffe", () => {
    for(const [name,norm] of [
      ["Notunterkünfte","amenity:shelter"],["Gemeindezentren","amenity:community_centre"],
      ["Kindergärten","amenity:kindergarten"],["Campingplätze","tourism:camp_site"],
      ["Postämter","amenity:post_office"],["Parkplätze","amenity:parking"]
    ]){
      expect(detectIntent("Liste "+name+" im Einsatzbereich.")).toMatchObject({type:IntentTypes.GEO_LIST,params:{categoryNorm:norm}});
    }
  });
});

describe("„nächste …“ nur mit Ortsbezug als Ortssuche", () => {
  it.each(["nächstes Krankenhaus", "Wo ist die nächste Feuerwehr?", "Was liegt in der Nähe von Feldkirchen?", "Wo ist der nächste Sammelplatz?",
    "Nächster Hydrant bei Hauptstraße 12", "Entfernung zum nächsten Hydranten", "Welche Apotheke ist am nächsten zum Standort?", "naechste Tankstelle"])("Geo: %s", question => {
    expect(detectIntent(question).type).toMatch(/^geo_/);
    expect(hasGeoContext(question)).toBe(true);
  });
  it.each(["Was gehört in eine Übergabe an die nächste Schicht?", "Was ist der nächste Schritt im Führungsverfahren?", "Welche sind die nächsten Maßnahmen?",
    "Was gehört in den nächsten Lagevortrag?", "nächster Lagevortrag", "Nächste Maßnahmen bei Hochwasser", "Wie geht es im nächsten Takt weiter?"])("keine Geo-Suche: %s", question => {
    expect(detectIntent(question).type).toBe(IntentTypes.SEMANTIC);
  });
  it("„nächste“ allein aktiviert keinen Geo-Kontext", () => {
    expect(hasGeoContext("Übergabe an die nächste Schicht")).toBe(false);
  });
});
