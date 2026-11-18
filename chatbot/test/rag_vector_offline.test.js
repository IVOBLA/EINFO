// RAG ohne Ollama: getKnowledgeContextWithSources darf bei Embedding-Fehlern nicht werfen,
// und die Vektorsuche liefert mit einem (gemockten) Embedding weiterhin Treffer.
import { describe, it, expect, vi } from "vitest";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const indexDir = path.resolve(__dirname, "../knowledge_index");

const embedMock = vi.fn();
vi.mock("../server/rag/embedding.js", () => ({
  embedText: (...args) => embedMock(...args),
  embedTextBatch: vi.fn()
}));

describe("getKnowledgeContextWithSources ohne Ollama", () => {
  it("wirft nicht, wenn das Embedding fehlschlägt (Ollama offline)", async () => {
    embedMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    const { getKnowledgeContextWithSources } = await import("../server/rag/rag_vector.js");
    const res = await getKnowledgeContextWithSources("XYZ123ABC", { threshold: 0.9 });
    expect(typeof res.context).toBe("string");
    expect(Array.isArray(res.sources)).toBe(true);
    expect(res.sources.length).toBe(0);
  });

  it("findet einen Chunk, wenn das Query-Embedding seinem Vektor entspricht", async () => {
    const emb = JSON.parse(fs.readFileSync(path.join(indexDir, "embeddings.json"), "utf8"));
    const meta = JSON.parse(fs.readFileSync(path.join(indexDir, "meta.json"), "utf8"));
    const target = 5;
    embedMock.mockResolvedValueOnce(Float32Array.from(emb.vectors[target]));
    const { getKnowledgeContextWithSources } = await import("../server/rag/rag_vector.js");
    const res = await getKnowledgeContextWithSources("zzqq", { topK: 3, threshold: 0.99 });
    expect(res.sources.length).toBeGreaterThan(0);
    expect(res.sources[0].fileName).toBe(meta.chunks[target].fileName);
    expect(res.sources[0].score).toBeGreaterThan(0.99);
  });
});
