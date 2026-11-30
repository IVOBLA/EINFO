import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import express from "express";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createAudioFileService, isAllowedAudioName } from "../audioFileService.js";
import { createSpeechRoutes } from "../routes/speechRoutes.js";
import { sanitizeSpeechConfig } from "../utils/speechConfig.js";
import { makeWav16kMono, splitAtSilence, wavDataOffset } from "../utils/wav.js";
import { JobQueue } from "../utils/jobQueue.js";

const haveFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;

// 16 kHz Test-PCM: Tonbursts mit 1 s Stille jeweils bei den angegebenen Sekunden
function tonePcm(seconds, silenceAt = []) {
  const pcm = new Int16Array(seconds * 16000);
  for (let i = 0; i < pcm.length; i++) {
    const t = i / 16000;
    const quiet = silenceAt.some((s) => t >= s && t < s + 1);
    pcm[i] = quiet ? 0 : Math.round(Math.sin(i / 12) * 8000);
  }
  return pcm;
}

test("splitAtSilence schneidet in der Stille und verliert nichts", () => {
  const pcm = tonePcm(150, [58, 119]);
  const cuts = splitAtSilence(pcm, { targetSec: 60 });
  assert.equal(cuts[0][0], 0);
  assert.equal(cuts.at(-1)[1], pcm.length);
  for (let i = 1; i < cuts.length; i++) assert.equal(cuts[i][0], cuts[i - 1][1]);
  // Schnittpunkte liegen in den Stillen (58–59 s, 119–120 s)
  assert.ok(cuts[0][1] / 16000 >= 58 && cuts[0][1] / 16000 <= 59);
  assert.ok(cuts[1][1] / 16000 >= 119 && cuts[1][1] / 16000 <= 120);
  assert.equal(splitAtSilence(tonePcm(30)).length, 1);
});

test("WAV-Hilfen: makeWav16kMono + wavDataOffset", () => {
  const w = makeWav16kMono(new Int16Array([1, 2, 3]));
  assert.equal(wavDataOffset(w), 44);
  assert.equal(w.length, 44 + 6);
});

test("JobQueue: niedrige Priorität wartet hinter Diktat und zählt nicht gegen maxQueue", async () => {
  const q = new JobQueue({ concurrency: 1, maxQueue: 1 });
  const order = [];
  let release; const gate = new Promise((r) => (release = r));
  const run = q.push(async () => { await gate; order.push("läuft"); });
  const low1 = q.push(async () => { order.push("low1"); }, { low: true });
  const low2 = q.push(async () => { order.push("low2"); }, { low: true });
  const dictation = q.push(async () => { order.push("diktat"); });  // überholt die wartenden low-Aufträge
  await assert.rejects(q.push(async () => {}), { code: "QUEUE_FULL" }); // maxQueue=1 durch Diktat belegt
  release();
  await Promise.all([run, low1, low2, dictation]);
  assert.deepEqual(order, ["läuft", "diktat", "low1", "low2"]);
});

test("Dateiendungen", () => {
  assert.ok(isAllowedAudioName("Funk 12.MP3"));
  assert.ok(isAllowedAudioName("memo.m4a"));
  assert.ok(!isAllowedAudioName("evil.sh"));
  assert.ok(!isAllowedAudioName("noext"));
});

function fakeWhisper(texts = []) {
  const calls = [];
  return {
    calls,
    getConfig: () => cfg,
    getStatus: () => ({ status: "running" }),
    transcribe: async (wav, opts) => { calls.push({ bytes: wav.length, low: !!opts?.low }); return texts[calls.length - 1] ?? `Teil ${calls.length}`; },
  };
}
const cfg = sanitizeSpeechConfig({ whisper: { enabled: true }, files: { maxMB: 5, maxMinutes: 3 }, roles: { S2: { files: true } } });

async function makeAudio(dir, name, pcm) {
  const wav = path.join(dir, "in.wav");
  fs.writeFileSync(wav, makeWav16kMono(pcm));
  const out = path.join(dir, name);
  const r = spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-i", wav, out]);
  assert.equal(r.status, 0, String(r.stderr));
  return out;
}
async function waitDone(svc, id, uid, ms = 20000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const j = svc.get(id, uid);
    if (j && (j.status === "done" || j.status === "error")) return j;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("Timeout");
}

test("Audiodatei: mp3 -> ffmpeg -> Abschnitte -> Text (mit niedriger Priorität)", { skip: !haveFfmpeg }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-"));
  const mp3 = await makeAudio(dir, "memo.mp3", tonePcm(50, [19, 39]));
  const w = fakeWhisper();
  const svc = createAudioFileService({ whisper: w, getConfig: () => cfg, logger: { warn() {} }, segmentSeconds: 20 });
  const tmp = path.join(svc.workDir(), "upload1");
  fs.copyFileSync(mp3, tmp);
  const job = svc.submit({ userId: "u1", tmpPath: tmp, name: "memo.mp3" });
  assert.equal(job.status, "queued");
  assert.throws(() => svc.submit({ userId: "u1", tmpPath: tmp, name: "zweite" }), { status: 429 }); // 1 aktiver Auftrag je Benutzer
  const done = await waitDone(svc, job.id, "u1");
  assert.equal(done.status, "done", done.error);
  assert.ok(done.progress.total >= 2 && done.progress.done === done.progress.total);
  assert.ok(w.calls.every((c) => c.low === true));
  assert.equal(done.text, w.calls.map((_, i) => `Teil ${i + 1}`).join(" "));
  assert.ok(Math.abs(done.seconds - 50) < 1.5);
  assert.equal(svc.get(job.id, "anderer"), null);   // fremde Aufträge unsichtbar
  // Audiodatei gelöscht (das Löschen läuft direkt nach "done" asynchron – kurz warten)
  for (let i = 0; i < 40 && fs.existsSync(tmp); i++) await new Promise((r) => setTimeout(r, 25));
  assert.equal(fs.existsSync(tmp), false);
});

