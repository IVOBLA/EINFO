// Codex-Review: embedText liefert Float32Array -> muss im Vector-RAG ankommen
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import fs from "fs";
import path from "path";
import os from "node:os";

// Test the real file-backed writer without changing the bundled RAG index
// or racing the read-only RAG suite in another Vitest worker.
let indexDir;
vi.mock("../server/config.js",async(importOriginal)=>{
  const actual=await importOriginal();
  return {...actual,CONFIG:{...actual.CONFIG,knowledgeIndexDir:indexDir,knowledgeIndexLocalDir:indexDir}};
});
vi.mock("../server/rag/embedding.js", () => ({
  embedText: vi.fn(async () => Float32Array.from([0.1, 0.2, 0.3])),
  embedTextBatch: vi.fn()
}));

beforeAll(() => {
  indexDir=fs.mkdtempSync(path.join(os.tmpdir(),"einfo-rag-writer-"));
  fs.writeFileSync(path.join(indexDir,"meta.json"),JSON.stringify({dim:3,generation:"fixture",chunks:[]}));
  fs.writeFileSync(path.join(indexDir,"embeddings.json"),JSON.stringify({dim:3,generation:"fixture",vectors:[]}));
});
afterAll(() => {
  if(indexDir)fs.rmSync(indexDir,{recursive:true,force:true});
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

  it("serialisiert gleichzeitige Index-Updates (meta und embeddings bleiben konsistent)", async () => {
    const { addToVectorRAG, addManyToVectorRAG } = await import("../server/rag/rag_vector.js");
    await Promise.all([
      addManyToVectorRAG([{ text: "P1", id: "t_par_1" }, { text: "P2", id: "t_par_2" }], { fileName: "web/p.md" }),
      addToVectorRAG("P3", { fileName: "verified_answers", id: "t_par_3" }),
      addManyToVectorRAG([{ text: "P4", id: "t_par_4" }], { fileName: "web/p.md" })
    ]);
    const meta = JSON.parse(fs.readFileSync(path.join(indexDir, "meta.json"), "utf8"));
    const emb = JSON.parse(fs.readFileSync(path.join(indexDir, "embeddings.json"), "utf8"));
    expect(meta.chunks.length).toBe(emb.vectors.length);
    for (const id of ["t_par_1", "t_par_2", "t_par_3", "t_par_4"]) {
      expect(meta.chunks.some((c) => c.id === id)).toBe(true);
    }
    expect(fs.readdirSync(indexDir).some((f) => f.endsWith(".tmp"))).toBe(false);
  });

  it("erkennt ein halb veröffentlichtes Datei-Paar und schreibt dann nicht weiter", async () => {
    const { addToVectorRAG } = await import("../server/rag/rag_vector.js");
    const embPath = path.join(indexDir, "embeddings.json");
    const emb = JSON.parse(fs.readFileSync(embPath, "utf8"));
    emb.generation = "fremde_generation";
    emb.vectors.push([0.9, 0.9, 0.9]);
    fs.writeFileSync(embPath, JSON.stringify(emb));
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(embPath, later, later);

    const res = await addToVectorRAG("Soll nicht geschrieben werden", { fileName: "x", id: "t_mixed" });
    expect(res.success).toBe(false);
    expect(String(res.error)).toMatch(/inkonsistent/);
    const meta = JSON.parse(fs.readFileSync(path.join(indexDir, "meta.json"), "utf8"));
    expect(meta.chunks.some((c) => c.id === "t_mixed")).toBe(false);
  });
});
