// „Keine Fundstelle“ entscheidet ESAS anhand des Suchkontexts, nicht das Modell.
import fs from "node:fs";
import { describe, it, expect, vi, afterEach } from "vitest";
import { buildUserPromptChat, NO_KNOWLEDGE_HIT } from "../server/prompts.js";
import { callLLMForChat } from "../server/llm_client.js";

const search = vi.hoisted(() => ({ context: "" }));
vi.mock("../server/rag/query_router.js", async importOriginal => ({ ...(await importOriginal()),
  getEnhancedContext: async () => ({ context: search.context, intent: { type: "semantic", confidence: 0.5 }, bboxFilter: null, stats: { contextLength: search.context.length } }) }));
vi.mock("../server/disaster_context.js", async importOriginal => ({ ...(await importOriginal()), getFilteredDisasterContextSummary: async () => ({ summary: "" }) }));
vi.mock("../server/llm_feedback.js", async importOriginal => ({ ...(await importOriginal()), getLearnedResponsesContext: async () => "" }));
vi.mock("../server/database_registry.js", async () => {
  const { readFileSync } = await import("node:fs");
  const templates = JSON.parse(readFileSync(new URL("../../server/db/seeds/prompt-templates.json", import.meta.url), "utf8"));
  return { chatbotDatabaseRegistry: { geoPool: null, configPool: { query: async sql => ({ rows: [{ settings: sql.includes("prompt_templates")
    ? templates : { tasks: { chat: { model: "m" }, default: { model: "m" } } } }] }) } } };
});

const seed = JSON.parse(fs.readFileSync(new URL("../../server/db/seeds/prompt-templates.json", import.meta.url), "utf8"));
const prompt = context => buildUserPromptChat("Frage?", context, "", "", { templates: seed, experimental: false });

describe("Chat-Prompt mit und ohne Fundstellen", () => {
  it("enthält bei vorhandenen Fundstellen keinen Satz „keine Fundstelle“", async () => {
    const text = await prompt("[rollen_S4_Versorgung.json|0.80]\nS4 organisiert die Verpflegung.");
    expect(text).toContain("S4 organisiert die Verpflegung.");
    expect(text).not.toMatch(/keine\s+Fundstelle/i);
  });
  it.each(["", "  \n", null, undefined])("setzt ohne Fundstellen den festen Text (%j)", async context => {
    const text = await prompt(context);
    expect(text.split("WISSEN AUS DER KNOWLEDGE-BASE:")[1]).toContain(NO_KNOWLEDGE_HIT);
    expect(text).toContain("Zitate, Paragraphen und Seitenzahlen nur, wenn sie in diesem Abschnitt wörtlich vorkommen, sonst keine");
  });
});

describe("Hinweis an den Benutzer", () => {
  afterEach(() => vi.unstubAllGlobals());
  const ask = async (context, stream) => {
    search.context = context;
    const tokens = [];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ message: { content: "Antwort." }, done: true }) + "\n", { status: 200 })));
    const answer = await callLLMForChat({ question: "Frage?", stream, onToken: token => tokens.push(token) });
    return stream ? tokens.join("") : answer;
  };
  it.each([false, true])("ESAS ergänzt ihn nur ohne Fundstellen (Streaming: %s)", async stream => {
    expect(await ask("", stream)).toBe(`Antwort.\n\nHinweis: ${NO_KNOWLEDGE_HIT}`);
    expect(await ask("[datei.txt|0.80]\nText", stream)).toBe("Antwort.");
  });
});

describe("Rollendateien der Wissensbasis", () => {
  const dir = new URL("../knowledge/", import.meta.url);
  it("sind gültiges JSON und verwenden einheitlich LtStb", () => {
    const files = fs.readdirSync(dir).filter(name => /^rollen_.*\.json$/.test(name));
    expect(files.length).toBe(8);
    for (const name of files) {
      const text = fs.readFileSync(new URL(name, dir), "utf8");
      expect(JSON.parse(text).roleId, name).toBeTruthy();
      expect(text, name).not.toMatch(/LdStb/i);
    }
  });
});
