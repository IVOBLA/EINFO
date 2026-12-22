// „Keine Fundstelle“ entscheidet ESAS anhand des Suchkontexts, nicht das Modell.
import fs from "node:fs";
import { describe, it, expect, vi, afterEach } from "vitest";
import { buildUserPromptChat, NO_KNOWLEDGE_HIT } from "../server/prompts.js";
import { callLLMForChat } from "../server/llm_client.js";

const search = vi.hoisted(() => ({ context: "", hit: null }));
vi.mock("../server/rag/query_router.js", async importOriginal => ({ ...(await importOriginal()),
  getEnhancedContext: async () => ({ context: search.context, knowledgeHit: search.hit, intent: { type: "semantic", confidence: 0.5 }, bboxFilter: null, stats: { contextLength: search.context.length } }) }));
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
  const ask = async (context, stream, hit) => {
    Object.assign(search, { context, hit });
    const tokens = [];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ message: { content: "Antwort." }, done: true }) + "\n", { status: 200 })));
    const answer = await callLLMForChat({ question: "Frage?", stream, onToken: token => tokens.push(token) });
    return stream ? tokens.join("") : answer;
  };
  it.each([false, true])("ESAS ergänzt ihn nur ohne Fundstellen (Streaming: %s)", async stream => {
    expect(await ask("", stream, false)).toBe(`Antwort.\n\nHinweis: ${NO_KNOWLEDGE_HIT}`);
    expect(await ask("[datei.txt|0.80]\nText", stream, true)).toBe("Antwort.");
    // Orts- und Lagefragen durchsuchen die Wissensbasis nicht.
    expect(await ask("### GEOGRAFISCHE ERGEBNISSE (1 gefunden) ###", stream, null)).toBe("Antwort.");
  });
  it("Wetter- oder Sitzungsdaten gelten nicht als Fundstelle", async () => {
    expect(await ask("### WETTER ###\nRegen", false, false)).toContain(`Hinweis: ${NO_KNOWLEDGE_HIT}`);
    const sent = JSON.parse(fetch.mock.calls.at(-1)[1].body).messages.at(-1).content;
    expect(sent).toContain(`${NO_KNOWLEDGE_HIT}\n\n### WETTER ###\nRegen`);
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

describe("Ergebnis der Wissenssuche", () => {
  it("getEnhancedContext meldet Treffer, keinen Treffer oder keine Suche", async () => {
    const { getEnhancedContext } = await vi.importActual("../server/rag/query_router.js");
    const isolated = { taskConfig: { rag: {}, geo: { geoSource: "db" } }, geo: { nearestPoi: async () => [], listPoi: async () => [], findMunicipality: async () => null }, knowledge: {} };
    const hit = async (question, knowledge = {}) => (await getEnhancedContext(question, { scopeQuestions: [question], isolated: { ...isolated, knowledge } })).knowledgeHit;
    expect(await hit("Welche Lage ist jetzt gesperrt?")).toBeNull();
    expect(await hit("nächstes Krankenhaus")).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 }))); // Embedding-Ausfall: kein Treffer
    expect(await hit("Zzqqx?")).toBe(false);
    vi.unstubAllGlobals();
  });
});
