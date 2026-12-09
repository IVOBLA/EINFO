// Meldezettel-Scan mit KI: Vision-Aufrufe je Feld, Server der Aufgabe „scan“, Ergebnis nur als Vorschlag
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { cleanTranscription, createScanAi } from "../services/scan/scanAi.mjs";
import { createScanService } from "../services/scan/scanService.mjs";
import { createScanInbox, cropName } from "../services/scan/scanInbox.mjs";
import { normalizeScanConfig } from "../utils/scanConfig.mjs";
import { applyLlmServers, normalizeTaskConfig, selectTaskConfig } from "../utils/llmTaskConfig.mjs";

test("Antworten des Modells werden bereinigt und Datum/Uhrzeit vereinheitlicht", () => {
  assert.equal(cleanTranscription("datum", "8.12.26"), "08.12.2026");
  assert.equal(cleanTranscription("zeit", "Text: 9.05 Uhr"), "09:05");
  assert.equal(cleanTranscription("zeit", "1015"), "10:15");
  assert.equal(cleanTranscription("nr", "Nr. 123"), "123");
  assert.equal(cleanTranscription("information", "„Keller überflutet“"), "Keller überflutet");
  assert.equal(cleanTranscription("information", "LEER"), "");
  assert.equal(cleanTranscription("m0.verantwortlich", "```\nS4\n```"), "S4");
});

test("Aufgabe „scan“: Standard-Vision-Modell, Ollama-Server wählbar wie bei allen Aufgaben", () => {
  const base = normalizeTaskConfig({ tasks: {} });
  assert.equal(base.tasks.scan.model, "qwen2.5vl:7b");
  assert.equal(selectTaskConfig(base, "scan").baseUrl, null, "Standard: lokaler Ollama");
  const remote = applyLlmServers({ tasks: {} }, { servers: [{ id: "ki-2", label: "KI 2", baseUrl: "http://10.0.0.20:11434" }], taskServers: { scan: "ki-2" } });
  assert.equal(selectTaskConfig(remote, "scan").baseUrl, "http://10.0.0.20:11434");
});

test("KI liest jedes Handschrift-Feld einzeln mit Bild und Feldhinweis am Server der Aufgabe", async () => {
  const calls = [];
  const fetchFn = async (url, opts) => {
    if (url.endsWith("/api/tags")) return { ok: true, json: async () => ({ models: [{ name: "vision:test" }] }) };
    if (url.endsWith("/api/show")) {
      assert.equal(JSON.parse(opts.body).model, "vision:test");
      return { ok: true, json: async () => ({ capabilities: ["completion", "vision"] }) };
    }
    const body = JSON.parse(opts.body);
    calls.push({ url, body });
    const answer = { "Ein Datum. Antworte im Format TT.MM.JJJJ.": "8.12.2026" }[body.messages[1].content.replace(/^Feld: | Was steht im Bild\?$/g, "")] ?? "Keller überflutet";
    return { ok: true, json: async () => ({ message: { content: answer } }) };
  };
  const ai = createScanAi({
    loadTaskConfig: async () => ({ model: "vision:test", baseUrl: "http://ki2:11434", server: "ki-2", temperature: 0, timeout: 5000, numCtx: 4096, maxTokens: 100 }),
    localBaseUrl: "http://127.0.0.1:11434", fetchFn,
  });
  const progress = [];
  const r = await ai.transcribe({ keys: ["datum", "information"], readCrop: async (k) => Buffer.from(`png-${k}`), onProgress: async (p) => progress.push(p.done) });
  assert.deepEqual(r.suggestions, { datum: { text: "08.12.2026" }, information: { text: "Keller überflutet" } });
  assert.equal(r.server, "ki-2");
  assert.deepEqual(progress, [1, 2]);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "http://ki2:11434/api/chat");
  assert.equal(calls[0].body.model, "vision:test");
  assert.equal(calls[0].body.stream, false);
  assert.deepEqual(calls[0].body.messages[1].images, [Buffer.from("png-datum").toString("base64")]);
});

test("Nicht erreichbarer KI-Server: Abbruch nach dem ersten Feld, Fehler im Ergebnis", async () => {
  let n = 0;
  const ai = createScanAi({
    loadTaskConfig: async () => ({ model: "m", baseUrl: null, timeout: 5000 }),
    localBaseUrl: "http://127.0.0.1:11434",
    fetchFn: async () => { n++; throw new Error("fetch failed"); },
  });
  const r = await ai.transcribe({ keys: ["datum", "zeit", "information"], readCrop: async () => Buffer.from("x") });
  assert.equal(n, 1);
  assert.equal(r.failed, 1);
  assert.match(r.error, /fetch failed/);
  assert.match(r.error, /127\.0\.0\.1:11434.*Modell m/);
});

