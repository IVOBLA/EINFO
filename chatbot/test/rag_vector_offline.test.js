// RAG ohne Ollama: getKnowledgeContextWithSources darf bei Embedding-Fehlern nicht werfen,
// und die Vektorsuche liefert mit einem (gemockten) Embedding weiterhin Treffer.
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import fs from "fs";
import path from "path";
import os from "node:os";

let indexDir;
vi.mock("../server/config.js",async(importOriginal)=>{
  const actual=await importOriginal();
  return {...actual,CONFIG:{...actual.CONFIG,knowledgeIndexDir:indexDir,knowledgeIndexLocalDir:indexDir}};
});
beforeAll(()=>{
  indexDir=fs.mkdtempSync(path.join(os.tmpdir(),"einfo-rag-reader-"));
  // Distinct unit vectors: cosine threshold must select only the intended
  // source. Exercise the same disk reader with a deterministic dataset.
  const chunks=Array.from({length:6},(_,i)=>({id:"fixture-"+i,text:"Testwissen "+i,fileName:"fixture-"+i+".md"}));
  const vectors=chunks.map((_,i)=>chunks.map((_,j)=>i===j?1:0));
  fs.writeFileSync(path.join(indexDir,"meta.json"),JSON.stringify({dim:6,generation:"fixture",chunks}));
  fs.writeFileSync(path.join(indexDir,"embeddings.json"),JSON.stringify({dim:6,generation:"fixture",vectors}));
});
afterAll(()=>{if(indexDir)fs.rmSync(indexDir,{recursive:true,force:true});});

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
    expect(res.sources.length).toBe(1);
    expect(res.sources[0].fileName).toBe(meta.chunks[target].fileName);
    expect(res.sources[0].score).toBeGreaterThan(0.99);
  });

  it("nennt dem Modell nur den Dateinamen, nicht den Ähnlichkeitswert", async () => {
    embedMock.mockResolvedValueOnce(Float32Array.from([0, 0, 0, 0, 0, 1]));
    const { getKnowledgeContextVector } = await import("../server/rag/rag_vector.js"), chunks = [];
    const context = await getKnowledgeContextVector("zzqq", { topK: 1, threshold: 0.99, onChunks: (used) => chunks.push(...used) });
    expect(context).toBe("[fixture-5.md]\nTestwissen 5");
    expect(chunks[0].score).toBeGreaterThan(0.99);
  });
});

it("liefert bei einem alten S3-Indexchunk die korrigierte Rollenquelle",async()=>{
 const {currentKnowledgeChunkText}=await import("../server/rag/rag_vector.js");
 const text=currentKnowledgeChunkText({fileName:"rollen_S3_Einsatz.json",text:"S3 entscheidet allein"});
 expect(text).toContain("Einsatztagebuch");
 expect(text).toContain("SKKM S. 43");
 expect(text).not.toContain("entscheidet allein");
});
