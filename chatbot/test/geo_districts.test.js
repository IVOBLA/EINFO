// Bezirks- und Gemeindenamen im Lage-Chat. Bezirksliste: öffentliche Namen; Bestand und Gemeinden sind fiktiv.
import { afterEach, describe, expect, it, vi } from "vitest";
import { districtInText, foldPlaceName, similarPlaceNames } from "../server/geo/place_names.js";
import { editDistance } from "../../server/utils/textMatch.mjs";
import { GEO_ERROR_CODES, GEO_QUERY_FAILED, geoError, geoErrorMessage } from "../server/geo/geo_errors.js";
import { getEnhancedContext, resolveContextualDistrict, resolveDistrictReference } from "../server/rag/query_router.js";
import { fictionalGeoSource } from "../../modules/ki-benchmark/geoProvider.mjs";

const DISTRICTS = ["Bezirk Feldkirchen", "Sankt Veit an der Glan", "Villach", "Villach-Land", "Völkermarkt", "Spittal an der Drau"];

describe("Bezirksname in der Frage", () => {
  it.each(["Liste die Krankenhäuser im Bezirk auf", "im Bezirk bitte", "im ganzen Bezirk", "Zeige im Bezirk Krankenhäuser",
    "Welche Apotheken gibt es im Bezirk?", "im Bezirk, bitte alle", "im Bezirk vorhandene Apotheken"])("„%s“ enthält keinen Namen", (question) => {
    expect(resolveContextualDistrict([question], DISTRICTS)).toBeNull();
    expect(resolveContextualDistrict([question])).toBeNull();
    expect(resolveDistrictReference([question], DISTRICTS)).toEqual({ unnamed: "own" });
  });
  it.each([["im Bezirk Feldkirchen", "Bezirk Feldkirchen"], ["im bezirk feldkirchen", "Bezirk Feldkirchen"], ["im Bezirk Sankt Veit an der Glan", "Sankt Veit an der Glan"],
    ["im Bezirk St. Veit an der Glan auf", "Sankt Veit an der Glan"], ["im Bezirk Voelkermarkt", "Völkermarkt"], ["im Bezirk Villach Land", "Villach-Land"],
    ["im Bezirk Villach auf", "Villach"], ["im Bezirk „Feldkirchen“", "Bezirk Feldkirchen"], ["Bezirk: Villach", "Villach"]])("„%s“ → %s", (question, name) => {
    expect(resolveContextualDistrict([question], DISTRICTS)).toBe(name);
  });
  it("verlangt ohne Bezirksliste einen Großbuchstaben", () => {
    expect(resolveContextualDistrict(["im Bezirk Sankt Veit an der Glan auf"])).toBe("Sankt Veit an der Glan");
    expect(resolveContextualDistrict(["im bezirk feldkirchen"])).toBeNull();
    expect(resolveContextualDistrict(["im Bezirk Auf"])).toBeNull();
  });
  it("erkennt Tippfehler, auch mit folgender Objektart", () => {
    for (const question of ["im Bezirk Fekdkirchen", "im bezirk fekdkirchen", "im Bezirk Fekdkirchen Krankenhäuser"])
      expect(districtInText(question, DISTRICTS).unknown.toLowerCase()).toBe("fekdkirchen");
    expect(districtInText("im Bezirk Musterland", DISTRICTS)).toEqual({ unknown: "Musterland" });
  });
  it("verwechselt einen falsch geschriebenen längeren Namen nicht mit dem kürzeren", () => {
    for (const name of ["Villach-Lnad", "Villach Lnad", "villach-lnad", "villach lnad"]) {
      const { unknown } = districtInText(`Liste die Krankenhäuser im Bezirk ${name} auf`, DISTRICTS);
      expect(similarPlaceNames(unknown, DISTRICTS), name).toContain("Villach-Land");
    }
    expect(districtInText("im Bezirk Villach-Xyzdorf", DISTRICTS)).toEqual({ unknown: "Villach-Xyzdorf" });
    for (const question of ["im Bezirk Villach Krankenhäuser", "im Bezirk Villach an", "im Bezirk Villach und Umgebung"])
      expect(districtInText(question, DISTRICTS), question).toEqual({ name: "Villach" });
    expect(districtInText("im Bezirk Sankt Veit an der Glan auf", DISTRICTS)).toEqual({ name: "Sankt Veit an der Glan" });
  });
  it("erkennt jeden Bezirk der Liste vor beliebigem Folgetext", () => {
    for (const name of DISTRICTS) {
      const label = name.replace(/^Bezirk /, "");
      for (const spelling of [label, label.toLowerCase(), label.replaceAll("-", " "), label.replace("Sankt", "St."), label.replace("ö", "oe")])
        for (const suffix of ["", " auf", "?", ", bitte", " Krankenhäuser", " und Umgebung", " - bitte"])
          expect(districtInText(`Liste die Krankenhäuser im Bezirk ${spelling}${suffix}`, DISTRICTS), spelling + suffix).toEqual({ name });
    }
  });
  it("setzt für einen unbekannten kleingeschriebenen Namen nie den eigenen Bezirk ein", () => {
    expect(districtInText("Liste die Krankenhäuser im bezirk graz auf", DISTRICTS)).toEqual({ unknown: "graz" });
    expect(districtInText("Liste die Krankenhäuser im bezirk graz auf", null)).toEqual({ unnamed: "other" });
  });
  it("bezieht „jeder“ und „anderer Bezirk“ nicht auf den eigenen", () => {
    expect(districtInText("Krankenhäuser in jedem Bezirk", DISTRICTS)).toEqual({ unnamed: "other" });
    expect(districtInText("Krankenhäuser im benachbarten Bezirk", DISTRICTS)).toEqual({ unnamed: "other" });
    expect(districtInText("Aufgaben der Bezirkshauptmannschaft", DISTRICTS)).toBeNull();
  });
});

