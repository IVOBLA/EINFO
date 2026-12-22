// Glossar der Stabsbegriffe: Regeln mit fiktiven Texten, danach die Fälle des KI-Benchmarks gegen den ausgelieferten Index.
import { describe, it, expect, vi, beforeAll } from "vitest";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { expandStaffQuery, glossaryDigest, normalizeForGlossary, staffGlossary, staffGlossaryMatches } from "../server/rag/staff_glossary.js";
import { standardCases } from "../../modules/ki-benchmark/catalog.mjs";

const indexDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../knowledge_index");
vi.mock("../server/config.js", async (importOriginal) => {
  const actual = await importOriginal();
  // Nur der ausgelieferte Index, nie ein lokal aufgebauter.
  return { ...actual, CONFIG: { ...actual.CONFIG, knowledgeIndexLocalDir: actual.CONFIG.knowledgeIndexDir } };
});
const embedMock = vi.fn();
vi.mock("../server/rag/embedding.js", () => ({ embedText: (...args) => embedMock(...args), embedTextBatch: vi.fn() }));

const filler = " Dieser fiktive Text füllt das Kapitel, damit es länger als ein Eintrag im Inhaltsverzeichnis ist und als Kapitel zählt.";
const chapter = (n, text) => `4.5.${n + 1}. Aufgaben des Sachgebietes ${n} – Beispiel Das Sachgebiet ${n} ${text}${filler} `;
const find = (query, texts, options) => {
  const chunks = texts.map((text) => (typeof text === "string" ? { text, fileName: "fiktiv.pdf" } : text));
  return staffGlossaryMatches(query, chunks, chunks.map((_, i) => i), options);
};

describe("Glossar der Stabsbegriffe (fiktive Texte)", () => {
  it("gleicht Silbentrennung, Sperrschrift und Umlaute an", () => {
    expect(normalizeForGlossary("Meldeauf- nahmeformular")).toBe("meldeaufnahmeformular");
    expect(normalizeForGlossary("a. M e l d e f o r m u l a r Text")).toContain("meldeformular text");
    expect(normalizeForGlossary("Maßnah - men")).toBe("massnahmen");
    expect(normalizeForGlossary("Ein- und Ausgänge")).toBe("ein und ausgange");
  });
  it("findet zu „Meldung“ und „Meldezettel“ das Meldeaufnahmeformular", () => {
    const texts = ["Meldung und Angaben ohne Fachbegriff.", "Im Meldeaufnahmeformular sind folgende Angaben einfügbar."];
    expect(find("Welche Angaben gehören auf eine Meldung?", texts)).toEqual([1]);
    expect(find("Welche Angaben braucht der Meldezettel?", texts)).toEqual([1]);
  });
  it("ordnet Sachgebiet oder Stelle samt Tätigkeit nur dem passenden Kapitel zu", () => {
    const texts = [chapter(1, "zählt Boote.") + chapter(2, "malt Tafeln."), chapter(3, "pflegt den Garten und plant Beete.")];
    expect(find("Welche Stelle pflegt den Garten?", texts)).toEqual([1]);
    expect(find("Welches Sachgebiet malt Tafeln?", texts)).toEqual([0]);
    // Je zur Hälfte aus zwei Kapiteln: Kein einzelnes Kapitel deckt mehr als ein Viertel der Frage ab.
    expect(find("Welche Stelle zählt Vögel, malt Bilder und repariert?", texts)).toEqual([]);
  });
  it("wählt bei ausdrücklich genanntem Sachgebiet nur dessen Kapitel", () => {
    const texts = [chapter(1, "zählt Boote."), chapter(4, "liefert Decken.")];
    expect(find("Welche Aufgaben hat das Sachgebiet S4?", texts)).toEqual([1]);
    expect(find("Was sind die Aufgaben des Sachgebietes 4?", texts)).toEqual([1]);
    expect(find("Welche Aufgaben hat das Sachgebiet S6?", texts)).toEqual([]);
    expect(find("Welche Aufgaben hat eine Stelle?", texts)).toEqual([]);
  });
  it("löst mit S1–S6, „SG“, Rolle und Stabsfunktion die Kapitelsuche aus", () => {
    const texts = [chapter(1, "zählt Boote."), chapter(4, "liefert Decken.")];
    expect(find("Welche Aufgaben übernimmt S1 im Stab?", texts)).toEqual([0]);
    expect(find("Was macht SG 4?", texts)).toEqual([1]);
    expect(find("Welche Rolle zählt Boote?", texts)).toEqual([0]);
    expect(find("Welche Stabsfunktion liefert Decken?", texts)).toEqual([1]);
  });
  it("erzwingt bei S1–S6 in anderem Zusammenhang kein Kapitel", () => {
    const texts = [chapter(2, "malt Tafeln."), chapter(3, "plant Beete.")];
    expect(find("Was meldet S2 an S3?", texts)).toEqual([]);
    expect(find("Plant S2 oder S3 die Beete?", texts)).toEqual([1]);
    expect(find("Was machen S2 und S3?", texts)).toHaveLength(1);
  });
  it("wertet Verpflegung, Treibstoff und Nachschub nur beim Vergleich als Versorgung", () => {
    const texts = [chapter(1, "zählt Boote."), chapter(4, "regelt die Versorgung.")];
    expect(find("Welche Rolle organisiert Verpflegung, Treibstoff und Materialnachschub?", texts)).toEqual([1]);
    expect(find("Welche Stelle liefert Kraftstoff?", [texts[0]])).toEqual([]);
    expect(find("Welche Angaben zum Treibstoff gehören in die Meldung?", ["Das Meldeaufnahmeformular regelt die Versorgung."])).toEqual([]);
  });
  it("übergeht Inhaltsverzeichnisse und Fragen ohne Tätigkeit", () => {
    expect(find("Welche Stelle betreut Versorgung?", ["4.5.5. Aufgaben des Sachgebietes 4 – Versorgung (S4) Seite 44 4.5.6. Weiteres Seite 45"])).toEqual([]);
    expect(expandStaffQuery("Welche Stelle ist das?")).toEqual([]);
    expect(expandStaffQuery("Wo ist die Einsatzstelle am Teich?")).toEqual([]);
  });
  it("setzt Leiter des Stabes und LtStb mit Leiter der Stabsarbeit gleich", () => {
    const texts = ["Der Leiter des Gartens gießt Blumen.", "Dem Leiter der Stabsarbeit obliegen Aufgaben im Stab."];
    expect(find("Welche Aufgaben hat der Leiter des Stabes?", texts)).toEqual([1]);
    expect(find("Welche Aufgaben hat der LtStb?", texts)).toEqual([1]);
  });
  it("verdrängt nichts, wenn der Begriff nur nebenbei vorkommt", () => {
    expect(find("Wie wird eine unbestätigte Meldung behandelt?", ["Das Meldeaufnahmeformular liegt im Regal."])).toEqual([]);
  });
  it("liefert höchstens einen Abschnitt je Eintrag, bevorzugt aus der Richtlinie, und beachtet die Filter", () => {
    const text = "Das Meldeaufnahmeformular enthält Angaben.";
    const chunks = [{ text, fileName: "fiktiv.pdf" }, { text, fileName: staffGlossary.preferredSources[0] + "_x.pdf" }, { text, fileName: "fiktiv.pdf" }];
    expect(staffGlossaryMatches("Angaben der Meldung", chunks, [0, 1, 2])).toEqual([1]);
    expect(staffGlossaryMatches("Angaben der Meldung", chunks, [0, 2])).toEqual([0]);
  });
  it("ändert den Digest bei jeder Glossaränderung", () => {
    expect(glossaryDigest()).toMatch(/^[a-f0-9]{64}$/);
    expect(glossaryDigest({ ...staffGlossary, version: "andere" })).not.toBe(glossaryDigest());
  });
});

