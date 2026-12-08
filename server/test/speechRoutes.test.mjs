import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createSpeechRoutes } from "../routes/speechRoutes.js";
import { sanitizeSpeechConfig } from "../utils/speechConfig.js";

function wav(seconds) {
  const data = Buffer.alloc(Math.round(seconds * 32000));
  const h = Buffer.alloc(44);
  h.write("RIFF", 0, "ascii"); h.writeUInt32LE(36 + data.length, 4); h.write("WAVE", 8, "ascii");
  h.write("fmt ", 12, "ascii"); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(16000, 24); h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write("data", 36, "ascii"); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

async function boot({ config, status = "running", transcribe }) {
  const service = {
    getConfig: () => {if(config instanceof Error)throw config;return config;},
    getStatus: () => ({ status }),
    transcribe: transcribe || (async () => "Test Text"),
  };
  const app = express();
  let user = { id: "u1", roles: ["S2"] };
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use("/api/speech", createSpeechRoutes({ service, hasRole: (u, r) => u.roles.includes(r) }));
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/speech`;
  return { base, setUser: (u) => (user = u), close: () => server.close() };
}
const post = (base, body) => fetch(`${base}/transcribe`, { method: "POST", headers: { "Content-Type": "audio/wav" }, body });

test("config: pro Rolle, Whisper nur bei aktivem Dienst", async () => {
  const cfg = sanitizeSpeechConfig({ whisper: { enabled: true }, roles: { S2: { browser: true, whisper: true }, MS: { browser: true } } });
  const s = await boot({ config: cfg });
  let j = await (await fetch(`${s.base}/config`)).json();
  assert.deepEqual([j.browser, j.whisper, j.whisperReady], [true, true, true]);
  s.setUser({ id: "u2", roles: ["MS"] });
  j = await (await fetch(`${s.base}/config`)).json();
  assert.deepEqual([j.browser, j.whisper], [true, false]);
  s.setUser({ id: "u3", roles: ["S3"] });
  j = await (await fetch(`${s.base}/config`)).json();
  assert.deepEqual([j.browser, j.whisper], [false, false]);
  s.close();
});

test("transcribe: 403 ohne Freigabe, 503 bei gestopptem Dienst, 400/413 bei Audio", async () => {
  const cfg = sanitizeSpeechConfig({ whisper: { enabled: true, maxSeconds: 5 }, roles: { S2: { whisper: true } } });
  let s = await boot({ config: cfg });
  assert.equal((await post(s.base, wav(1))).status, 200);
  assert.equal((await post(s.base, Buffer.from("kein wav, aber lang genug ".repeat(5)))).status, 400);
  assert.equal((await post(s.base, wav(7))).status, 413);
  s.setUser({ id: "x", roles: ["S3"] });
  assert.equal((await post(s.base, wav(1))).status, 403);
  s.close();

  s = await boot({ config: cfg, status: "stopped" });
  assert.equal((await post(s.base, wav(1))).status, 503);
  s.close();
});

test("transcribe: ein Auftrag je Benutzer, volle Queue -> 429", async () => {
  const cfg = sanitizeSpeechConfig({ whisper: { enabled: true }, roles: { S2: { whisper: true } } });
  let release;
  const gate = new Promise((r) => (release = r));
  let s = await boot({ config: cfg, transcribe: async () => { await gate; return "fertig"; } });
  const first = post(s.base, wav(1));
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await post(s.base, wav(1))).status, 429); // gleicher Benutzer
  release();
  const r1 = await first;
  assert.equal((await r1.json()).text, "fertig");
  s.close();

  s = await boot({ config: cfg, transcribe: async () => { const e = new Error("voll"); e.code = "QUEUE_FULL"; throw e; } });
  assert.equal((await post(s.base, wav(1))).status, 429);
  s.close();
});


test("Config-Ausfall wird als 503 statt ungültiger Request gemeldet",async()=>{
  const s=await boot({config:Object.assign(Error("db offline"),{code:"EINFO_DATABASE_UNAVAILABLE",status:503})});
  try{
    assert.equal((await fetch(`${s.base}/config`)).status,503);
    assert.equal((await post(s.base,wav(1))).status,503);
  }finally{s.close();}
});

test("transcribe: Live-Kontext aus X-Speech-Context wird an den Dienst übergeben, config liefert Live-Werte", async () => {
  const cfg = sanitizeSpeechConfig({ whisper: { enabled: true, liveSilenceMs: 900 }, roles: { S2: { whisper: true } } });
  let seen = null;
  const s = await boot({ config: cfg, transcribe: async (_wav, opts) => { seen = opts.context; return "weiter"; } });
  const j = await (await fetch(`${s.base}/config`)).json();
  assert.deepEqual([j.live, j.liveSilenceMs, j.liveMaxSeconds], [true, 900, 15]);
  const r = await fetch(`${s.base}/transcribe`, {
    method: "POST", headers: { "Content-Type": "audio/wav", "X-Speech-Context": encodeURIComponent("Tiebelbrücke überflutet") }, body: wav(1),
  });
  assert.equal(r.status, 200);
  assert.equal(seen, "Tiebelbrücke überflutet");
  await post(s.base, wav(1));
  assert.equal(seen, "");
  s.close();
});
