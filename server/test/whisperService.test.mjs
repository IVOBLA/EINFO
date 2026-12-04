import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {sanitizeSpeechConfig} from "../utils/speechConfig.js";
import { createWhisperService } from "../whisperService.js";

// Fake "whisper-server": HTTP-Server, der / und /inference beantwortet
const FAKE = `#!/usr/bin/env node
const http = require("http");
const a = process.argv; const port = Number(a[a.indexOf("--port") + 1]);
http.createServer((req, res) => {
  if (req.method === "POST" && req.url === "/inference") {
    const chunks = []; req.on("data", (c) => chunks.push(c));
    req.on("end", () => { setTimeout(() => { res.setHeader("content-type","application/json"); res.end(JSON.stringify({ text: "  Hallo   Stab \\n" })); }, 80); });
  } else res.end("ok");
}).listen(port, "127.0.0.1");
`;

const skip = process.platform === "win32";
const freePort = () => 20000 + Math.floor(Math.random() * 20000);

function configFixture(){
  let current=sanitizeSpeechConfig({});
  let unavailable=false;
  return {setUnavailable(v){unavailable=v;},async get(){if(unavailable)throw Object.assign(Error("Config unavailable"),{status:503});return structuredClone(current);},
    async update(fn){current=fn(structuredClone(current));return structuredClone(current);}};
}
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "whisper-"));
  fs.mkdirSync(path.join(dir, "models"));
  fs.writeFileSync(path.join(dir, "models", "ggml-small.bin"), "x");
  const bin = path.join(dir, "fake-whisper-server");
  fs.writeFileSync(bin, FAKE, { mode: 0o755 });
  const store=configFixture();
  const svc = createWhisperService({
    configStore:store,
    env: { WHISPER_DIR: dir, WHISPER_BIN: bin },
    logger: { log() {}, warn() {} },
  });
  return { dir, svc,store };
}

test("Start ohne Installation: 412 mit Hinweis", { skip }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "whisper-"));
  const svc = createWhisperService({ configStore:configFixture(), env: { WHISPER_DIR: dir }, logger: { log() {}, warn() {} } });
  await svc.loadConfig();
  await assert.rejects(svc.start(), (e) => e.status === 412 && /install_whisper/.test(e.message));
  assert.equal(svc.getStatus().status, "error");
});

test("Dienst an/aus, Transkription, Warteschlange", { skip }, async () => {
  const { svc } = setup();
  await svc.loadConfig();
  const port = freePort();

  await assert.rejects(svc.transcribe(Buffer.alloc(10)), { status: 503 }); // gestoppt

  const r = await svc.applyConfig({ whisper: { enabled: true, port, maxQueue: 1 } });
  assert.equal(r.startError, null);
  assert.equal(svc.getStatus().status, "running");
  assert.ok(svc.getStatus().pid > 0);

  assert.equal(await svc.transcribe(Buffer.alloc(100)), "Hallo Stab"); // Whitespace normalisiert

  // 1 läuft + 1 wartet erlaubt, der dritte wird abgewiesen
  const a = svc.transcribe(Buffer.alloc(10));
  const b = svc.transcribe(Buffer.alloc(10));
  await assert.rejects(svc.transcribe(Buffer.alloc(10)), { code: "QUEUE_FULL" });
  assert.deepEqual(await Promise.all([a, b]), ["Hallo Stab", "Hallo Stab"]);

  // Aus: Prozess weg, Konfiguration persistiert
  const pid = svc.getStatus().pid;
  await svc.applyConfig({ whisper: { enabled: false, port } });
  assert.equal(svc.getStatus().status, "stopped");
  assert.throws(() => process.kill(pid, 0));
  await assert.rejects(svc.transcribe(Buffer.alloc(10)), { status: 503 });
});

test("Änderung von Threads startet den Prozess neu", { skip }, async () => {
  const { svc } = setup();
  await svc.loadConfig();
  const port = freePort();
  await svc.applyConfig({ whisper: { enabled: true, port, threads: 2 } });
  const pid1 = svc.getStatus().pid;
  await svc.applyConfig({ whisper: { enabled: true, port, threads: 3 } });
  const pid2 = svc.getStatus().pid;
  assert.notEqual(pid1, pid2);
  assert.equal(svc.getStatus().status, "running");
  await svc.stop();
});

test("Config-Ausfall stoppt laufenden Dienst und Wiederkehr liest die aktuelle Freigabe",{skip},async()=>{
  const {svc,store}=setup();
  const port=freePort();
  try{
    await svc.applyConfig({whisper:{enabled:true,port},roles:{MS:{whisper:true}}});
    const pid=svc.getStatus().pid;assert.ok(pid);
    store.setUnavailable(true);
    await assert.rejects(svc.getConfig(),{status:503});
    assert.equal(svc.getStatus().pid,null);
    assert.throws(()=>process.kill(pid,0));
    store.setUnavailable(false);
    await store.update(()=>sanitizeSpeechConfig({}));
    assert.deepEqual((await svc.getConfig()).roles,{});
    assert.equal(svc.getStatus().pid,null);
  }finally{await svc.stop();}
});

test("Installierte Modelle: nur vollständige ggml-*.bin, nach Größe sortiert", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "whisper-"));
  fs.mkdirSync(path.join(dir, "models"));
  const mk = (name, mb) => fs.writeFileSync(path.join(dir, "models", name), Buffer.alloc(Math.round(mb * 1048576)));
  mk("ggml-small.bin", 3);
  mk("ggml-tiny.bin", 1);
  mk("ggml-medium-q5_0.bin", 2);
  mk("ggml-base.bin", 0.1);            // abgebrochener Download -> ausgeblendet
  mk("for-tests-ggml-tiny.bin", 2);    // Testdatei aus dem whisper.cpp-Repo -> ausgeblendet
  fs.writeFileSync(path.join(dir, "models", "download-ggml-model.sh"), "#!/bin/sh");
  const svc = createWhisperService({ configStore:configFixture(), env: { WHISPER_DIR: dir }, logger: { log() {}, warn() {} } });
  assert.deepEqual(svc.getStatus().installed.models.map((m) => m.name), ["tiny", "medium-q5_0", "small"]);
  assert.equal(svc.getStatus().installed.model, true); // Standardmodell "small" vorhanden
});


test("Whisper prüft die Rollenfreigabe beim tatsächlichen Queue-Start erneut",{skip},async()=>{
  const {svc}=setup();
  try{
    const port=freePort();
    await svc.applyConfig({whisper:{enabled:true,port,maxQueue:2},roles:{S2:{whisper:true}}});
    const a=svc.transcribe(Buffer.alloc(100));
    let checked;
    const initialCheck=new Promise(resolve=>checked=resolve);
    const b=svc.transcribe(Buffer.alloc(100),{authorize:cfg=>{checked();return cfg.roles.S2?.whisper===true;}});
    const denied=assert.rejects(b,{status:403});
    await initialCheck;
    await svc.applyConfig({whisper:{enabled:true,port,maxQueue:2},roles:{}});
    await a;await denied;
  }finally{await svc.stop();}
});