describe("Ähnlichkeitssuche", () => {
  it("rechnet Vertauschungen als einen Fehler und gleicht Umlaute an", () => {
    expect(editDistance("vilalch", "villach")).toBe(1);
    expect(foldPlaceName("St. Völk-Straß")).toBe("sankt voelk strass");
  });
  it("beachtet die Grenzen und nennt höchstens drei Namen", () => {
    expect(similarPlaceNames("Fekdkirchen", DISTRICTS)).toEqual(["Feldkirchen"]);
    expect(similarPlaceNames("Fxxxkirchen", DISTRICTS)).toEqual([]);
    expect(similarPlaceNames("Lyyz", ["Linz"])).toEqual([]);
    expect(similarPlaceNames("Lynz", ["Linz"])).toEqual(["Linz"]);
    expect(similarPlaceNames("Musterdorf", ["Musterdorfa", "Musterdorfb", "Musterdorfc", "Musterdorfd"])).toHaveLength(3);
    expect(similarPlaceNames("Sankt Veit", DISTRICTS)).toEqual(["Sankt Veit an der Glan"]);
  });
});

describe("Abfrage mit fiktivem Bestand", () => {
  const row = (id, district, municipality) => ({ id, district, municipality, category: "amenity:hospital", lat: 46.7, lon: 14.1, text: "Klinik " + id });
  const corpus = [row("a", "Musterbezirk", "Musterdorf"), row("b", "Musterbezirk", "Beispielhausen"), row("c", "Anderland", "Anderdorf")];
  const ask = (question, extra = {}) => {
    const geo = { ...fictionalGeoSource({ corpus, ...extra }) };
    geo.listPoi = vi.fn(geo.listPoi);
    return { geo, result: getEnhancedContext(question, { scopeQuestions: [question], taskType: "chat", bbox: [14, 46.6, 14.3, 46.9],
      isolated: { taskConfig: { rag: {}, geo: { geoSource: "db" } }, geo } }) };
  };
  it("verwendet für „im Bezirk“ den eigenen Bezirk und nennt ihn", async () => {
    const { data } = await ask("Liste die Krankenhäuser im Bezirk auf", { ownDistrict: "musterbezirk" }).result;
    expect(data.locations.map((item) => item.osm_id).sort()).toEqual(["a", "b"]);
    expect(data.scope).toBe("Bezirk Musterbezirk (eigener Bezirk)");
    const count = await ask("Wie viele Krankenhäuser gibt es im Bezirk?", { ownDistrict: "Musterbezirk" }).result;
    expect(count.data).toMatchObject({ count: 2, scope: "Bezirk Musterbezirk (eigener Bezirk)" });
  });
  it("kennzeichnet einen genannten Bezirk nicht als eigenen", async () => {
    const { data } = await ask("Liste die Krankenhäuser im Bezirk Anderland auf", { ownDistrict: "Musterbezirk" }).result;
    expect(data.scope).toBe("Bezirk Anderland");
    expect(data.locations.map((item) => item.osm_id)).toEqual(["c"]);
  });
  it.each([
    ["Liste die Krankenhäuser im Bezirk auf", {}, GEO_ERROR_CODES.DISTRICT_UNSPECIFIED, "Welcher Bezirk ist gemeint?"],
    ["Liste die Krankenhäuser in jedem Bezirk auf", { ownDistrict: "Musterbezirk" }, GEO_ERROR_CODES.DISTRICT_UNSPECIFIED, "Welcher Bezirk ist gemeint?"],
    ["Liste die Krankenhäuser im Bezirk Mustrebezirk auf", {}, GEO_ERROR_CODES.DISTRICT_UNKNOWN, "Bezirk „Mustrebezirk“ nicht gefunden. Meinten Sie „Musterbezirk“?"],
    ["Liste die Krankenhäuser im Bezirk Nirgendwo auf", { ownDistrict: "Musterbezirk" }, GEO_ERROR_CODES.DISTRICT_UNKNOWN, "Bezirk „Nirgendwo“ nicht gefunden."],
    ["Liste die Krankenhäuser im Bezirk auf", { ownDistrict: "Mustrebezirk" }, GEO_ERROR_CODES.DISTRICT_UNKNOWN, "Der eigene Bezirk „Mustrebezirk“"],
    ["Liste die Krankenhäuser in der Gemeinde Mustredorf auf", {}, GEO_ERROR_CODES.MUNICIPALITY_UNKNOWN, "Gemeinde „Mustredorf“ nicht eindeutig gefunden. Meinten Sie „Musterdorf“?"],
  ])("„%s“ liefert eine Rückfrage statt einer Liste", async (question, extra, code, message) => {
    const { geo, result } = ask(question, extra);
    await expect(result).rejects.toMatchObject({ code, message: expect.stringContaining(message) });
    expect(geo.listPoi).not.toHaveBeenCalled();
  });
  it("nennt mehrere ähnliche Bezirke", async () => {
    const similar = [row("x", "Neustadt"), row("y", "Neustatt"), row("z", "Neusiedl")];
    await expect(ask("Liste die Krankenhäuser im Bezirk Neustart auf", { corpus: similar }).result).rejects
      .toThrow("Bezirk „Neustart“ nicht gefunden. Meinten Sie „Neustadt“ oder „Neustatt“?");
  });
});

describe("Fehlermeldungen", () => {
  it("zeigt bekannte Codes unverändert und protokolliert sie nicht", () => {
    const log = vi.fn();
    for (const code of Object.values(GEO_ERROR_CODES)) expect(geoErrorMessage(geoError(code, "Text " + code), "Frage", log)).toBe("Text " + code);
    expect(log).not.toHaveBeenCalled();
  });
  it("meldet Unbekanntes allgemein und begrenzt die Frage im Log", () => {
    const log = vi.fn();
    expect(geoErrorMessage(new Error("Bezirksgrenzen fehlen. intern"), "x".repeat(500), log)).toBe(GEO_QUERY_FAILED);
    expect(log.mock.calls[0][1].question).toHaveLength(200);
    expect(log.mock.calls[0][1].error).toContain("intern");
  });
});
