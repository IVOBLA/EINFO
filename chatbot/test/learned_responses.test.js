import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Ablage server/data/llm_feedback/ im Speicher
const files = new Map();
const embedText = vi.fn();
vi.mock("fs/promises", () => ({
  default: {
    mkdir: async () => {},
    readFile: async (file) => files.get(path.basename(file)),
    writeFile: async (file, data) => { files.set(path.basename(file), data); }
  }
}));
vi.mock("fs", () => ({ default: { existsSync: (file) => files.has(path.basename(file)) } }));
vi.mock("../server/rag/embedding.js", () => ({ embedText }));
vi.mock("../server/config.js", () => ({ CONFIG: { llmEmbedModel: "bge-m3", rag: { dim: 2 } } }));
vi.mock("../server/logger.js", () => ({ logDebug: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }));

const question = "Wie viele Pumpen braucht der Einsatzabschnitt Nord?";
const stored = () => JSON.parse(files.get("learned_embeddings.json"));
const rate = { question, llmResponse: "Zwei", rating: 5, helpful: true, accurate: true };

describe("Gelernte Antworten nach Wechsel des Embedding-Modells", () => {
  let feedback;
  beforeEach(async () => {
    vi.resetModules();
    files.clear();
    embedText.mockReset();
    // Bestand von mxbai-embed-large, damals ohne Modellangabe gespeichert
    files.set("learned_responses.json", JSON.stringify([{
      learnedId: "a", question, questionEmbedding: [1, 0], response: "Zwei", avgRating: 5, timesReferenced: 1
    }]));
    files.set("learned_embeddings.json", JSON.stringify({ dim: 2, vectors: [[1, 0]] }));
    feedback = await import("../server/llm_feedback.js");
  });

  it("bettet sie mit dem neuen Modell neu ein", async () => {
    embedText.mockResolvedValue(Float32Array.from([0, 1]));
    expect(await feedback.findSimilarLearnedResponses(question)).toHaveLength(1);
    expect(stored()).toMatchObject({ embedModel: "bge-m3", vectors: [[0, 1]] });
  });

  it("vergleicht und speichert alte Vektoren nicht, solange das Einbetten fehlschlägt", async () => {
    embedText.mockRejectedValueOnce(new Error("Ollama nicht erreichbar")).mockResolvedValue(Float32Array.from([1, 0]));
    expect(await feedback.findSimilarLearnedResponses(question)).toEqual([]);

    embedText.mockReset().mockRejectedValue(new Error("Ollama nicht erreichbar"));
    await feedback.saveFeedback(rate);
    expect(stored()).toEqual({ dim: 2, vectors: [[1, 0]] });

    // Sobald Ollama wieder antwortet, holt die nächste Bewertung das Einbetten nach
    embedText.mockReset().mockResolvedValue(Float32Array.from([0, 1]));
    await feedback.saveFeedback(rate);
    expect(stored()).toMatchObject({ embedModel: "bge-m3", vectors: [[0, 1]] });
    expect(JSON.parse(files.get("learned_responses.json"))[0]).toMatchObject({ timesReferenced: 2, questionEmbedding: [0, 1] });
  });
});
