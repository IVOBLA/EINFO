// Text der Geo-Treffer für das Modell. Alle Orte sind fiktiv.
import { describe, expect, it } from "vitest";
import { formatPoiContext, formatProviderContext } from "../server/geo/geo_context_formatter.js";
import { ROLE_DESCRIPTIONS } from "../server/prompts.js";
import { getEnhancedContext } from "../server/rag/query_router.js";
import { fictionalGeoSource } from "../../modules/ki-benchmark/geoProvider.mjs";

const row = { name: "Hotel Muster", category_norm: "tourism:hotel", lat: 46.72, lon: 14.12, distance_m: 4000 };

describe("Geo-Treffer im Prompt", () => {
  it.each([[formatPoiContext], [formatProviderContext]])("bezeichnet die Entfernung", (format) => {
    const text = format([row, { ...row, distance_m: 563 }, { ...row, distance_m: null }]);
    expect(text).toContain("  Entfernung vom Bezugspunkt: 4,0 km\n");
    expect(text).toContain("  Entfernung vom Bezugspunkt: 563 m\n");
    expect(text.match(/Entfernung/g)).toHaveLength(2);
    expect(text).not.toMatch(/\(\d/);
  });

  const corpus = [["in", 46.72, 14.12], ["out", 46.98, 14.65]].map(([id, lat, lon]) => ({ id, lat, lon, category: "tourism:hotel", text: "Hotel " + id }));
  const ask = async (question) => (await getEnhancedContext(question, { scopeQuestions: [question], taskType: "chat", bbox: [14, 46.6, 14.3, 46.9],
    isolated: { taskConfig: { rag: {}, geo: { geoSource: "db" } }, geo: fictionalGeoSource({ corpus }) } })).context;
  it("Liste ohne Einschränkung: Treffer außerhalb gehören ausdrücklich dazu", async () => {
    const text = await ask("Zeige Hotels ohne Einschränkung auf den Einsatzbereich");
    expect(text).toContain("Suchbereich: gesamter Datenbestand, nicht auf den Einsatzbereich beschränkt");
    expect(text).toContain("Alle folgenden Treffer gehören zur Antwort, auch jene außerhalb des Einsatzbereichs.");
    expect(text).toContain("Hotel in");
    expect(text).toContain("Hotel out");
  });
  it("Liste im Einsatzbereich enthält nur Treffer dort", async () => {
    const text = await ask("Liste Hotels ausschließlich im Einsatzbereich");
    expect(text).toContain("Suchbereich: nur Einsatzbereich\n");
    expect(text).toContain("Alle folgenden Treffer gehören zur Antwort.\n");
    expect(text).not.toContain("Hotel out");
  });
  it("verlangt bei der Suche nach dem nächsten Objekt nicht alle Treffer", () => {
    expect(formatPoiContext([row], { type: "geo_nearest_poi", scope: "nächstgelegen" })).not.toContain("Alle folgenden Treffer");
  });
});

it("LtStb ist Leiter der Stabsarbeit, nicht der Einsatzleitung", () => {
  expect(ROLE_DESCRIPTIONS.LTSTB).toMatch(/^Leiter der Stabsarbeit/);
  expect(ROLE_DESCRIPTIONS.LTSTB).not.toMatch(/Technische[rn]? Einsatzleitung|Evakuierungsanordnung/);
});