test("Audiodatei: kaputte Datei und zu lange Aufnahme -> Fehler, Datei weg", { skip: !haveFfmpeg }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-"));
  const svc = createAudioFileService({ whisper: fakeWhisper(), getConfig: () => cfg, logger: { warn() {} } });

  const bad = path.join(svc.workDir(), "bad1");
  fs.writeFileSync(bad, "das ist kein audio");
  const j1 = svc.submit({ userId: "a", tmpPath: bad, name: "bad.mp3" });
  const r1 = await waitDone(svc, j1.id, "a");
  assert.equal(r1.status, "error");
  assert.match(r1.error, /gültiges Audioformat/);
  assert.equal(fs.existsSync(bad), false);

  const longCfg = sanitizeSpeechConfig({ files: { maxMinutes: 1 } });  // 1 Minute erlaubt, Datei hat 90 s
  const svc2 = createAudioFileService({ whisper: fakeWhisper(), getConfig: () => longCfg, logger: { warn() {} } });
  const mp3 = await makeAudio(dir, "lang.mp3", tonePcm(90));
  const tmp = path.join(svc2.workDir(), "long1");
  fs.copyFileSync(mp3, tmp);
  const j2 = svc2.submit({ userId: "b", tmpPath: tmp, name: "lang.mp3" });
  const r2 = await waitDone(svc2, j2.id, "b");
  assert.equal(r2.status, "error");
  assert.match(r2.error, /zu lang/);
});

test("Routen: Freigabe, Upload, Status, Fremdzugriff, Dateityp", { skip: !haveFfmpeg }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-"));
  const mp3 = await makeAudio(dir, "funk.mp3", tonePcm(12));
  const w = fakeWhisper(["Einheit eins an Leitstelle"]);
  const svc = createAudioFileService({ whisper: w, getConfig: () => cfg, logger: { warn() {} } });
  const app = express();
  let user = { id: "u1", roles: ["S2"] };
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use("/api/speech", createSpeechRoutes({ service: w, files: svc, hasRole: (u, r) => u.roles.includes(r) }));
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/speech`;
  const upload = (name, buf) => { const f = new FormData(); f.append("file", new Blob([buf]), name); return fetch(`${base}/files`, { method: "POST", body: f }); };
  try {
    let j = await (await fetch(`${base}/config`)).json();
    assert.deepEqual([j.files, j.filesReady, j.filesMaxMB, j.filesMaxMinutes], [true, true, 5, 3]);

    assert.equal((await upload("x.sh", Buffer.from("echo"))).status, 415);

    const res = await upload("funk.mp3", fs.readFileSync(mp3));
    assert.equal(res.status, 202);
    const { job } = await res.json();
    const done = await waitDone(svc, job.id, "u1");
    const polled = await (await fetch(`${base}/files/${job.id}`)).json();
    assert.equal(polled.job.status, "done");
    assert.equal(polled.job.text, "Einheit eins an Leitstelle");

    user = { id: "u2", roles: ["S2"] };
    assert.equal((await fetch(`${base}/files/${job.id}`)).status, 404);   // fremder Auftrag
    user = { id: "u3", roles: ["S3"] };
    assert.equal((await upload("funk.mp3", fs.readFileSync(mp3))).status, 403); // Rolle ohne Freigabe

    user = { id: "u1", roles: ["S2"] };
    assert.equal((await (await fetch(`${base}/files/${job.id}`, { method: "DELETE" })).json()).ok, true);
    assert.equal((await fetch(`${base}/files/${job.id}`)).status, 404);
    assert.equal(done.status, "done");
  } finally { server.close(); }
});

test("Audiodatei: volle Warteschlange lehnt ab, ohne Auftrag zu registrieren; latestFor setzt fort", { skip: !haveFfmpeg }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "af-"));
  const mp3 = await makeAudio(dir, "q.mp3", tonePcm(5));
  let release; const gate = new Promise((r) => (release = r));
  const w = { getConfig: () => cfg, getStatus: () => ({ status: "running" }), transcribe: async () => { await gate; return "ok"; } };
  const svc = createAudioFileService({ whisper: w, getConfig: () => cfg, logger: { warn() {} } });
  const put = (n) => { const t = path.join(svc.workDir(), `q-${n}`); fs.copyFileSync(mp3, t); return t; };

  const first = svc.submit({ userId: "u0", tmpPath: put(0), name: "0" });
  await new Promise((r) => setTimeout(r, 400));                       // Auftrag 0 läuft (hängt in whisper)
  for (let i = 1; i <= 3; i++) svc.submit({ userId: `u${i}`, tmpPath: put(i), name: String(i) }); // 3 wartend
  const before = svc.stats().jobs;
  assert.throws(() => svc.submit({ userId: "u4", tmpPath: put(4), name: "4" }), { status: 429 });
  assert.equal(svc.stats().jobs, before);                             // kein Geister-Auftrag

  assert.equal(svc.latestFor("u0").id, first.id);                     // Fortsetzen nach Neuladen
  assert.equal(svc.latestFor("niemand"), null);
  release();
  await waitDone(svc, first.id, "u0");
  assert.equal(svc.latestFor("u0").status, "done");
});
