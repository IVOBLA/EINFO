import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeSpeechConfig, speechAccessForUser, whisperNeedsRestart, inferenceTimeoutMs, DEFAULT_SPEECH_CONFIG } from "../utils/speechConfig.js";
import { JobQueue } from "../utils/jobQueue.js";
import { parseWav16kMono } from "../utils/wav.js";

test("sanitize: Defaults bei Müll", () => {
  const c = sanitizeSpeechConfig("x");
  assert.equal(c.whisper.enabled, false);
  assert.equal(c.browser.requireLocal, true);
  assert.deepEqual(c.roles, {});
  assert.equal(c.whisper.port, DEFAULT_SPEECH_CONFIG.whisper.port);
});

test("sanitize: Grenzen, Modellname, Rollen", () => {
  const c = sanitizeSpeechConfig({
    preferred: "whisper",
    browser: { requireLocal: false, lang: "de-AT" },
    whisper: { enabled: true, model: "../../etc/passwd", threads: 999, language: "DE", port: 80, maxSeconds: 1, maxQueue: 0, prompt: "x".repeat(900) },
    roles: { S2: { browser: true, whisper: false }, Leer: { browser: false, whisper: false }, "": { browser: true } },
  });
  assert.equal(c.preferred, "whisper");
  assert.equal(c.browser.requireLocal, false);
  assert.equal(c.browser.lang, "de-AT");
  assert.equal(c.whisper.model, "small");       // Pfad-Trick abgewiesen
  assert.equal(c.whisper.threads, 32);
  assert.equal(c.whisper.language, "de");
  assert.equal(c.whisper.port, 1024);
  assert.equal(c.whisper.maxSeconds, 5);
  assert.equal(c.whisper.maxQueue, 1);
  assert.equal(c.whisper.prompt.length, 500);
  assert.deepEqual(Object.keys(c.roles), ["S2"]);
});

test("Rollen-Freigabe: Vereinigung über alle Rollen", () => {
  const cfg = sanitizeSpeechConfig({ roles: { S2: { browser: true }, MS: { whisper: true } } });
  const has = (u, r) => u.roles.includes(r);
  assert.deepEqual(speechAccessForUser(cfg, { roles: ["S2"] }, has), { browser: true, whisper: false, files: false });
  assert.deepEqual(speechAccessForUser(cfg, { roles: ["S2", "MS"] }, has), { browser: true, whisper: true, files: false });
  assert.deepEqual(speechAccessForUser(cfg, { roles: ["S3"] }, has), { browser: false, whisper: false, files: false });
  assert.deepEqual(speechAccessForUser(cfg, null, has), { browser: false, whisper: false, files: false });
});

test("Neustart nur bei relevanten Änderungen", () => {
  const a = sanitizeSpeechConfig({});
  assert.equal(whisperNeedsRestart(a, sanitizeSpeechConfig({ whisper: { prompt: "neu", maxQueue: 3 } })), false);
  assert.equal(whisperNeedsRestart(a, sanitizeSpeechConfig({ whisper: { threads: 2 } })), true);
  assert.equal(whisperNeedsRestart(a, sanitizeSpeechConfig({ whisper: { model: "base" } })), true);
});

test("JobQueue: serialisiert und begrenzt", async () => {
  const q = new JobQueue({ concurrency: 1, maxQueue: 1 });
  const order = [];
  let release;
  const gate = new Promise((r) => (release = r));
  const p1 = q.push(async () => { order.push("a-start"); await gate; order.push("a-end"); return 1; });
  const p2 = q.push(async () => { order.push("b"); return 2; });
  await assert.rejects(q.push(async () => 3), { code: "QUEUE_FULL" });
  assert.deepEqual(q.stats, { running: 1, waiting: 1 });
  release();
  assert.deepEqual(await Promise.all([p1, p2]), [1, 2]);
  assert.deepEqual(order, ["a-start", "a-end", "b"]);
  assert.deepEqual(q.stats, { running: 0, waiting: 0 });
});

test("JobQueue: Fehler blockieren die Queue nicht", async () => {
  const q = new JobQueue();
  await assert.rejects(q.push(async () => { throw new Error("x"); }), /x/);
  assert.equal(await q.push(async () => "ok"), "ok");
});

