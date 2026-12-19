import path from "node:path";
import { describe, expect, it, vi } from "vitest";

let content = "";
vi.mock("fs", () => ({ default: { existsSync: () => true, mkdirSync: () => {} } }));
vi.mock("fs/promises", () => ({
  default: {
    readFile: async (file) => (path.basename(file) === "memory_store.jsonl" ? content : ""),
    appendFile: async (_file, line) => { content += line; }
  }
}));
vi.mock("../server/rag/embedding.js", () => ({ embedText: async () => Float32Array.from([0, 1]) }));
vi.mock("../server/config.js", () => ({ CONFIG: { llmEmbedModel: "bge-m3" } }));

describe("Erinnerungen der Simulation", () => {
  it("lässt Einträge eines anderen Embedding-Modells aus, ihre Vektoren sind nicht vergleichbar", async () => {
    content = JSON.stringify({ id: "1", text: "Alt, ohne Modellangabe", embedding: [0, 1] }) + "\n";
    const { addMemory, initMemoryStore, searchMemory } = await import("../server/memory_manager.js");
    await initMemoryStore();
    await addMemory({ text: "Neu" });
    const texts = async () => (await searchMemory({ query: "Frage" })).map((hit) => hit.text);
    expect(await texts()).toEqual(["Neu"]);
    await initMemoryStore(); // nach einem Neustart
    expect(await texts()).toEqual(["Neu"]);
  });
});
