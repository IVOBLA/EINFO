// Tests für Websuche (Chat): Adresserkennung, vorrangige Quellen, Zeitbindung, Offline-Verhalten
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";

let tmpDir;

beforeAll(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "einfo-web-"));
  process.env.EINFO_DATA_DIR = tmpDir;
});

afterAll(() => {
  delete process.env.EINFO_DATA_DIR;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("extractAddressCandidates", () => {
  it("erkennt österreichische Adressen mit PLZ", async () => {
    const { extractAddressCandidates } = await import("../server/geo/local_places.js");
    const text = "Baufirma Muster GmbH, Hauptstraße 12, 9560 Feldkirchen. Tel 04276 1234. " +
      "Lager: 10.-Oktober-Straße 3a, 9560 Feldkirchen in Kärnten; sonst nichts.";
    const res = extractAddressCandidates(text);
    expect(res.length).toBe(2);
    expect(res[0]).toMatchObject({ street: "Hauptstraße", housenumber: "12", postcode: "9560", city: "Feldkirchen" });
    expect(res[1].street).toContain("Oktober-Straße");
    expect(res[1].housenumber).toBe("3a");
  });

  it("nimmt kein vorangehendes Wort in den Straßennamen, erlaubt aber zweiteilige Straßen", async () => {
    const { extractAddressCandidates } = await import("../server/geo/local_places.js");
    const res = extractAddressCandidates("Lager Bahnhofstraße 7, 9560 Feldkirchen. Büro Villacher Straße 5, 9560 Feldkirchen.");
    expect(res.map((r) => r.street)).toEqual(["Bahnhofstraße", "Villacher Straße"]);
  });

  it("liefert nichts ohne PLZ", async () => {
    const { extractAddressCandidates } = await import("../server/geo/local_places.js");
    expect(extractAddressCandidates("Hauptstraße 12 in Feldkirchen")).toEqual([]);
  });
});

describe("web_config", () => {
  it("legt web_sources.json an und ist standardmäßig deaktiviert", async () => {
    const { getWebConfig } = await import("../server/web/web_config.js");
    const cfg = getWebConfig();
    expect(cfg.enabled).toBe(false);
    expect(fs.existsSync(path.join(tmpDir, "conf", "web_sources.json"))).toBe(true);
  });

  it("erkennt zeitgebundene Inhalte", async () => {
    const { isZeitgebunden } = await import("../server/web/web_config.js");
    expect(isZeitgebunden("Wie ist der Pegel der Tiebel?")).toBe(true);
    expect(isZeitgebunden("Wer ist für den Katastrophenschutz zuständig?")).toBe(false);
  });

  it("sortiert vorrangige Quellen nach Priorität", async () => {
    const { matchPrioritySources } = await import("../server/web/web_search.js");
    const { getWebConfig } = await import("../server/web/web_config.js");
    const src = matchPrioritySources("Hochwasser und Unwetter Warnung", getWebConfig());
    expect(src.map((s) => s.id)).toEqual(["hydrographie-kaernten", "geosphere"]);
  });
});

describe("getWebContext", () => {
  it("liefert leeren Kontext, wenn deaktiviert", async () => {
    const { getWebContext } = await import("../server/web/web_search.js");
    const res = await getWebContext("Wetter morgen?");
    expect(res.used).toBe(false);
  });

  it("bricht offline nicht ab (fetch wirft)", async () => {
    const confFile = path.join(tmpDir, "conf", "web_sources.json");
    const cfg = JSON.parse(fs.readFileSync(confFile, "utf8"));
    cfg.enabled = true;
    cfg.ollamaApiKey = "test";
    cfg.decision = "always";
    fs.writeFileSync(confFile, JSON.stringify(cfg));
    const future = new Date(Date.now() + 5000);
    fs.utimesSync(confFile, future, future);

    const spy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("fetch failed"));
    const { getWebContext } = await import("../server/web/web_search.js");
    const res = await getWebContext("Pegel Tiebel aktuell?");
    expect(res.used).toBe(false);
    expect(res.context).toBe("");
    spy.mockRestore();
  });

  it("markiert Ergebnisse vorrangiger zeitgebundener Quellen", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({
      results: [{ title: "Pegel Tiebel", url: "https://hydrographie.ktn.gv.at/pegel/tiebel", content: "Wasserstand 120 cm" }]
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    const { getWebContext } = await import("../server/web/web_search.js");
    const res = await getWebContext("Wie hoch ist der Pegel?");
    expect(res.used).toBe(true);
    expect(res.results[0].zeitgebunden).toBe(true);
    expect(res.sources[0]).toMatchObject({ type: "web", zeitgebunden: true });
    expect(res.context).toContain("[zeitgebunden]");
    spy.mockRestore();
  });
});

describe("Datenschutz und Kontextgrenzen (Codex-Review)", () => {
  it("buildSafeQuery lässt nur Positivliste durch (Codex-Beispiele)", async () => {
    const { buildSafeQuery } = await import("../server/web/web_search.js");
    const { getWebConfig } = await import("../server/web/web_config.js");
    const cfg = getWebConfig();
    const q = buildSafeQuery("Wetter bei Einsatz Hauptstraße 12, vermisste Person Max Muster, Tel 0664 1234567, test@x.at", cfg);
    expect(q).toBe("wetter");
    // Einrichtung + Ort ohne Themenwort -> gar keine Suche
    expect(buildSafeQuery("Brand im Kindergarten Sonnenschein in Feldkirchen", cfg)).toBe("");
    // mehrteilige Adresse fällt komplett weg, öffentlicher Ort bleibt
    expect(buildSafeQuery("Pegel St. Veiter Straße 12 Feldkirchen", cfg)).toBe("pegel st feldkirchen");
    expect(buildSafeQuery("Telefonnummer Bezirkshauptmannschaft Feldkirchen?", cfg)).toBe("telefonnummer bezirkshauptmannschaft feldkirchen");
  });

  it("vorrangige Quellen bekommen nur Stichwörter + Region, nie die Frage", async () => {
    const { buildSourceQuery } = await import("../server/web/web_search.js");
    const src = { keywords: ["pegel", "tiebel", "glan"] };
    const q = buildSourceQuery(src, "Pegel der Tiebel bei Einsatz Hauptstraße 12?", { searchRegion: "Kärnten" });
    expect(q).toBe("pegel tiebel Kärnten");
  });

  it("gibt nur Ergebnisse zurück, die in den Kontext passen", async () => {
    const confFile = path.join(tmpDir, "conf", "web_sources.json");
    const cfg = JSON.parse(fs.readFileSync(confFile, "utf8"));
    Object.assign(cfg, { enabled: true, ollamaApiKey: "k", decision: "always", maxContextChars: 1500 });
    fs.writeFileSync(confFile, JSON.stringify(cfg));
    const future = new Date(Date.now() + 10000);
    fs.utimesSync(confFile, future, future);

    const many = Array.from({ length: 5 }, (_, i) => ({ title: `Seite ${i}`, url: `https://ex${i}.at/a`, content: "x".repeat(1500) }));
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      new Response(JSON.stringify({ results: many }), { status: 200, headers: { "Content-Type": "application/json" } }));
    const { getWebContext } = await import("../server/web/web_search.js");
    const res = await getWebContext("Telefonnummer der Bezirkshauptmannschaft Feldkirchen bei Einsatz Hauptstraße 12?");
    expect(res.used).toBe(true);
    expect(res.results.length).toBe(1);
    expect(res.sources.length).toBe(1);
    expect(res.results[0].content.length).toBeLessThanOrEqual(1200);
    // Suchbegriff an den Provider ist bereinigt
    const queries = spy.mock.calls.map((c) => JSON.parse(c[1].body).query);
    // vorrangige Quelle (Land Kärnten): nur Stichwort + Region
    expect(queries).toContain("bezirkshauptmannschaft Kärnten site:ktn.gv.at");
    // allgemeine Suche: nur Positivliste, keine Adresse / kein "Einsatz"
    expect(queries).toContain("telefonnummer bezirkshauptmannschaft feldkirchen");
    expect(queries.join(" ")).not.toMatch(/hauptstraße|12|einsatz/i);
    spy.mockRestore();
  });
});

