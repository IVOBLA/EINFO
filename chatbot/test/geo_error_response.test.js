// Lage-Chat: feste Geo-Fehler erreichen den Anwender, unbekannte nur das Serverlog. Dazu der Cache der Namenslisten.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GEO_ERROR_CODES, GEO_QUERY_FAILED, geoError } from "../server/geo/geo_errors.js";

const { query, enhanced, logError } = vi.hoisted(() => ({ query: vi.fn(), enhanced: vi.fn(), logError: vi.fn() }));
vi.mock("../../server/db/registry.mjs", async (original) => ({ ...(await original()), readDatabaseBootstrap: vi.fn() }));
vi.mock("../server/database_registry.js", () => ({ chatbotDatabaseRegistry: { geoPool: { query }, configPool: { query: vi.fn(async () => ({ rows: [{ settings: {} }] })) } } }));
vi.mock("../server/logger.js", async (original) => ({ ...(await original()), logDebug: vi.fn(), logError, logInfo: vi.fn() }));
vi.mock("../server/analysis_config_db.js", () => ({ readAiAnalysisConfig: async () => ({}) }));
vi.mock("../server/config.js", async (original) => ({ ...(await original()), getTaskConfig: async () => ({ rag: { enabled: false }, geo: { geoSource: "db" } }) }));
vi.mock("../server/einfo_io.js", async (original) => ({ ...(await original()), readCoreInputs: async () => ({}) }));
vi.mock("../server/geo/postgis_geo.js", async (original) => ({ ...(await original()), isPostgisAvailable: async () => true }));
vi.mock("../server/rag/query_router.js", async (original) => ({ ...(await original()), getEnhancedContext: enhanced }));

describe("Fehlerweg im Lage-Chat", () => {
  const ask = async (error) => {
    enhanced.mockRejectedValueOnce(error);
    const { answerQuestion } = await import("../server/situation_analyzer.js");
    return answerQuestion("Liste die Krankenhäuser im Bezirk Mustrebezirk auf", "S2", "aufgabenboard", null, { mode: "geo" });
  };
  beforeEach(() => logError.mockClear());
  it("zeigt den Vorschlag samt Code", async () => {
    const message = "Bezirk „Mustrebezirk“ nicht gefunden. Meinten Sie „Musterbezirk“?";
    expect(await ask(geoError(GEO_ERROR_CODES.DISTRICT_UNKNOWN, message))).toEqual({ error: message, code: GEO_ERROR_CODES.DISTRICT_UNKNOWN });
    expect(logError).not.toHaveBeenCalled();
  });
  it("meldet unbekannte Ursachen allgemein und protokolliert sie", async () => {
    expect(await ask(new Error("interner Datenbankfehler"))).toEqual({ error: GEO_QUERY_FAILED });
    expect(logError).toHaveBeenCalledWith(GEO_QUERY_FAILED, expect.objectContaining({ error: "Error: interner Datenbankfehler" }));
  });
});

describe("Namenslisten der Geo-Datenbank", () => {
  it("speichert nur gefundene Namen und fragt danach nicht erneut", async () => {
    const { getDistrictNames } = await import("../server/geo/postgis_geo.js");
    query.mockReset().mockResolvedValueOnce({ rows: [{ available: false }] });
    expect(await getDistrictNames()).toBeNull();
    query.mockRejectedValueOnce(new Error("offline"));
    expect(await getDistrictNames()).toBeNull();
    query.mockResolvedValueOnce({ rows: [{ available: true }] }).mockResolvedValueOnce({ rows: [{ name: "Musterbezirk" }] });
    expect(await getDistrictNames()).toEqual(["Musterbezirk"]);
    const calls = query.mock.calls.length;
    expect(await getDistrictNames()).toEqual(["Musterbezirk"]);
    expect(query.mock.calls.length).toBe(calls);
  });
});