function wav(seconds, { rate = 16000, ch = 1, bits = 16, fmt = 1 } = {}) {
  const data = Buffer.alloc(Math.round(seconds * 32000));
  const h = Buffer.alloc(44);
  h.write("RIFF", 0, "ascii"); h.writeUInt32LE(36 + data.length, 4); h.write("WAVE", 8, "ascii");
  h.write("fmt ", 12, "ascii"); h.writeUInt32LE(16, 16); h.writeUInt16LE(fmt, 20); h.writeUInt16LE(ch, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * ch * bits / 8, 28); h.writeUInt16LE(ch * bits / 8, 32); h.writeUInt16LE(bits, 34);
  h.write("data", 36, "ascii"); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

test("WAV-Prüfung", () => {
  assert.deepEqual(parseWav16kMono(wav(2)), { ok: true, seconds: 2 });
  assert.equal(parseWav16kMono(wav(1, { rate: 44100 })).ok, false);
  assert.equal(parseWav16kMono(wav(1, { ch: 2 })).ok, false);
  assert.equal(parseWav16kMono(Buffer.from("nope")).ok, false);
  assert.equal(parseWav16kMono(Buffer.alloc(100)).ok, false);
});

test("Inferenz-Zeitlimit wächst mit der erlaubten Aufnahmedauer", () => {
  assert.equal(inferenceTimeoutMs(5), 120_000);
  assert.equal(inferenceTimeoutMs(120), 300_000);
  assert.equal(inferenceTimeoutMs(300), 660_000);
});

test("Audiodateien: Freigabe und Grenzen", () => {
  const c = sanitizeSpeechConfig({ files: { maxMB: 9999, maxMinutes: 0 }, roles: { MS: { files: true } } });
  assert.deepEqual(c.files, { maxMB: 200, maxMinutes: 1 });
  assert.deepEqual(speechAccessForUser(c, { roles: ["MS"] }, (u, r) => u.roles.includes(r)), { browser: false, whisper: false, files: true });
  assert.deepEqual(sanitizeSpeechConfig({}).files, { maxMB: 50, maxMinutes: 30 });
});


test("Whisper service checks current Config permissions and fails closed on an outage",async()=>{
  const {createWhisperService}=await import("../whisperService.js");
  let current=sanitizeSpeechConfig({roles:{MS:{browser:true}}});
  let unavailable=false,spawns=0;
  const service=createWhisperService({env:{WHISPER_DIR:"/nonexistent-ci-whisper"},spawnFn(){spawns++;throw Error("unexpected spawn");},configStore:{
    async get(){if(unavailable)throw Object.assign(Error("Config unavailable"),{status:503});return structuredClone(current);},
    async update(fn){current=fn(structuredClone(current));return structuredClone(current);},
  }});
  assert.equal((await service.getConfig()).roles.MS.browser,true);
  unavailable=true;
  await assert.rejects(service.getConfig(),{status:503});
  await assert.rejects(service.transcribe(Buffer.alloc(0)),{status:503});
  unavailable=false;
  current=sanitizeSpeechConfig({});
  assert.deepEqual((await service.getConfig()).roles,{});
  assert.equal(spawns,0);
});

test("Live-Diktat: Standard an, Grenzen, nur ausdrücklich false schaltet ab", async () => {
  const { buildWhisperPrompt, parseSpeechContext } = await import("../utils/speechConfig.js");
  const d = sanitizeSpeechConfig({ whisper: {} });
  assert.deepEqual([d.whisper.live, d.whisper.liveSilenceMs, d.whisper.liveMaxSeconds], [true, 700, 15]);
  const c = sanitizeSpeechConfig({ whisper: { live: false, liveSilenceMs: 50, liveMaxSeconds: 99 } });
  assert.deepEqual([c.whisper.live, c.whisper.liveSilenceMs, c.whisper.liveMaxSeconds], [false, 300, 30]);
  // Kontext: URL-kodiert, Steuerzeichen raus, nur die letzten 200 Zeichen
  assert.equal(parseSpeechContext(encodeURIComponent("Brücke\n gesperrt")), "Brücke gesperrt");
  assert.equal(parseSpeechContext("%E0%A4%A"), "");
  assert.equal(parseSpeechContext(encodeURIComponent("a".repeat(500))).length, 200);
  assert.equal(parseSpeechContext(undefined), "");
  assert.equal(buildWhisperPrompt("Tiebel, TLF", "Die Brücke ist"), "Tiebel, TLF Die Brücke ist");
  assert.equal(buildWhisperPrompt("", ""), "");
});
