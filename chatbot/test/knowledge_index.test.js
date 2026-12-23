// Vektor-Index: Ablage außerhalb des Repositorys, Schutz vor gemischten Embedding-Modellen, sicherer Neuaufbau
import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "einfo-index-"));
const dirs = { knowledgeDir: path.join(root, "knowledge"), knowledgeIndexDir: path.join(root, "shipped"), knowledgeIndexLocalDir: path.join(root, "local") };
let embedModel;
vi.mock("../server/config.js", async (importOriginal) => {
  const actual = await importOriginal();
  const CONFIG = { ...actual.CONFIG, ...dirs, llmEmbedNumGpu: 0, get llmEmbedModel() { return embedModel; } };
  return { ...actual, CONFIG, getEmbeddingBaseUrl: async () => "http://ollama" };
});

const write = (dir, meta, vectors) => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify(meta));
  fs.writeFileSync(path.join(dir, "embeddings.json"), JSON.stringify({ dim: 3, vectors }));
};
const read = (dir, name) => JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
const chunk = (id, text, fileName = "doku.md") => ({ id, text, fileName });

describe("Vektor-Index", () => {
  let fetchMock;
  const requests = (endpoint) => fetchMock.mock.calls.filter(([url]) => url === `http://ollama${endpoint}`).map(([, init]) => JSON.parse(init.body));
  beforeEach(() => {
    vi.resetModules();
    embedModel = "bge-m3";
    fs.rmSync(root, { recursive: true, force: true });
    fetchMock = vi.fn(async () => new Response(JSON.stringify({ embeddings: [[1, 0, 0]] })));
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  it("sucht bei fremdem Embedding-Modell nur nach Stichworten und mischt keine Vektoren", async () => {
    write(dirs.knowledgeIndexDir, { dim: 3, chunks: [chunk(0, "Die Sandsäcke liegen im Depot"), chunk(1, "Etwas anderes")] }, [[1, 0, 0], [1, 0, 0]]);
    const { getKnowledgeContextWithSources, getKnowledgeContextVector, addToVectorRAG } = await import("../server/rag/rag_vector.js");
    const result = await getKnowledgeContextWithSources("sandsäcke depot", { topK: 2, threshold: 0 });
    expect(result.sources.map((source) => source.structured)).toEqual([true]);
    expect(await getKnowledgeContextVector("sandsäcke depot", { topK: 2, threshold: 0 })).toContain("im Depot");
    expect(await addToVectorRAG("Neu", { id: "x" })).toMatchObject({ success: false, error: expect.stringMatching(/anderen Embedding-Modell.*neu aufbauen/) });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("nutzt den ausgelieferten Index, schreibt Ergänzungen aber nur in den lokalen", async () => {
    embedModel = "mxbai-embed-large:latest"; // Modell des ausgelieferten Index (ohne Angabe in meta.json)
    write(dirs.knowledgeIndexDir, { dim: 3, chunks: [chunk(0, "Ausgeliefert")] }, [[1, 0, 0]]);
    const { getKnowledgeContextWithSources, addToVectorRAG } = await import("../server/rag/rag_vector.js");
    expect((await getKnowledgeContextWithSources("zzqq", { threshold: 0.9 })).sources).toHaveLength(1);
    expect(requests("/api/embed")[0]).toEqual({ model: embedModel, input: "zzqq", options: { num_gpu: 0 } });
    expect(await addToVectorRAG("Bestätigt", { fileName: "verified_answers", id: "qa_1" })).toMatchObject({ success: true });
    expect(read(dirs.knowledgeIndexDir, "meta.json").chunks).toHaveLength(1);
    expect(read(dirs.knowledgeIndexLocalDir, "meta.json")).toMatchObject({ embedModel: "mxbai-embed-large", chunks: [{ id: 0 }, { id: "qa_1" }] });
    expect((await getKnowledgeContextWithSources("zzqq", { threshold: 0.9 })).sources).toHaveLength(2);
  });

  it.each([
    ["lauter Nullen", () => new Response(JSON.stringify({ embeddings: [[0, 0, 0]] }))],
    ["NaN-Fehler", () => new Response('{"error":"failed to encode response: json: unsupported value: NaN"}', { status: 500 })]
  ])("bettet einen Text in Hälften ein, wenn Ollama für den ganzen keinen gültigen Vektor liefert (%s)", async (_, invalid) => {
    fetchMock.mockImplementation(async (_url, init) => {
      const { input } = JSON.parse(init.body);
      if (input.includes("Geschichte") && input.includes("Technik")) return invalid();
      return new Response(JSON.stringify({ embeddings: [input.includes("Geschichte") ? [1, 0, 0] : [0, 1, 0]] }));
    });
    const { embedText, embedTextBatch } = await import("../server/rag/embedding.js");
    const vector = await embedText("Titel: Geschichte der Feuerwehr -- Thema: Technik");
    expect(requests("/api/embed").map((body) => body.input)).toEqual(
      ["Titel: Geschichte der Feuerwehr -- Thema: Technik", "Titel: Geschichte der Feuerwehr", "-- Thema: Technik"]);
    expect(Array.from(vector, (value) => Math.round(value * 1000) / 1000)).toEqual([0.707, 0.707, 0]);
    // Liefert auch kein Teil einen Vektor, gilt der Text als nicht einbettbar
    fetchMock.mockImplementation(async () => invalid());
    await expect(embedText("Lage an den Stab melden")).rejects.toThrow(/keinen gültigen Vektor/);
    // Platzhalter in der Vektorlänge des Modells, unabhängig von RAG_DIM
    expect(Array.from((await embedTextBatch(["Lage"]))[0])).toEqual([0, 0, 0]);
  });

  it("legt ohne vorhandenen Index mit der ersten bestätigten Antwort einen an", async () => {
    const { addToVectorRAG } = await import("../server/rag/rag_vector.js");
    expect(await addToVectorRAG("Bestätigt", { fileName: "verified_answers", id: "qa_1" })).toMatchObject({ success: true });
    expect(read(dirs.knowledgeIndexLocalDir, "meta.json")).toMatchObject({ embedModel: "bge-m3", chunks: [{ id: "qa_1" }] });
  });

  const osm = { source: "OSM", osm_type: "node", osm_id: 7, name: "Depot", category: "amenity:x", street: "Gasse", housenumber: "1", postcode: "9560", place: "Feldkirchen", address: "Gasse 1, 9560 Feldkirchen", lat: 46.7, lon: 14.1, content: "Depot Gasse 1" };
  function knowledge() {
    const geo = path.join(dirs.knowledgeDir, "Adressen", "gemeinden");
    fs.mkdirSync(geo, { recursive: true });
    fs.writeFileSync(path.join(dirs.knowledgeDir, "a.md"), "Stabsarbeit nach SKKM");
    fs.writeFileSync(path.join(dirs.knowledgeDir, "b.md"), "Stabsarbeit nach SKKM"); // Dublette
    fs.writeFileSync(path.join(geo, "gemeinde_x.jsonl"), JSON.stringify({ ...osm, doc_type: "addresses" }) + "\n");
    fs.writeFileSync(path.join(dirs.knowledgeDir, "Adressen", "karnten_addresses.jsonl"), JSON.stringify(osm) + "\n");
  }

  it("Neuaufbau: lokaler Index mit Modellangabe, bestätigte Antworten bleiben, Adressen nur aus PostGIS", async () => {
    knowledge();
    write(dirs.knowledgeIndexDir, { dim: 3, chunks: [chunk(0, "Alt"), { ...chunk("qa_1", "Frage: A\nAntwort: B", "verified_answers"), addedAt: 5 }, chunk("correction_1", "Korrektur", "user_corrections")] }, [[1, 0, 0], [1, 0, 0], [1, 0, 0]]);
    const { buildIndex } = await import("../server/rag/index_builder.js");
    fetchMock.mockImplementation(async (url) => new Response(JSON.stringify(String(url).endsWith("/api/tags")
      ? { models: [{ name: "anderes:latest", digest: "x" }, { name: "bge-m3:latest", digest: "abc" }] } : { embeddings: [[1, 0, 0]] })));
    await buildIndex();
    const meta = read(dirs.knowledgeIndexLocalDir, "meta.json"), embeddings = read(dirs.knowledgeIndexLocalDir, "embeddings.json");
    expect(meta.embedModel).toBe("bge-m3");
    expect(meta.embedDigest).toBe("abc"); // erkennt ein später neu geladenes Modell gleichen Namens
    expect(Date.now() - new Date(meta.builtAt).getTime()).toBeLessThan(60000);
    expect(meta.generation).toBe(embeddings.generation);
    expect(embeddings.vectors).toHaveLength(meta.chunks.length);
    expect(meta.chunks.map((entry) => entry.text).sort()).toEqual(["Frage: A\nAntwort: B", "Korrektur", "Stabsarbeit nach SKKM"]);
    expect(meta.chunks.find((entry) => entry.id === "qa_1")).toMatchObject({ fileName: "verified_answers", addedAt: 5 });
    expect(read(dirs.knowledgeIndexDir, "meta.json").chunks).toHaveLength(3); // ausgelieferter Index unberührt
    // Aufbau auf der GPU, danach Grafikspeicher freigeben
    expect(requests("/api/embed").every((body) => body.options.num_gpu === 99)).toBe(true);
    expect(requests("/api/generate")).toEqual([{ model: "bge-m3", keep_alive: 0 }]);
  });

  it("nimmt Adressen laut Einstellung der KI-Aufgaben auf, einmal und mit Typ; ohne Angabe wie im bisherigen Index", async () => {
    knowledge();
    const geoTypesAfterBuild = async (setting) => {
      vi.resetModules();
      vi.stubEnv("EINFO_INGEST_GEO", setting);
      try { await (await import("../server/rag/index_builder.js")).buildIndex(); } finally { vi.unstubAllEnvs(); }
      return read(dirs.knowledgeIndexLocalDir, "meta.json").chunks.map((entry) => entry.meta?.doc_type).filter(Boolean).sort();
    };
    const geo = ["address", "street_stats"];
    expect(await geoTypesAfterBuild(undefined)).toEqual([]);
    expect(await geoTypesAfterBuild("1")).toEqual(geo);
    expect(await geoTypesAfterBuild(undefined)).toEqual(geo); // npm run build-index entfernt sie nicht stillschweigend
    expect(Object.keys(read(dirs.knowledgeIndexLocalDir, "entity_index.json"))).not.toHaveLength(0);
    expect(await geoTypesAfterBuild("0")).toEqual([]);
    expect(read(dirs.knowledgeIndexLocalDir, "entity_index.json")).toEqual({});
  });

  it("übernimmt auch Antworten, die während des Aufbaus bestätigt werden", async () => {
    knowledge();
    fetchMock.mockImplementation(async (_url, init) => {
      if (init.body.includes("Stabsarbeit")) write(dirs.knowledgeIndexLocalDir, { dim: 3, embedModel: "bge-m3", chunks: [chunk("qa_9", "Frage: Neu\nAntwort: Ja", "verified_answers")] }, [[1, 0, 0]]);
      return new Response(JSON.stringify({ embeddings: [[1, 0, 0]] }));
    });
    await (await import("../server/rag/index_builder.js")).buildIndex();
    expect(read(dirs.knowledgeIndexLocalDir, "meta.json").chunks.map((entry) => entry.text)).toEqual(["Stabsarbeit nach SKKM", "Frage: Neu\nAntwort: Ja"]);
  });

  it("überspringt JSONL-Zeilen ohne Objekt, statt den Aufbau abzubrechen", async () => {
    knowledge();
    fs.writeFileSync(path.join(dirs.knowledgeDir, "wissen.jsonl"), ['42', 'true', '"Text"', 'null', '[]', '{kaputt',
      JSON.stringify({ doc_type: "doc", title: "Pumpen", content: "Pumpe mit 800 l/min" })].join("\n"));
    await (await import("../server/rag/index_builder.js")).buildIndex();
    expect(read(dirs.knowledgeIndexLocalDir, "meta.json").chunks.map((entry) => entry.fileName).sort()).toEqual(["a.md", "wissen.jsonl"]);
  });

  it("lässt den bisherigen Index stehen, wenn das Embedding-Modell nicht antwortet oder ausfällt", async () => {
    knowledge();
    write(dirs.knowledgeIndexLocalDir, { dim: 3, embedModel: "bge-m3", chunks: [chunk(0, "Bisher")] }, [[1, 0, 0]]);
    const { buildIndex } = await import("../server/rag/index_builder.js");
    fetchMock.mockImplementation(async () => new Response("{}", { status: 404 }));
    await expect(buildIndex()).rejects.toThrow(/bge-m3 antwortet nicht.*bleibt unverändert/);
    let calls = 0; // erste Anfrage klappt, danach fällt Ollama aus
    vi.resetModules();
    const tags = new Set();
    fetchMock.mockImplementation(async (url) => String(url).endsWith("/api/tags") ? (tags.add(url), new Response("{}", { status: 500 })) : calls++ ? new Response("{}", { status: 500 }) : new Response(JSON.stringify({ embeddings: [[1, 0, 0]] })));
    await expect((await import("../server/rag/index_builder.js")).buildIndex()).rejects.toThrow(/1 von 1 Abschnitten ohne Vektor/);
    // Bei vielen Abschnitten nicht erst am Ende abbrechen
    fs.writeFileSync(path.join(dirs.knowledgeDir, "a.md"), Array.from({ length: 4000 }, (_, i) => `Satz ${i}.`).join(" "));
    calls = 0;
    vi.resetModules();
    await expect((await import("../server/rag/index_builder.js")).buildIndex()).rejects.toThrow(/antwortet nicht mehr \(24 Abschnitte in Folge\)/);
    expect(calls).toBe(25);
    expect(tags.size).toBe(1);
    expect(read(dirs.knowledgeIndexLocalDir, "meta.json").chunks).toEqual([chunk(0, "Bisher")]);
  });
});