describe("ausgelieferter Index", () => {
  let chunks, vectors, search;
  beforeAll(async () => {
    chunks = JSON.parse(fs.readFileSync(path.join(indexDir, "meta.json"), "utf8")).chunks;
    vectors = JSON.parse(fs.readFileSync(path.join(indexDir, "embeddings.json"), "utf8")).vectors;
    const { getKnowledgeContextVector } = await import("../server/rag/rag_vector.js");
    // Produktive Grenzen; „embedding“ steht für die (hier nicht verfügbare) Einbettung der Frage.
    search = async (query, embedding, glossary = true) => {
      embedMock.mockReset().mockResolvedValue(Float32Array.from(embedding));
      let used = [];
      await getKnowledgeContextVector(query, { topK: 5, maxChars: 2500, threshold: 0.35, strict: true, glossary, onChunks: (list) => { used = list; } });
      return used;
    };
  }, 60000);
  const chat = standardCases.filter((item) => item.task === "chat");
  const prompt = (id) => chat.find((item) => item.id === id).prompt;
  const ids = (list) => list.map((item) => Number(item.id));
  // Beliebiger fachfremder Vektor: Die Fundstelle muss allein über das Glossar kommen.
  const unrelated = () => vectors[0];

  it("liefert für Fall 3 und 7 die maßgeblichen Abschnitte der Richtlinie", async () => {
    const plan = await search(prompt("chat-fachfrage-3"), unrelated());
    expect(ids(plan)[0]).toBe(1396);
    expect(plan[0]).toMatchObject({ structured: true, reason: "keyword" });
    expect(plan[0].text).toContain("Plan der Durchführung und die Aufträge");
    const form = await search(prompt("chat-fachfrage-7"), unrelated());
    expect(ids(form)[0]).toBe(1410);
    expect(form[0].text).toContain("Absender oder Adressat");
    expect(ids(await search(prompt("chat-fachfrage-3"), unrelated(), false))).not.toContain(1396);
  });
  it("bettet weiterhin die unveränderte Frage ein und wirkt nur auf Anforderung", async () => {
    const question = prompt("chat-fachfrage-7");
    await search(question, unrelated());
    expect(embedMock.mock.calls).toEqual([[question, undefined]]);
  });
  it("nutzt das Glossar im Weg des Stabschats", async () => {
    const { getEnhancedContext } = await import("../server/rag/query_router.js");
    const { emptyGeo } = await import("../../modules/ki-benchmark/knowledgeProvider.mjs");
    for (const [id, expected] of [["chat-fachfrage-3", 1396], ["chat-fachfrage-7", 1410]]) {
      const question = prompt(id);
      let used = [];
      embedMock.mockReset().mockResolvedValue(Float32Array.from(unrelated()));
      const { context } = await getEnhancedContext(question, { scopeQuestions: [question], taskType: "chat", maxChars: 3000,
        isolated: { taskConfig: { geo: { geoSource: "db" } }, geo: emptyGeo, knowledge: { strict: true, onChunks: (list) => { used = list; } } } });
      expect(ids(used)).toContain(expected);
      expect(context).toContain(used[0].text);
    }
  });
  it("liefert für chat-s1 Kapitel 4.5.2 und für chat-s4 Kapitel 4.5.5", async () => {
    for (const [id, start, text] of [["chat-s1", "Aufgaben des Sachgebietes 1 – Personal (S1) Abbildung", "allen personellen"],
      ["chat-s4", "Aufgaben des Sachgebietes 4 – Versorgung (S4) Abbildung", "Organisieren von Fremdleistungen"]]) {
      const used = await search(prompt(id), unrelated());
      const hit = used.find((item) => item.fileName.startsWith("Richtlinie_fuer") && item.text.includes(start));
      expect(hit, id).toMatchObject({ structured: true, reason: "keyword" });
      expect(hit.text, id).toContain(text);
    }
    expect(staffGlossaryMatches("Was meldet S2 an S3?", chunks, chunks.map((_, i) => i))).toEqual([]);
  });
  it("ergänzt bei den übrigen Fällen nur Abschnitte der maßgeblichen Seite", () => {
    const all = chunks.map((_, i) => i);
    const hits = Object.fromEntries(chat.map((item) => [item.id, staffGlossaryMatches(item.prompt, chunks, all)]).filter(([, list]) => list.length));
    expect(chat).toHaveLength(40);
    const chapterOf = (n) => chunks.findIndex((chunk) => chunk.fileName.startsWith("Richtlinie_fuer") && chunk.text.includes(`Abbildung: Aufgaben des Sachgebietes ${n} (S${n}) Das Sachgebiet ${n} `));
    expect(hits).toEqual({ "chat-s1": [chapterOf(1)], "chat-s4": [chapterOf(4)], "chat-fachfrage-2": [1395], "chat-fachfrage-3": [1396], "chat-fachfrage-4": [1397], "chat-fachfrage-7": [1410] });
    for (const [id, [index]] of Object.entries(hits)) {
      const { file, page } = chat.find((item) => item.id === id).source;
      expect(chunks[index].fileName).toBe(file);
      if (page !== 43) expect(chunks[index].text).toContain("Seite " + (id === "chat-fachfrage-7" ? page + 1 : page));
    }
  });
  it("verliert keine maßgebliche Fundstelle, die die Vektorsuche an erster Stelle liefert", async () => {
    let checked = 0;
    for (const item of chat) {
      const { file, page } = item.source;
      if (!file) continue;
      const own = chunks.findIndex((chunk) => chunk.fileName === file && (page === null || new RegExp("(?:Stand [\\d-]+|\\d{4}) Seite " + page + "\\b").test(chunk.text)));
      if (own < 0) continue;
      checked++;
      const before = ids(await search(item.prompt, vectors[own], false)), after = ids(await search(item.prompt, vectors[own]));
      expect(before, item.id).toContain(own);
      expect(after, item.id).toContain(own);
    }
    expect(checked).toBeGreaterThan(25);
  }, 60000);
  it("liefert zu jedem genannten Sachgebiet dessen Kapitel", () => {
    const all = chunks.map((_, i) => i);
    // Kapitel 3 steht angeschnitten in 1395 und vollständig in 1396.
    expect(staffGlossaryMatches("Welche Aufgaben hat S3 als Sachgebiet?", chunks, all)).toEqual([1396]);
    for (let n = 1; n <= 6; n++) {
      const [index] = staffGlossaryMatches(`Welche Aufgaben hat das Sachgebiet S${n}?`, chunks, all);
      expect(chunks[index]?.fileName, "S" + n).toContain("Richtlinie_fuer_das_Fuehren");
      expect(chunks[index].text, "S" + n).toContain(`Das Sachgebiet ${n} `);
    }
  });
  it("lässt die 50 Geo-Suchfälle unberührt", () => {
    const geo = standardCases.filter((item) => item.task === "rag");
    expect(geo).toHaveLength(50);
    for (const item of geo) expect(expandStaffQuery(item.prompt), item.id).toEqual([]);
  });
});
