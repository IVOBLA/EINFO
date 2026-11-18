// Codex-Review: embedText liefert Float32Array -> muss im Vector-RAG ankommen
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const indexDir = path.resolve(__dirname, "../knowledge_index");
const files = ["meta.json", "embeddings.json"];
const backup = {};

vi.mock("../server/rag/embedding.js", () => ({
  embedText: vi.fn(async () => Float32Array.from([0.1, 0.2, 0.3])),
  embedTextBatch: vi.fn()
}));

beforeAll(() => {
  // Index-Dateien sichern, der Test schreibt hinein
  for (const f of files) {
    const p = path.join(indexDir, f);
    backup[f] = fs.existsSync(p) ? fs.readFileSync(p) : null;
  }
});

afterAll(() => {
  for (const f of files) {
    const p = path.join(indexDir, f);
    if (backup[f]) fs.writeFileSync(p, backup[f]); else if (fs.existsSync(p)) fs.unlinkSync(p);
  }
});

describe("Vector-RAG mit Float32Array-Embeddings", () => {
  it("addManyToVectorRAG übernimmt typisierte Arrays", async () => {
    const { addManyToVectorRAG } = await import("../server/rag/rag_vector.js");
    const res = await addManyToVectorRAG([{ text: "Testinhalt A", id: "t_typed_a" }, { text: "Testinhalt B", id: "t_typed_b" }], { fileName: "web/test.md" });
    expect(res.added).toBe(2);
    expect(res.failed).toBe(0);
    const again = await addManyToVectorRAG([{ text: "Testinhalt A", id: "t_typed_a" }], { fileName: "web/test.md" });
    expect(again.duplicates).toBe(1);
  });

  it("addToVectorRAG übernimmt typisierte Arrays", async () => {
    const { addToVectorRAG } = await import("../server/rag/rag_vector.js");
    const res = await addToVectorRAG("Frage: x\nAntwort: y", { fileName: "verified_answers", id: "t_typed_c" });
    expect(res.success).toBe(true);
  });
});
