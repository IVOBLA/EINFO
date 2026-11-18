// Codex-Review: gespeicherte Web-Inhalte dürfen die (evtl. sensible) Frage nicht enthalten
import { describe, it, expect, vi, afterAll } from "vitest";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(__dirname, "../knowledge/web");
const pendingDir = path.resolve(__dirname, "../data/web_pending");
const created = [];

vi.mock("../server/rag/rag_vector.js", () => ({
  addManyToVectorRAG: vi.fn(async (entries) => ({ success: true, added: entries.length, duplicates: 0, failed: 0 }))
}));
vi.mock("../server/geo/local_places.js", () => ({
  saveAddressesFromWebResults: vi.fn(async () => ({ saved: 0, skipped: 0 }))
}));

afterAll(() => {
  for (const f of created) fs.rmSync(f, { force: true });
});

describe("commitWebKnowledge", () => {
  it("speichert Quelle + Thema, aber nie die Frage; zeitgebundene Ergebnisse werden verworfen", async () => {
    const { rememberWebResults, commitWebKnowledge } = await import("../server/web/web_knowledge.js");
    const qid = `q_test_${Date.now()}`;
    const before = fs.existsSync(webDir) ? new Set(fs.readdirSync(webDir)) : new Set();
    await rememberWebResults(qid, "Telefonnummer Bezirkshauptmannschaft Feldkirchen wegen Einsatz Hauptstraße 12, Person Max Muster", [
      { title: "BH Feldkirchen", url: "https://www.ktn.gv.at/bh-fe", content: "Kontakt ".repeat(60), zeitgebunden: false, sourceName: "Land Kärnten", retrievedAt: new Date().toISOString() },
      { title: "Pegel", url: "https://hydro.example/p", content: "Pegel ".repeat(60), zeitgebunden: true, retrievedAt: new Date().toISOString() }
    ]);
    const pendingRaw = fs.readFileSync(path.join(pendingDir, `${qid}.json`), "utf8");
    expect(pendingRaw).not.toMatch(/Hauptstraße|Muster|Einsatz/);

    const res = await commitWebKnowledge(qid, { confirmedBy: "S2" });
    expect(res.ragFiles).toBe(1);
    expect(res.zeitgebundenVerworfen).toBe(1);

    const newFiles = fs.readdirSync(webDir).filter((f) => !before.has(f));
    newFiles.forEach((f) => created.push(path.join(webDir, f)));
    expect(newFiles.length).toBe(1);
    const content = fs.readFileSync(path.join(webDir, newFiles[0]), "utf8");
    expect(content).toMatch(/Thema: telefonnummer bezirkshauptmannschaft feldkirchen/);
    expect(content).not.toMatch(/Hauptstraße|Muster|Einsatz/);
    expect(fs.existsSync(path.join(pendingDir, `${qid}.json`))).toBe(false);
  });
});

describe("extractWaterCandidates", () => {
  it("findet Gewässer auch bei Oberlieger/Unterlieger-Fragen", async () => {
    const { extractWaterCandidates } = await import("../server/rag/query_router.js");
    expect(extractWaterCandidates("Welche Oberlieger hat die Tiebel?")).toEqual(["Tiebel"]);
    expect(extractWaterCandidates("Einzugsgebiet der Tiebel in Feldkirchen")).toEqual(["Tiebel"]);
    expect(extractWaterCandidates("einzugsgebiet der tiebel")).toEqual(["tiebel"]);
    expect(extractWaterCandidates("Einzugsgebiet Tiebel")).toEqual(["Tiebel"]);
    expect(extractWaterCandidates("Oberlieger Tiebel?")).toEqual(["Tiebel"]);
    expect(extractWaterCandidates("Wie groß ist das Einzugsgebiet hier?")).toEqual([]);
    expect(extractWaterCandidates("einzugsgebiet von der tiebel")).toEqual(["tiebel"]);
    expect(extractWaterCandidates("Einzugsgebiet Glan Kanal")).toEqual(["Glan Kanal", "Glan"]);
    expect(extractWaterCandidates("welches einzugsgebiet hat die tiebel?")).toContain("tiebel");
    expect(extractWaterCandidates("welche oberlieger hat die tiebel?")).toContain("tiebel");
  });
});
