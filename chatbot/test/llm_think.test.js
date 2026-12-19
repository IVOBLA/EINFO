// Denkmodus je KI-Aufgabe (Adminpanel): immer ausdrücklich an Ollama schicken, Standard aus
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { normalizeTaskConfig } from "../../server/utils/llmTaskConfig.mjs";

let stored;
vi.mock("../server/database_registry.js", () => ({
  chatbotDatabaseRegistry: {
    configPool: {
      query: vi.fn(async (sql) => ({ rows: [{ settings: String(sql).includes("prompt_templates")
        ? { "json_repair_system.txt": "Repariere JSON." } : stored }] }))
    },
    geoPool: null
  }
}));

const json = (value, status = 200) => new Response(JSON.stringify(value), { status });
const task = (overrides = {}) => ({ model: "gemma4:26b", numCtx: 16384, numGpu: null, maxTokens: 2048, timeout: 5000, ...overrides });

describe("Denkmodus je Aufgabe", () => {
  let fetchMock, capabilities, answer;
  const chatBodies = () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/api/chat")).map(([, init]) => JSON.parse(init.body));
  const showCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/api/show"));

  beforeEach(() => {
    vi.resetModules(); // gemerkte Modellfähigkeiten verwerfen
    stored = { tasks: { chat: task(), analysis: task(), "situation-question": task() } };
    capabilities = ["completion", "tools", "thinking"];
    answer = { message: { content: "{\"ok\":true}" }, done: true };
    fetchMock = vi.fn(async (url) => String(url).endsWith("/api/show") ? json({ capabilities }) : json(answer));
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("ist ohne Einstellung bei allen Aufgaben ausdrücklich aus", async () => {
    for (const config of Object.values(normalizeTaskConfig({ tasks: {} }).tasks)) expect(config.think).toBe(false);
    const { callLLMForChat } = await import("../server/llm_client.js");
    for (const taskType of ["chat", "situation-question", "analysis"]) {
      await callLLMForChat("System", "Frage", { taskType, stream: false });
    }
    expect(chatBodies().map((body) => body.think)).toEqual([false, false, false]);
    expect(showCalls()).toHaveLength(0);
  });

  it("schaltet ihn nur für die eingestellte Aufgabe ein und fragt die Modellfähigkeit einmal ab", async () => {
    stored.tasks["situation-question"].think = true;
    const { callLLMForChat } = await import("../server/llm_client.js");
    await callLLMForChat("System", "Frage", { taskType: "situation-question", stream: false });
    await callLLMForChat("System", "Frage", { taskType: "situation-question", stream: false });
    await callLLMForChat("System", "Frage", { taskType: "chat", stream: false });
    expect(chatBodies().map((body) => body.think)).toEqual([true, true, false]);
    expect(showCalls()).toHaveLength(1);
    // Codeblöcke im Denktext dürfen die Antwort nicht abbrechen
    expect(chatBodies()[0].options.stop).not.toContain("```");
    expect(chatBodies()[2].options.stop).toContain("```");
  });

  it("läuft ohne Denkmodus, wenn das Modell ihn nicht kennt oder die Abfrage scheitert", async () => {
    stored.tasks.chat.think = true;
    capabilities = ["completion"];
    let { callLLMForChat } = await import("../server/llm_client.js");
    await callLLMForChat("System", "Frage", { taskType: "chat", stream: false });
    vi.resetModules();
    fetchMock.mockImplementation(async (url) => String(url).endsWith("/api/show") ? json({}, 500) : json(answer));
    ({ callLLMForChat } = await import("../server/llm_client.js"));
    await callLLMForChat("System", "Frage", { taskType: "chat", stream: false });
    expect(chatBodies().map((body) => body.think)).toEqual([false, false]);
  });

  it("meldet aufgebrauchte Max Tokens verständlich, ohne Wiederholung und ohne JSON-Reparatur", async () => {
    stored.tasks.analysis.think = stored.tasks.chat.think = true;
    answer = { message: { content: "", thinking: "Überlegung …" }, done: true, done_reason: "length" };
    const { callLLMForChat } = await import("../server/llm_client.js");
    await expect(callLLMForChat("System", "Frage", { taskType: "analysis", stream: false })).rejects.toThrow(/Denkmodus.*Max Tokens/);
    expect(chatBodies()).toHaveLength(1);
    const onToken = vi.fn();
    await expect(callLLMForChat("System", "Frage", { taskType: "chat", stream: true, onToken })).rejects.toThrow(/Denkmodus.*Max Tokens/);
    expect(chatBodies()).toHaveLength(2);
    expect(onToken).not.toHaveBeenCalled();
  });

  it("gibt den Denktext nie aus", async () => {
    stored.tasks.chat.think = true;
    const { callLLMForChat } = await import("../server/llm_client.js");
    fetchMock.mockImplementation(async (url) => String(url).endsWith("/api/show") ? json({ capabilities }) : new Response(
      '{"message":{"content":"","thinking":"Geheim"},"done":false}\n{"message":{"content":"Die Glan."},"done":false}\n{"done":true}\n'
    ));
    const onToken = vi.fn();
    expect(await callLLMForChat("System", "Frage", { taskType: "chat", stream: true, onToken })).toBe("Die Glan.");
    expect(onToken.mock.calls).toEqual([["Die Glan."]]);
  });

  it("JSON-Reparatur: ohne Denkmodus und mit den Modelloptionen der Aufgabe (kein Neuladen)", async () => {
    stored.tasks.analysis = task({ think: true, numGpu: 12 });
    let call = 0;
    fetchMock.mockImplementation(async (url) => {
      if (String(url).endsWith("/api/show")) return json({ capabilities });
      return json({ message: { content: ++call === 1 ? "kein JSON" : "{\"ok\":true}" } });
    });
    const { callLLMForChat } = await import("../server/llm_client.js");
    await callLLMForChat("System", "Frage", { taskType: "analysis", stream: false });
    const [request, repair] = chatBodies();
    expect(request.think).toBe(true);
    expect(repair.think).toBe(false);
    for (const option of ["num_ctx", "num_batch", "num_gpu"]) expect(repair.options[option]).toBe(request.options[option]);
  });

  it("Websuche-Entscheidung: ohne Denkmodus und mit den Modelloptionen der Lagefrage", async () => {
    stored.tasks["situation-question"].think = true;
    const { DEFAULT_WEB_CONFIG } = await import("../server/web/web_config.js");
    const { getWebContext } = await import("../server/web/web_search.js");
    const { callLLMForChat } = await import("../server/llm_client.js");
    const readConfig = async () => ({ ...DEFAULT_WEB_CONFIG, enabled: true, ollamaApiKey: "test", decision: "model" });
    await getWebContext("Wer betreut die Straßenmeisterei?", { readConfig });
    await callLLMForChat("System", "Frage", { taskType: "situation-question", stream: false });
    const [decision, question] = chatBodies();
    expect(decision.tools).toHaveLength(1);
    expect(decision.think).toBe(false);
    for (const option of ["num_ctx", "num_batch", "num_gpu"]) expect(decision.options[option]).toBe(question.options[option]);
  });
});
