import {describe, it, expect} from "vitest";
import {contextualChatQuestions} from "../server/chat_history.js";
import {detectContextualIntent, IntentTypes} from "../server/rag/query_router.js";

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
