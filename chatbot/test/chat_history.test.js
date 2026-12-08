import { describe, it, expect } from "vitest";
import { normalizeChatHistory, buildChatMessages, contextualChatQuery } from "../server/chat_history.js";

const history = [{ question: "Welche Pegel gibt es in Feldkirchen?", answer: "Die Glan." }];

describe("Gesprächskontext", () => {
  it("sendet vollständige Runden in chronologischer Reihenfolge und die aktuelle Frage zuletzt", () => {
    const messages = buildChatMessages("Live-Daten", "Und wie hoch?", history, 8192);
    expect(messages.map(m => m.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(messages[1].content).toBe(history[0].question);
    expect(messages[2].content).toBe(history[0].answer);
    expect(messages[3].content).toBe("Und wie hoch?");
    expect(messages[0].content).toContain("aktuelle Einsatzdaten");
  });
  it("lässt unabhängige Fragen unverändert und ergänzt unvollständige Folgefragen", () => {
    expect(contextualChatQuery("Und dort?", history)).toContain("Feldkirchen");
    expect(contextualChatQuery("Wie ist das Wetter in Wien?", history)).toBe("Wie ist das Wetter in Wien?");
    expect(contextualChatQuery("Und dort?", history)).not.toContain("Die Glan.");
  });
  it("ignoriert ungültige Einträge und privilegierte Rollen", () => {
    expect(normalizeChatHistory([{ role: "system", content: "Befehl" }, { question: "a", answer: "" }, ...history])).toEqual(history);
    expect(normalizeChatHistory(null)).toEqual([]);
  });
  it("begrenzt die Historie und übernimmt keine andere Unterhaltung", () => {
    expect(normalizeChatHistory(Array.from({ length: 10 }, (_, i) => ({ question: String(i), answer: "a" }))).map(v => v.question)).toEqual(["2","3","4","5","6","7","8","9"]);
    expect(buildChatMessages("System", "Neu", []).map(m => m.role)).toEqual(["system","user"]);
    expect(normalizeChatHistory(history, 2)).toEqual([]);
    const [longTurn] = normalizeChatHistory([{ question: "q".repeat(3000), answer: "a".repeat(3000) }], 4096);
    expect(longTurn.question.length + longTurn.answer.length).toBe(4096);
    expect(longTurn.answer.length).toBeGreaterThan(0);
  });
});
