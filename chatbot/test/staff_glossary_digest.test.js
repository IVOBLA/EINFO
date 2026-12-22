// Der Fingerabdruck der Wissensbasis (KI-Benchmark) umfasst das Glossar: Eine Änderung macht Läufe „nicht vergleichbar“.
import { expect, it, vi } from "vitest";

let digest = "a";
vi.mock("../server/rag/staff_glossary.js", () => ({ glossaryDigest: () => digest, staffGlossaryMatches: () => [] }));

it("ändert den Indexdigest mit dem Glossar", async () => {
  const describe = async (value) => {
    digest = value;
    vi.resetModules();
    return (await import("../server/rag/rag_vector.js")).describeKnowledgeIndex();
  };
  const first = await describe("a"), changed = await describe("b"), again = await describe("a");
  expect(first.usable).toBe(true);
  expect(changed.digest).not.toBe(first.digest);
  expect(again).toEqual(first);
}, 60000);