test("Scan-Dienst startet die KI nach dem Einlesen und speichert die Vorschläge am Scan", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "einfo-scan-ki-"));
  try {
    const scope = { id: "s", generation: 1 };
    const inbox = createScanInbox({ dir });
    let resolveDone;
    const done = new Promise((r) => { resolveDone = r; });
    const ai = {
      enqueue: (fn) => fn().finally(resolveDone),
      transcribe: async ({ keys, readCrop, onProgress }) => {
        const suggestions = {};
        for (const k of keys) { suggestions[k] = { text: `${k}:${(await readCrop(k)).toString()}` }; await onProgress({ suggestions, done: 1 }); }
        return { model: "m", server: "local", suggestions, failed: 0, error: null };
      },
    };
    let aiOn = true;
    const service = createScanService({
      configStore: { load: async () => normalizeScanConfig({ enabled: true, ai: { enabled: aiOn } }) },
      inbox, layoutStore: { load: async () => null }, getScope: async () => scope, readEntry: async () => null, ai, logger: { warn() {} },
    });
    const item = await inbox.create({
      scope, status: "ready", kind: "blank", handwritten: ["datum"], fields: { datum: { type: "text", crop: cropName("datum") } },
    }, { [cropName("datum")]: Buffer.from("BILD") });
    await service.retryAi(item.id);
    await done;
    const stored = await service.get(item.id);
    assert.equal(stored.ai.status, "done");
    assert.deepEqual(stored.ai.suggestions, { datum: { text: "datum:BILD" } });
    const listed = (await service.list()).items[0];
    assert.equal(listed.ai.status, "done");
    assert.equal(listed.ai.suggestions, undefined, "Liste ohne Vorschlagstexte");

    // Nach einem Neustart hängengebliebene Aufträge werden als unterbrochen angezeigt
    await inbox.update(item.id, (it) => ({ ...it, ai: { ...it.ai, status: "running" } }));
    assert.equal((await service.get(item.id)).ai.status, "interrupted");

    aiOn = false;
    await assert.rejects(service.retryAi(item.id), { status: 409 });
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("Fehlendes Modell wird vor Bildübertragung erkannt", async () => {
  const calls = [];
  const ai = createScanAi({
    loadTaskConfig: async () => ({ model: "vision:test", baseUrl: "http://ki:11434", server: "ki" }),
    localBaseUrl: "http://127.0.0.1:11434",
    fetchFn: async (url) => { calls.push(url); return { ok: true, json: async () => ({ models: [] }) }; },
  });
  const result = await ai.transcribe({ keys: ["datum"], readCrop: async () => assert.fail("Kein Bild lesen") });
  assert.deepEqual(calls, ["http://ki:11434/api/tags"]);
  assert.equal(result.failed, 1);
  assert.match(result.error, /vision:test.*Modell nicht installiert/);
});

test("Textmodell wird vor dem Lesen von Scan-Bildern abgelehnt", async () => {
  const calls = [];
  const ai = createScanAi({
    loadTaskConfig: async () => ({ model: "qwen2.5:14b", baseUrl: "http://ki:11434", server: "ki" }),
    localBaseUrl: "http://127.0.0.1:11434",
    fetchFn: async (url) => {
      calls.push(url);
      return { ok: true, json: async () => url.endsWith("/api/tags")
        ? { models: [{ name: "qwen2.5:14b" }] }
        : { capabilities: ["completion"] } };
    },
  });
  const result = await ai.transcribe({ keys: ["datum"], readCrop: async () => assert.fail("Kein Bild lesen") });
  assert.deepEqual(calls, ["http://ki:11434/api/tags", "http://ki:11434/api/show"]);
  assert.equal(result.failed, 1);
  assert.match(result.error, /keine Bilder/);
});

test("Registry-Port ist kein Modelltag: implizites latest wird gefunden", async () => {
  const name = "registry.local:5000/team/vision";
  const calls = [];
  const ai = createScanAi({
    loadTaskConfig: async () => ({ model: name, baseUrl: "http://ki:11434", server: "ki" }),
    localBaseUrl: "http://127.0.0.1:11434",
    fetchFn: async (url) => {
      calls.push(url);
      return { ok: true, json: async () => url.endsWith("/api/tags")
        ? { models: [{ name: name + ":latest" }] }
        : url.endsWith("/api/show") ? { capabilities: ["vision"] }
        : { message: { content: "08.12.2026" } } };
    },
  });
  const result = await ai.transcribe({ keys: ["datum"], readCrop: async () => Buffer.from("BILD") });
  assert.equal(result.failed, 0);
  assert.equal(result.suggestions.datum.text, "08.12.2026");
  assert.deepEqual(calls.filter((u) => !u.endsWith("/api/ps")), ["http://ki:11434/api/tags", "http://ki:11434/api/show", "http://ki:11434/api/chat"]);
});

test("Denkendes Vision-Modell: think=false; große Ausschnitte werden für die KI verkleinert", async () => {
  const { limitImageForAi, AI_MAX_IMAGE_PX } = await import("../services/scan/scanAi.mjs");
  const { encodePng, decodeImage } = await import("../services/scan/imageOps.mjs");
  const big = encodePng({ w: 1600, h: 800, data: new Uint8Array(1600 * 800).fill(200) });
  const small = decodeImage(limitImageForAi(big));
  assert.ok(Math.max(small.w, small.h) <= AI_MAX_IMAGE_PX, `${small.w}×${small.h}`);
  const tiny = decodeImage(limitImageForAi(encodePng({ w: 300, h: 60, data: new Uint8Array(300 * 60).fill(200) })));
  assert.ok(tiny.h >= 96, "kurze Felder werden für die KI vergrößert");

  // Zuschnitt auf die Schrift und Kontrast: großes, fast leeres Feld mit Rahmen und hellem Text oben links
  const { prepareImageForAi } = await import("../services/scan/scanAi.mjs");
  const W = 1500, H = 800, field = new Uint8Array(W * H).fill(170); // graues Papier
  for (let x = 0; x < W; x++) { field[x] = 60; field[(H - 1) * W + x] = 60; field[W + x] = 60; }              // Rahmen oben/unten
  for (let y = 0; y < H; y++) { field[y * W] = 60; field[y * W + W - 1] = 60; field[y * W + 1] = 60; }        // Rahmen links/rechts
  for (let y = 40; y < 90; y++) for (let x = 60; x < 700; x += 7) field[y * W + x] = 120;                     // heller Kugelschreiber
  const prepared = decodeImage(prepareImageForAi(encodePng({ w: W, h: H, data: field })));
  assert.ok(prepared.h < prepared.w / 3, `auf die Schriftzeile zugeschnitten (${prepared.w}×${prepared.h})`);
  const min = prepared.data.reduce((m, v) => Math.min(m, v), 255), max = prepared.data.reduce((m, v) => Math.max(m, v), 0);
  assert.ok(min < 40 && max > 240, `Kontrast gespreizt (${min}–${max})`);

  const bodies = [];
  const fetchFn = async (url, opts) => {
    if (url.endsWith("/api/tags")) return { ok: true, json: async () => ({ models: [{ name: "qwen3-vl:8b" }] }) };
    if (url.endsWith("/api/show")) return { ok: true, json: async () => ({ capabilities: ["completion", "vision", "thinking"] }) };
    bodies.push(JSON.parse(opts.body));
    return { ok: true, json: async () => ({ message: { content: "S2" } }) };
  };
  const ai = createScanAi({ loadTaskConfig: async () => ({ model: "qwen3-vl:8b", timeout: 5000 }), localBaseUrl: "http://ki:11434", fetchFn });
  await ai.transcribe({ keys: ["anvon"], readCrop: async () => big });
  assert.equal(bodies[0].think, false);
  const sent = decodeImage(Buffer.from(bodies[0].messages[1].images[0], "base64"));
  assert.ok(Math.max(sent.w, sent.h) <= AI_MAX_IMAGE_PX);
});
test("Grafikspeicher: andere Modelle vor jedem Feld entladen, Scan-Modell nach dem letzten Zettel", async () => {
  const unloaded = [], order = [];
  let loaded = ["einfo-balanced:latest", "qwen3-vl:8b"];
  const fetchFn = async (url, opts) => {
    if (url.endsWith("/api/tags")) return { ok: true, json: async () => ({ models: [{ name: "qwen3-vl:8b" }] }) };
    if (url.endsWith("/api/show")) return { ok: true, json: async () => ({ capabilities: ["vision"] }) };
    if (url.endsWith("/api/ps")) return { ok: true, json: async () => ({ models: loaded.map((name) => ({ name })) }) };
    if (url.endsWith("/api/generate")) {
      const { model, keep_alive } = JSON.parse(opts.body);
      assert.equal(keep_alive, 0);
      unloaded.push(model); loaded = loaded.filter((m) => m !== model); order.push(`entladen ${model}`);
      return { ok: true, json: async () => ({}) };
    }
    order.push("chat");
    if (!loaded.includes("qwen3-vl:8b")) loaded.push("qwen3-vl:8b");
    loaded.push("einfo-balanced:latest"); // Lageanalyse lädt zwischendurch nach
    return { ok: true, json: async () => ({ message: { content: "S2" } }) };
  };
  const ai = createScanAi({ loadTaskConfig: async () => ({ model: "qwen3-vl:8b", baseUrl: "http://ki:11434" }), localBaseUrl: "http://127.0.0.1:11434", fetchFn, logger: { info() {}, warn() {} } });
  assert.deepEqual(await ai.status(), { busy: false, model: "qwen3-vl:8b", baseUrl: "http://ki:11434" });
  let busyDuringWork = null;
  await ai.enqueue(async () => {
    busyDuringWork = (await ai.status()).busy;
    await ai.transcribe({ keys: ["anvon", "kanal"], readCrop: async () => Buffer.from("BILD") });
  });
  assert.equal(busyDuringWork, true, "Chatbot sieht laufende Scan-Aufträge");
  assert.deepEqual(order, ["entladen einfo-balanced:latest", "chat", "entladen einfo-balanced:latest", "chat", "entladen qwen3-vl:8b"]);
  assert.equal((await ai.status()).busy, false);
});

