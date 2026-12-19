// Ollama-Server je Aufgabe: Anfragen gehen an den im Adminpanel gewählten Server.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { applyLlmServers } from "../../server/utils/llmTaskConfig.mjs";
import { longWaitDispatcher } from "../../server/utils/longWaitDispatcher.mjs";

const seed = {
  tasks: {
    chat: { model: "chat-modell" },
    analysis: { model: "analyse-modell" },
    default: { model: "einfo-balanced" }
  }
};
let stored = seed;

// Konfiguration kommt im Betrieb aus der Config-DB (View chatbot_llm_tasks)
vi.mock("../server/database_registry.js", () => ({
  chatbotDatabaseRegistry: {
    configPool: { query: vi.fn(async () => ({ rows: [{ settings: stored }] })) },
    geoPool: null
  }
}));

const REMOTE = "http://192.168.10.20:11434";

describe("Ollama-Server je Aufgabe", () => {
  let fetchMock;
  beforeEach(() => {
    stored = applyLlmServers(seed, {
      servers: [{ id: "ki-2", label: "KI-Rechner 2", baseUrl: REMOTE }],
      embeddingServer: "ki-2",
      taskServers: { analysis: "ki-2" }
    });
    fetchMock = vi.fn(async (url) => {
      if (String(url).endsWith("/api/embed")) {
        return new Response(JSON.stringify({ embeddings: [[0.1, 0.2]] }), { status: 200 });
      }
      return new Response(JSON.stringify({ message: { content: "{\"ok\":true}" } }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("liefert die Adresse je Aufgabe; lokal = LLM_BASE_URL", async () => {
    const { getTaskConfig, llmBaseUrlFor, CONFIG, getLlmServerBaseUrl, listLlmServers } = await import("../server/config.js");
    expect(llmBaseUrlFor(await getTaskConfig("analysis"))).toBe(REMOTE);
    expect(llmBaseUrlFor(await getTaskConfig("chat"))).toBe(CONFIG.llmBaseUrl);
    expect(await getLlmServerBaseUrl("ki-2")).toBe(REMOTE);
    expect(await getLlmServerBaseUrl("")).toBe(CONFIG.llmBaseUrl);
    await expect(getLlmServerBaseUrl("unbekannt")).rejects.toMatchObject({ status: 404 });
    expect((await listLlmServers()).map((s) => s.id)).toEqual(["local", "ki-2"]);
  });

  it("schickt die Analyse an den zugeordneten Server und den Chat an den lokalen", async () => {
    const { callLLMForChat } = await import("../server/llm_client.js");
    const { CONFIG } = await import("../server/config.js");
    await callLLMForChat("System", "Frage", { taskType: "analysis", stream: false });
    expect(String(fetchMock.mock.calls.at(-1)[0])).toBe(`${REMOTE}/api/chat`);
    await callLLMForChat("System", "Frage", { taskType: "chat", stream: false });
    expect(String(fetchMock.mock.calls.at(-1)[0])).toBe(`${CONFIG.llmBaseUrl}/api/chat`);
  });

  it("wartet auf die Antwort bis zum Timeout der Aufgabe, nicht nur 300 s", async () => {
    const { callLLMForChat } = await import("../server/llm_client.js");
    await callLLMForChat("System", "Frage", { taskType: "analysis", stream: false });
    const [, init] = fetchMock.mock.calls.at(-1);
    expect(init.dispatcher).toBe(longWaitDispatcher());
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("übergibt die vorherigen Fragen und Antworten tatsächlich an Ollama", async () => {
    const { callLLMForChat } = await import("../server/llm_client.js");
    const history = [{ question: "Wo?", answer: "Feldkirchen" }];
    await callLLMForChat("Aktuelle Lage", "Und dort?", { taskType: "situation-question", stream: false, history });
    const body = JSON.parse(fetchMock.mock.calls.at(-1)[1].body);
    expect(body.messages.map(m => m.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(body.messages.slice(1).map(m => m.content)).toEqual(["Wo?", "Feldkirchen", "Und dort?"]);
  });

  it("liefert Lagefragen im JSON-Transport als reinen Text", async () => {
    const { callLLMForChat } = await import("../server/llm_client.js");
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ message: { content: "Die Glan." } })));
    expect(await callLLMForChat("System", "Frage", { taskType: "situation-question", stream: false })).toBe("Die Glan.");
    expect(fetchMock).toHaveBeenCalledTimes(1); // keine JSON-Reparatur
  });

  it("akzeptiert vollständige Ollama-Streams auch ohne abschließenden Zeilenumbruch", async () => {
    const { callLLMForChat } = await import("../server/llm_client.js");
    fetchMock.mockResolvedValueOnce(new Response(
      '{"message":{"content":"Die Glan."},"done":false}\n{"done":true}'
    ));
    const onToken = vi.fn();
    expect(await callLLMForChat("System", "Frage", { taskType: "situation-question", stream: true, onToken })).toBe("Die Glan.");
    expect(onToken).toHaveBeenCalledOnce();
  });

  it("verwirft unvollständige oder fehlerhafte Chat-Streams und wiederholt keine bereits ausgegebenen Tokens", async () => {
    const { callLLMForChat } = await import("../server/llm_client.js");
    fetchMock.mockResolvedValueOnce(new Response('{"message":{"content":"Teilantwort"},"done":false}\n'));
    const onToken = vi.fn();
    await expect(callLLMForChat("System", "Frage", { stream: true, onToken })).rejects.toThrow("unvollständig");
    expect(onToken).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockResolvedValueOnce(new Response('{"message":{"content":"Teil"},"done":false}\n{"error":"503"}\n'));
    await expect(callLLMForChat("System", "Frage", { stream: true, onToken })).rejects.toThrow("503");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("erzeugt Embeddings auf dem Embedding-Server", async () => {
    const { resetEmbeddingBaseUrlCache } = await import("../server/config.js");
    resetEmbeddingBaseUrlCache();
    const { embedText } = await import("../server/rag/embedding.js");
    await embedText("Hochwasser an der Tiebel " + Date.now());
    const [url, init] = fetchMock.mock.calls.at(-1);
    expect(String(url)).toBe(`${REMOTE}/api/embed`);
    expect(JSON.parse(init.body)).toMatchObject({ model: "mxbai-embed-large", input: expect.stringContaining("Tiebel") });
  });

  it("Index-Builder (ohne Config-DB) verwendet den vom Hauptserver übergebenen Embedding-Server", async () => {
    const { getEmbeddingBaseUrl, resetEmbeddingBaseUrlCache } = await import("../server/config.js");
    resetEmbeddingBaseUrlCache();
    stored = seed; // DB-Stand wäre „lokal“ – die Übergabe hat Vorrang
    process.env.EINFO_INGEST_EMBED_BASE_URL = "http://10.0.0.9:11434";
    try {
      expect(await getEmbeddingBaseUrl()).toBe("http://10.0.0.9:11434");
    } finally {
      delete process.env.EINFO_INGEST_EMBED_BASE_URL;
      resetEmbeddingBaseUrlCache();
    }
  });
});
