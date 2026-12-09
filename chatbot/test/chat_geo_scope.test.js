import { describe, it, expect, vi } from "vitest";
import { contextualChatQuestions } from "../server/chat_history.js";
import { detectContextualScope, shouldApplyGeoFence } from "../server/rag/geo_scope.js";

vi.mock("../server/einfo_io.js", () => ({ readCoreInputs: vi.fn() }));
vi.mock("../server/logger.js", () => ({ logDebug: vi.fn() }));

const global = { question: "Welche Krankenhäuser gibt es österreichweit?", answer: "Liste" };
const local = { question: "Und welche im Einsatzgebiet?", answer: "Lokale Liste" };
const followup = "Und welche davon haben eine Notaufnahme?";
function resolve(question, history) {
  const questions = contextualChatQuestions(question, history);
  const scope = detectContextualScope(questions);
  return [scope.mode, shouldApplyGeoFence({ question: questions.join("\n"), hasGeoContext: true, explicitScope: scope })];
}

describe("Geografischer Gesprächskontext", () => {
  it("vererbt österreichweite Suche ohne Einsatz-BBox", () => {
    expect(resolve(followup, [global])).toEqual(["GLOBAL", false]);
  });
  it("übernimmt den jüngsten ausdrücklich lokalen Suchbereich", () => {
    expect(resolve(followup, [global, local])).toEqual(["LOCAL", true]);
  });
  it("lässt einen neuen ausdrücklichen Suchbereich den alten ersetzen", () => {
    expect(resolve("Und welche davon bundesweit?", [global, local])).toEqual(["GLOBAL", false]);
    expect(resolve("Und welche davon im Einsatzgebiet?", [global])).toEqual(["LOCAL", true]);
  });
  it("vererbt keine Einschränkung an eine unabhängige Frage", () => {
    expect(resolve("Wo sind die Apotheken?", [global])).toEqual(["AUTO", true]);
  });
  it("verwendet keinen Suchbereich aus einer nicht verifizierten Antwort", () => {
    expect(resolve(followup, [{ question: "Welche Krankenhäuser gibt es?", answer: "Österreichweit" }])).toEqual(["AUTO", true]);
  });
});
