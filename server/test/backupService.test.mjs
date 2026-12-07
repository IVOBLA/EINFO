import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync,execFile,spawn } from "node:child_process";
import {promisify} from "node:util";
const shell=promisify(execFile);
import { Readable } from "node:stream";
import { createBackupService, sanitizeConfig, validateConfig, isBackupName, isAppJson } from "../services/backupService.js";

import { readStabStatus, setStabStatus } from "../utils/stabStatus.mjs";

const configFixtures=new Map();
function testConfigStore(dir){
  if(!configFixtures.has(dir)){
    let value=sanitizeConfig({});
    const store={
      async get(){if(value instanceof Error)throw value;return structuredClone(value);},
      async update(fn){if(value instanceof Error)throw value;value=fn(structuredClone(value));return structuredClone(value);},
      fail(error){value=error;}, recover(){value=sanitizeConfig({});},
    };
    configFixtures.set(dir,store);
  }
  return configFixtures.get(dir);
}
const quiet = { log() {}, warn() {}, error() {} };
async function setup(audit) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "esas-bk-"));
  await fs.mkdir(path.join(dir, "conf"), { recursive: true });
  await fs.mkdir(path.join(dir, "uploads"), { recursive: true });
  await fs.writeFile(path.join(dir, "protocol.json"), JSON.stringify([{ nr: 1 }]));
  await fs.writeFile(path.join(dir, "board.json"), JSON.stringify({ columns: {} }));
  await fs.writeFile(path.join(dir, "uploads", "a.txt"), "hallo");
  let restored = 0;
  const svc = createBackupService({configStore:testConfigStore(dir),checkPressure:async()=>{}, dataDir: dir, logger: quiet, audit, transferArtifact:async()=>{try{await shell("ssh",[]);await shell("scp",[]);}catch{throw new Error("ssh fehlgeschlagen");}}, onRestored: async () => { restored++; } });
  return { dir, svc, restored: () => restored };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test("Config: Defaults, Grenzen und Validierung", () => {
  const d = sanitizeConfig({});
  assert.equal(d.keep, 5); assert.equal(d.intervalMinutes, 1440); assert.equal(d.external.enabled, false);
  assert.equal(sanitizeConfig({ intervalMinutes: 1 }).intervalMinutes, 5);
  assert.equal(sanitizeConfig({ keep: 999 }).keep, 30);
  assert.equal(sanitizeConfig({ intervalMinutes: "abc" }).intervalMinutes, 1440);
  const ok = sanitizeConfig({ external: { enabled: true, host: "nas.local", user: "bk", keyFile: "/home/x/key", remoteDir: "/srv/esas" } });
  assert.equal(validateConfig(ok), null);
  for (const bad of [
    { host: "-oProxyCommand=x" }, { host: "a b" }, { user: "a;b" }, { keyFile: "rel/key" },
    { remoteDir: "/srv/a; rm -rf /" }, { remoteDir: "/srv/../etc" }, { remoteDir: "" },
  ]) {
    assert.ok(validateConfig({ ...ok, external: { ...ok.external, ...bad } }), JSON.stringify(bad));
  }
});

test("Backup-Namen: nur exakt das eigene Muster", () => {
  assert.equal(isBackupName("esas-backup-20260101-101010-auto.tar.gz"), true);
  for (const n of ["../x.tar.gz", "esas-backup-1-2-auto.tar.gz", "esas-backup-20260101-101010-evil.tar.gz", "a/esas-backup-20260101-101010-auto.tar.gz", null])
    assert.equal(isBackupName(n), false);
});

test("Sicherung enthält Daten, aber keine Locks/Temp/Backups/Backup-Konfiguration", async () => {
  const { dir, svc } = await setup();
  await fs.writeFile(path.join(dir, "protocol.json.lock"), "x");
  await fs.writeFile(path.join(dir, "x.json.tmp-abc123"), "{");
  await fs.writeFile(path.join(dir, "conf", "backup.json"), "{}");
  await fs.writeFile(path.join(dir, "conf", "speech.json"), "{}");
  await fs.writeFile(path.join(dir, "conf", "pegel.json"), "{}");
  await fs.writeFile(path.join(dir,"uploads","pegel.json"),"user document");
  await fs.mkdir(path.join(dir,"initial"));
  await fs.writeFile(path.join(dir,"initial","speech.json"),"{}");
  await fs.mkdir(path.join(dir, "archive"), { recursive: true });
  await fs.writeFile(path.join(dir, "archive", "old.json"), "[]");
  const r = await svc.createBackup({ kind: "manual" });
  const list = execFileSync("tar", ["-tzf", path.join(dir, "backups", r.name)]).toString();
  assert.match(list, /protocol\.json/); assert.match(list, /board\.json/); assert.match(list, /uploads\/a\.txt/);
  assert.match(list, /\.esas-backup\.json/);
  assert.match(list,/uploads\/pegel\.json/);
  assert.doesNotMatch(list,/(conf|initial)\/(speech|pegel)\.json/);
  assert.doesNotMatch(list, /\.lock|\.tmp-|conf\/backup\.json|archive|backups/);
  assert.deepEqual((await fs.readdir(path.join(dir, "backups"))).filter((n) => n.startsWith(".stage") || n.endsWith(".part")), []);
});

test("Rotation: nur automatische Stände, manuelle Sicherungen bleiben",async()=>{
  const {dir,svc}=await setup();
  await svc.saveConfig({keep:2});
  const manual=await svc.createBackup({kind:"manual"});
  for(let i=0;i<4;i++)await svc.createBackup({kind:"auto"});
  const all=await svc.listBackups();
  assert.equal(all.filter(x=>x.kind==="auto").length,2);
  assert.ok(all.some(x=>x.name===manual.name));
});
test("Rotation trennt lokale Automatik und externe Zwischenarchive",async(t)=>{
  const {dir,svc}=await setup();
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  await svc.saveConfig({keep:1,external:{keepLocal:1}});
  const manual=await svc.createBackup({kind:"manual"});
  await svc.createBackup({kind:"auto"});
  await svc.createBackup({kind:"external"});
  const auto=await svc.createBackup({kind:"auto"});
  const external=await svc.createBackup({kind:"external"});
  assert.deepEqual(new Set((await svc.listBackups()).map(x=>x.name)),new Set([manual.name,auto.name,external.name]));
});
test("Manuelle Dateirücksicherung auditiert korrekten Akteur; Löschen bei Stabsbetrieb gesperrt",async(t)=>{
  const events=[];
  const {dir,svc}=await setup({event:async event=>{events.push(event);}});
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const manual=await svc.createBackup({kind:"manual"});
  await svc.restoreBackup(manual.name,"admin-42");
  const restore=events.filter(e=>e.action==="restore");
  assert.deepEqual(restore.map(e=>[e.actor,e.result]),[["admin-42","start"],["admin-42","completed"]]);
  assert.equal(restore[0].id,restore[1].id);
  await setStabStatus(dir,true);
  await assert.rejects(svc.deleteBackup(manual.name),{status:409});
  assert.ok((await svc.listBackups()).some(x=>x.name===manual.name));
  await setStabStatus(dir,false);
  await svc.deleteBackup(manual.name);
  assert.equal((await svc.listBackups()).length,0);
});
test("Rücksicherung: stellt Stand ohne automatisches Vor-Backup wieder her, räumt .bak, ruft Hook", async () => {
  const { dir, svc, restored } = await setup();
  const b = await svc.createBackup({ kind: "manual" });
  await sleep(1100);
  await fs.writeFile(path.join(dir, "protocol.json"), JSON.stringify([{ nr: 1 }, { nr: 2 }, { nr: 3 }]));
  await fs.writeFile(path.join(dir, "protocol.json.bak"), JSON.stringify([{ nr: 9 }]));
  await fs.writeFile(path.join(dir, "neu.json"), "[1]");
  const r = await svc.restoreBackup(b.name);
  assert.equal(r.ok, true);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, "protocol.json"), "utf8")), [{ nr: 1 }]);
  await assert.rejects(fs.access(path.join(dir, "protocol.json.bak")));
  assert.equal(await fs.readFile(path.join(dir, "neu.json"), "utf8"), "[1]", "nicht im Archiv enthaltene Dateien bleiben");
  assert.equal(restored(), 1);
  assert.equal(r.safetyBackup,undefined);
  assert.equal((await svc.listBackups()).length,1);
  assert.deepEqual((await fs.readdir(dir)).filter((n) => n.endsWith(".restore-tmp")), []);
});

test("Rücksicherung lehnt manipulierte Archive ab und ändert nichts", async () => {
  const { dir, svc } = await setup();
  await fs.mkdir(path.join(dir, "backups"), { recursive: true });
  const evil = await fs.mkdtemp(path.join(os.tmpdir(), "esas-evil-"));
  await fs.writeFile(path.join(evil, ".esas-backup.json"), "{}");
  await fs.writeFile(path.join(evil, "protocol.json"), "[]");
  // 1) Symlink im Archiv
  await fs.symlink("/etc/passwd", path.join(evil, "link"));
  const n1 = "esas-backup-20200101-000000-manual.tar.gz";
  execFileSync("tar", ["-czf", path.join(dir, "backups", n1), "-C", evil, "."]);
  await assert.rejects(svc.restoreBackup(n1), /unzulässig/);
  // 2) ohne Manifest
  await fs.rm(path.join(evil, "link"));
  await fs.rm(path.join(evil, ".esas-backup.json"));
  const n2 = "esas-backup-20200101-000001-manual.tar.gz";
  execFileSync("tar", ["-czf", path.join(dir, "backups", n2), "-C", evil, "."]);
  await assert.rejects(svc.restoreBackup(n2), /Manifest/);
  // 3) beschädigte JSON
  await fs.writeFile(path.join(evil, ".esas-backup.json"), "{}");
  await fs.writeFile(path.join(evil, "board.json"), "{kaputt");
  const n3 = "esas-backup-20200101-000002-manual.tar.gz";
  execFileSync("tar", ["-czf", path.join(dir, "backups", n3), "-C", evil, "."]);
  await assert.rejects(svc.restoreBackup(n3), /Manifest|Backup-Format/);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, "board.json"), "utf8")), { columns: {} });
  await assert.rejects(svc.restoreBackup("../../etc/passwd"), /Ungültiger/);
  await assert.rejects(svc.restoreBackup("esas-backup-20990101-000000-auto.tar.gz"), /nicht gefunden/);
});

test("Nur eine Sicherung gleichzeitig (409); Fehler hinterlässt keine Reste", async () => {
  const { dir, svc } = await setup();
  const p1 = svc.createBackup({ kind: "manual", external: false });
  await assert.rejects(svc.createBackup({ kind: "manual", external: false }), /läuft bereits/);
  await p1;
  const st = await svc.getState();
  assert.equal(st.backups.length, 1); assert.equal(st.lastRun.ok, true); assert.equal(st.busy, false);
  assert.deepEqual((await fs.readdir(path.join(dir, "backups"))).filter((n) => n.startsWith(".")), []);
});

test("Kaputte JSON im Datenverzeichnis: keine inkonsistente Sicherung", async () => {
  const { dir, svc } = await setup();
  await fs.writeFile(path.join(dir, "kaputt.json"), "{nicht json");
  await assert.rejects(svc.createBackup({ kind: "manual", external: false }), /nicht konsistent|Dateisicherungsprozess fehlgeschlagen/);
  assert.equal((await svc.listBackups()).length, 0);
  assert.equal((await svc.getState()).lastRun.ok, false);
});

test("Zwei Sicherungen in derselben Sekunde überschreiben sich nicht", async () => {
  const { svc } = await setup();
  await svc.saveConfig({ keep: 10 });
  const a = await svc.createBackup({ kind: "manual", external: false });
  const b = await svc.createBackup({ kind: "manual", external: false });
  const c = await svc.createBackup({ kind: "manual", external: false });
  assert.equal(new Set([a.name, b.name, c.name]).size, 3);
  assert.equal((await svc.listBackups()).length, 3);
});

test("Datei, die sich während des Kopierens ändert, wird erneut kopiert (kein gemischter Stand)", async () => {
  const { dir, svc } = await setup();
  const big = path.join(dir, "uploads", "gross.bin");
  await fs.writeFile(big, Buffer.alloc(4 * 1024 * 1024, 1));
  // gleichzeitig gleich große Änderung (anderer Inhalt) während die Sicherung läuft
  const writer = (async () => { for (let i = 0; i < 20; i++) { await fs.writeFile(big, Buffer.alloc(4 * 1024 * 1024, 2 + (i % 2))); await sleep(5); } })();
  const r = await svc.createBackup({ kind: "manual", external: false }).catch((e) => e);
  await writer;
  if (r instanceof Error) { assert.match(r.message, /nicht konsistent|Dateisicherungsprozess fehlgeschlagen/); return; } // ehrliche Ablehnung ist zulässig
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "esas-t-"));
  execFileSync("tar", ["-xzf", path.join(dir, "backups", r.name), "-C", tmp]);
  const got = await fs.readFile(path.join(tmp, "uploads", "gross.bin"));
  assert.ok(got.every((x) => x === got[0]), "Archiv darf keinen gemischten Dateiinhalt enthalten");
});

test("Manuelle Stände bleiben nach Restore und automatischer Rotation erhalten",async()=>{
  const {dir,svc}=await setup();
  await svc.saveConfig({keep:1});
  const manual=await svc.createBackup({kind:"manual"});
  await svc.createBackup({kind:"auto"});
  assert.equal((await svc.restoreBackup(manual.name)).ok,true);
  await svc.createBackup({kind:"auto"});
  assert.ok((await svc.listBackups()).some(b=>b.name===manual.name));
});
test("Große Archive (viele Dateien) werden vollständig geprüft und lassen sich zurücksichern", async () => {
  const { dir, svc } = await setup();
  await fs.mkdir(path.join(dir, "viele"), { recursive: true });
  const name = "x".repeat(60);
  for (let i = 0; i < 4500; i++) await fs.writeFile(path.join(dir, "viele", `${name}${i}.txt`), "a");
  const b = await svc.createBackup({ kind: "manual", external: false });
  await fs.rm(path.join(dir, "viele"), { recursive: true });
  const r = await svc.restoreBackup(b.name); // Listenausgabe > 200.000 Zeichen
  assert.equal(r.ok, true);
  assert.equal((await fs.readdir(path.join(dir, "viele"))).length, 4500);
});

test("Nicht lesbares Verzeichnis lässt die Sicherung scheitern (kein unvollständiges Archiv)", async (t) => {
  if (process.getuid?.() === 0) return t.skip("als root nicht prüfbar");
  const { dir, svc } = await setup();
  await fs.mkdir(path.join(dir, "gesperrt"));
  await fs.writeFile(path.join(dir, "gesperrt", "a.json"), "[]");
  await fs.chmod(path.join(dir, "gesperrt"), 0o000);
  try {
    await assert.rejects(svc.createBackup({ kind: "manual", external: false }));
    assert.equal((await svc.listBackups()).length, 0);
  } finally { await fs.chmod(path.join(dir, "gesperrt"), 0o755); }
});

test("Rücksicherung hält Schreiber über quiesce an und gibt sie auch bei Fehler wieder frei", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "esas-q-"));
  await fs.mkdir(path.join(dir, "conf"), { recursive: true });
  await fs.writeFile(path.join(dir, "protocol.json"), "[]");
  const ev = [];
  const svc = createBackupService({configStore:testConfigStore(dir),checkPressure:async()=>{}, dataDir: dir, logger: quiet, quiesce: { enter: async () => { ev.push("enter"); }, leave: () => { ev.push("leave"); } } });
  const b = await svc.createBackup({ kind: "manual", external: false });
  await svc.restoreBackup(b.name);
  assert.deepEqual(ev, ["enter", "leave"]);
  ev.length = 0;
  await fs.mkdir(path.join(dir, "backups"), { recursive: true });
  const evil = await fs.mkdtemp(path.join(os.tmpdir(), "esas-qe-"));
  await fs.writeFile(path.join(evil, ".esas-backup.json"), "{}");
  await fs.writeFile(path.join(evil, "board.json"), "{kaputt");
  const n = "esas-backup-20200101-000009-manual.tar.gz";
  execFileSync("tar", ["-czf", path.join(dir, "backups", n), "-C", evil, "."]);
  await assert.rejects(svc.restoreBackup(n));
  assert.deepEqual(ev, ["enter", "leave"]);
});

test("Nach Fehlschlag Backoff statt 5-Sekunden-Wiederholung", async () => {
  const { dir, svc } = await setup();
  await svc.createBackup({ kind: "auto", external: false });
  await svc.saveConfig({ intervalMinutes: 5 });
  await fs.writeFile(path.join(dir, "kaputt.json"), "{x");
  await assert.rejects(svc.createBackup({ kind: "auto", external: false }));
  const next = new Date((await svc.getState()).nextRunAt).getTime();
  assert.ok(next - Date.now() > 20_000, "Wiederholung frühestens nach Backoff, nicht nach 5 s");
});

test(".bak wird nicht gesichert und aus Archiven nie zurückgespielt (kein älterer Fallback)", async () => {
  const { dir, svc } = await setup();
  await fs.writeFile(path.join(dir, "protocol.json.bak"), JSON.stringify([{ nr: 0 }]));
  const b = await svc.createBackup({ kind: "manual", external: false });
  assert.doesNotMatch(execFileSync("tar", ["-tzf", path.join(dir, "backups", b.name)]).toString(), /\.bak/);
  // älteres Archiv MIT .bak (anderer Stand)
  const old = await fs.mkdtemp(path.join(os.tmpdir(), "esas-bak-"));
  const oldMain = JSON.stringify([{ nr: 5 }]);
  const oldBak = JSON.stringify([{ nr: 4 }]);
  await fs.writeFile(path.join(old, ".esas-backup.json"), JSON.stringify({ format: 1, createdAt: new Date().toISOString(), fileCount: 2, totalBytes: Buffer.byteLength(oldMain) + Buffer.byteLength(oldBak) }));
  await fs.writeFile(path.join(old, "protocol.json"), oldMain);
  await fs.writeFile(path.join(old, "protocol.json.bak"), oldBak);
  const n = "esas-backup-20200101-000010-manual.tar.gz";
  execFileSync("tar", ["-czf", path.join(dir, "backups", n), "-C", old, "."]);
  await svc.restoreBackup(n);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, "protocol.json"), "utf8")), [{ nr: 5 }]);
  await assert.rejects(fs.access(path.join(dir, "protocol.json.bak")));
});

test("Rücksicherung lehnt Zielpfadkonflikt vor Änderung der Betriebsdaten ab", async () => {
  const { dir, svc } = await setup();
  await fs.writeFile(path.join(dir, "a.json"), JSON.stringify({ v: "alt" }));
  await fs.writeFile(path.join(dir, "protocol.json"), JSON.stringify([{ nr: 1 }]));
  const b = await svc.createBackup({ kind: "manual", external: false });
  await fs.writeFile(path.join(dir, "a.json"), JSON.stringify({ v: "neu" }));
  await fs.writeFile(path.join(dir, "protocol.json"), JSON.stringify([{ nr: 1 }, { nr: 2 }]));
  // Hindernis: "uploads/a.txt" ist im Archiv eine Datei, im Ziel aber ein Verzeichnis -> rename schlägt fehl
  await fs.rm(path.join(dir, "uploads", "a.txt"));
  await fs.mkdir(path.join(dir, "uploads", "a.txt"));
  await assert.rejects(svc.restoreBackup(b.name), /Unzulässiges Rücksicherungsziel|Rücksicherung abgebrochen|EISDIR|ENOTDIR|EEXIST|EPERM/);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, "a.json"), "utf8")), { v: "neu" });
  assert.equal(JSON.parse(await fs.readFile(path.join(dir, "protocol.json"), "utf8")).length, 2);
  const left = (await walk(dir)).filter((f) => /\.restore-(tmp|old|work|old-)/.test(f));
  assert.deepEqual(left, []);
});
async function walk(d) {
  const out = [];
  for (const e of await fs.readdir(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) out.push(...(await walk(p))); else out.push(p);
  }
  return out;
}

test("Defekte Sicherungskonfiguration wird gemeldet, nicht still durch Standardwerte ersetzt", async () => {
  const { dir, svc } = await setup();
  await svc.saveConfig({ enabled: false, keep: 2 });
  testConfigStore(dir).fail(Error("Sicherungskonfiguration beschädigt"));
  await assert.rejects(svc.createBackup({ kind: "auto", external: false }), /beschädigt/);
  const st = await svc.getState();
  assert.match(st.configError, /beschädigt/); assert.equal(st.nextRunAt, null);
  assert.equal((await svc.listBackups()).length, 0);
  await assert.rejects(svc.saveConfig({enabled:false,keep:2}),/beschädigt/);
  testConfigStore(dir).recover();
  const fixed = await svc.saveConfig({ enabled: false, keep: 2 });
  assert.equal(fixed.keep, 2);
  assert.equal((await svc.getState()).configError, null);
});

test("Hochgeladene Dateien mit Endung .json müssen kein gültiges JSON sein", async () => {
  const { dir, svc } = await setup();
  assert.equal(isAppJson("board.json"), true); assert.equal(isAppJson("conf/x.json"), true);
  assert.equal(isAppJson("uploads/a/export.json"), false); assert.equal(isAppJson("mail/x.json"), false);
  await fs.writeFile(path.join(dir, "uploads", "export.json"), "kein json {");
  const b = await svc.createBackup({ kind: "manual", external: false });
  await fs.rm(path.join(dir, "uploads", "export.json"));
  await svc.restoreBackup(b.name);
  assert.equal(await fs.readFile(path.join(dir, "uploads", "export.json"), "utf8"), "kein json {");
  await fs.writeFile(path.join(dir, "conf", "kaputt.json"), "{x");
  await assert.rejects(svc.createBackup({ kind: "manual", external: false }), /nicht konsistent|Dateisicherungsprozess fehlgeschlagen/);
});

test("Archiv, das gerade extern hochgeladen wird, wird von der Rotation nicht gelöscht", async (t) => {
  const { dir, svc } = await setup();
  const bin = await fs.mkdtemp(path.join(os.tmpdir(), "esas-bin-"));
  for (const cmd of ["ssh", "scp"]) {
    await fs.writeFile(path.join(bin, cmd), "#!/bin/sh\nsleep 2\nexit 0\n", { mode: 0o755 });
  }
  const key = path.join(bin, "key"); await fs.writeFile(key, "x");
  const oldPath = process.env.PATH; process.env.PATH = `${bin}:${oldPath}`;
  t.after(() => { process.env.PATH = oldPath; });
  await svc.saveConfig({ keep: 1, external: { enabled: true, host: "h.example", user: "u", keyFile: key, remoteDir: "/srv/x" } });
  const p1 = svc.createBackup({ kind: "auto", external: true }); // lädt ~8 s (4 ssh/scp-Aufrufe)
  await sleep(2500);                                          // erste Sicherung existiert, Upload läuft
  const first = (await svc.listBackups())[0].name;
  await sleep(1100);
  await assert.rejects(svc.createBackup({kind:"manual",external:false}),/Externe Sicherung läuft bereits/);
  await fs.access(path.join(dir, "backups", first));
  await p1;
  assert.equal((await svc.getState()).lastExternal.ok, true);
});

test("Reihenfolge/Rotation nach Dateizeit, nicht nach (mehrdeutigem) Zeitstempel im Namen", async () => {
  const { dir, svc } = await setup();
  await svc.saveConfig({ keep: 2 });
  const b = path.join(dir, "backups"); await fs.mkdir(b, { recursive: true });
  // Winterzeit-Umstellung: der Name "02:10" kommt zweimal vor – die spätere Sicherung hat den kleineren Namen
  const mk = async (n, iso) => { await fs.writeFile(path.join(b, n), "x"); const t = new Date(iso); await fs.utimes(path.join(b, n), t, t); };
  await mk("esas-backup-20261025-021000-auto.tar.gz", "2026-10-25T01:10:00Z"); // 02:10 Sommerzeit (älter)
  await mk("esas-backup-20261025-025000-auto.tar.gz", "2026-10-25T00:50:00Z");
  await mk("esas-backup-20261025-021005-auto.tar.gz", "2026-10-25T01:10:05Z");
  const list = await svc.listBackups();
  assert.equal(list[0].name, "esas-backup-20261025-021005-auto.tar.gz", "neueste nach Dateizeit zuerst");
  assert.equal(list[2].name, "esas-backup-20261025-025000-auto.tar.gz");
});

test("Dateien in Upload-Verzeichnissen mit Endungen .bak/.tmp/.lock/.part sind Nutzerdaten und werden gesichert", async () => {
  const { dir, svc } = await setup();
  for (const n of ["scan.bak", "plan.tmp", "x.lock", "teil.part"]) await fs.writeFile(path.join(dir, "uploads", n), n);
  await fs.writeFile(path.join(dir, "intern.lock"), "x");        // Anwendungs-Temp: ausgeschlossen
  const b = await svc.createBackup({ kind: "manual", external: false });
  const list = execFileSync("tar", ["-tzf", path.join(dir, "backups", b.name)]).toString();
  for (const n of ["scan.bak", "plan.tmp", "x.lock", "teil.part"]) assert.match(list, new RegExp(`uploads/${n.replace(".", "\\.")}`));
  assert.doesNotMatch(list, /intern\.lock/);
  for (const n of ["scan.bak", "plan.tmp"]) await fs.rm(path.join(dir, "uploads", n));
  await svc.restoreBackup(b.name);
  assert.equal(await fs.readFile(path.join(dir, "uploads", "scan.bak"), "utf8"), "scan.bak");
});

test("Nutzerdateien mit Endung .restore-tmp/.restore-old werden gesichert und bei der Rücksicherung nicht beschädigt", async () => {
  const { dir, svc } = await setup();
  await fs.writeFile(path.join(dir, "uploads", "foto.jpg"), "neu");
  await fs.writeFile(path.join(dir, "uploads", "foto.jpg.restore-tmp"), "nutzerdatei-tmp");
  await fs.writeFile(path.join(dir, "uploads", "foto.jpg.restore-old"), "nutzerdatei-old");
  const b = await svc.createBackup({ kind: "manual", external: false });
  assert.match(execFileSync("tar", ["-tzf", path.join(dir, "backups", b.name)]).toString(), /foto\.jpg\.restore-tmp/);
  await fs.writeFile(path.join(dir, "uploads", "foto.jpg"), "geaendert");
  await svc.restoreBackup(b.name);
  assert.equal(await fs.readFile(path.join(dir, "uploads", "foto.jpg"), "utf8"), "neu");
  assert.equal(await fs.readFile(path.join(dir, "uploads", "foto.jpg.restore-tmp"), "utf8"), "nutzerdatei-tmp");
  assert.equal(await fs.readFile(path.join(dir, "uploads", "foto.jpg.restore-old"), "utf8"), "nutzerdatei-old");
  assert.deepEqual((await fs.readdir(dir)).filter((n) => n.startsWith(".restore-")), []);
});

test("Upload-Paar report.json + report.json.bak bleibt bei der Rücksicherung vollständig erhalten", async () => {
  const { dir, svc } = await setup();
  await fs.writeFile(path.join(dir, "uploads", "report.json"), "kein json");
  await fs.writeFile(path.join(dir, "uploads", "report.json.bak"), "anhang-bak");
  const b = await svc.createBackup({ kind: "manual", external: false });
  await fs.rm(path.join(dir, "uploads", "report.json.bak"));
  await svc.restoreBackup(b.name);
  assert.equal(await fs.readFile(path.join(dir, "uploads", "report.json.bak"), "utf8"), "anhang-bak");
});

test("Drei Intervalle, Migration und Begrenzung des aktiven Intervalls", () => {
  const d = sanitizeConfig({ intervalMinutes: 45, keep: 7, external: { enabled: true } });
  assert.equal(d.intervalMinutes, 45);
  assert.equal(d.activeStabIntervalMinutes, 15);
  assert.equal(d.external.intervalMinutes, 1440);
  assert.equal(d.keep, 7);
  const c = sanitizeConfig({ intervalMinutes: 30, activeStabIntervalMinutes: 100, external: { intervalMinutes: 120 } });
  assert.equal(c.activeStabIntervalMinutes, 29);
  assert.equal(c.external.intervalMinutes, 120);
});

test("Stab-Status über Neustart und Rücksicherung: echtes Start/Ende statt Simulation", async (t) => {
  const { dir, svc } = await setup();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await svc.saveConfig({ intervalMinutes: 60, activeStabIntervalMinutes: 2, external: { intervalMinutes: 120 } });
  assert.equal((await svc.getState()).effectiveIntervalMinutes, 60);
  const old = await svc.createBackup({ kind: "auto" });
  await fs.writeFile(path.join(dir, "scenario_config.json"), JSON.stringify({ scenarioId: "old" }));
  assert.equal((await readStabStatus(dir)).active, null, "Altdaten sind kein Aktiv-Nachweis");
  assert.equal((await svc.getState()).effectiveIntervalMinutes, 2, "im Zweifel kurzes Intervall");
  await sleep(20);
  await setStabStatus(dir, true);
  let state = await svc.getState();
  assert.equal(state.stabStatus.active, true);
  assert.ok(Date.parse(state.nextRunAt) <= Date.now() + 1000, "Start löst zeitnahe Sicherung aus");
  const restarted = createBackupService({configStore:testConfigStore(dir),checkPressure:async()=>{}, dataDir: dir, logger: quiet });
  assert.equal((await restarted.getState()).effectiveIntervalMinutes, 2);
  await assert.rejects(restarted.createBackup({kind:"auto"}),/Stabsbetrieb/);
  await assert.rejects(restarted.restoreBackup(old.name),/Stabsbetrieb/);
  assert.equal((await restarted.getState()).stabStatus.active,true);
  await setStabStatus(dir,false);
  const b=await restarted.createBackup({kind:"auto"});
  assert.doesNotMatch(execFileSync("tar",["-tzf",path.join(dir,"backups",b.name)]).toString(),/stab_status\.json/);
  await restarted.restoreBackup(old.name);
  state = await restarted.getState();
  assert.equal(state.stabStatus.active, false);
  assert.equal(state.effectiveIntervalMinutes, 60);
  assert.equal(state.config.external.intervalMinutes, 120);
});

test("Externer Ausfall pausiert nur extern; neuer Versuch gelingt ohne Nachholwarteschlange", async (t) => {
  const { dir, svc } = await setup();
  const bin = await fs.mkdtemp(path.join(os.tmpdir(), "esas-ext-"));
  const oldPath = process.env.PATH;
  process.env.PATH = bin + ":" + oldPath;
  t.after(async () => { svc.stop(); process.env.PATH = oldPath; await fs.rm(bin,{recursive:true,force:true}); await fs.rm(dir,{recursive:true,force:true}); });
  const key = path.join(bin,"key");
  await fs.writeFile(key,"x");
  await fs.writeFile(path.join(bin,"ssh"), "#!/bin/sh\nexit 255\n",{mode:0o755});
  await fs.writeFile(path.join(bin,"scp"), "#!/bin/sh\nexit 0\n",{mode:0o755});
  await svc.saveConfig({ intervalMinutes: 60, external: { enabled: true, intervalMinutes: 120, host:"nas.local", user:"backup", keyFile:key, remoteDir:"/srv/backup" } });
  await svc.createBackup({kind:"auto"});
  await assert.rejects(svc.runExternalNow(), /ssh fehlgeschlagen/);
  let state=await svc.getState();
  assert.equal(state.externalPaused,true);
  assert.equal(state.config.external.enabled,true);
  assert.equal(state.lastRun.ok,true);
  assert.ok(Date.parse(state.nextExternalAt)-Date.now()>119*60_000);
  const local=await svc.createBackup({kind:"manual"});
  assert.equal((await svc.getState()).lastRun.ok,true);
  await fs.writeFile(path.join(bin,"ssh"), "#!/bin/sh\nexit 0\n",{mode:0o755});
  await svc.runExternalNow();
  state=await svc.getState();
  assert.equal(state.externalPaused,false);
  assert.equal(state.lastExternalSuccess.name,local.name);
  assert.ok(Date.parse(state.nextExternalAt)-Date.now()>119*60_000);
});

test("Aktiver Stab verschiebt Datei-Backups und externe Übertragung ohne Schreibsperren",async(t)=>{
  const {dir,svc}=await setup();
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const b=await svc.createBackup({kind:"manual"});
  await setStabStatus(dir,true);
  await assert.rejects(svc.createBackup({kind:"auto"}),/Stabsbetrieb/);
  await assert.rejects(svc.sendExternal(b.name),/Stabsbetrieb/);
  await fs.writeFile(path.join(dir,"protocol.json"),'[{"nr":2}]');
  assert.equal(JSON.parse(await fs.readFile(path.join(dir,"protocol.json"),"utf8"))[0].nr,2);
});
test("Externer Termin ohne frisches Archiv erzeugt eigenen Stand, ohne lokale Automatik vorauszusetzen", async (t) => {
  const { dir, svc } = await setup();
  const bin=await fs.mkdtemp(path.join(os.tmpdir(),"esas-exonly-"));
  const oldPath=process.env.PATH;
  process.env.PATH=bin+":"+oldPath;
  t.after(async()=>{svc.stop();process.env.PATH=oldPath;await fs.rm(bin,{recursive:true,force:true});await fs.rm(dir,{recursive:true,force:true});});
  const key=path.join(bin,"key");
  await fs.writeFile(key,"x");
  for (const cmd of ["ssh","scp"]) await fs.writeFile(path.join(bin,cmd),"#!/bin/sh\nexit 0\n",{mode:0o755});
  await svc.saveConfig({enabled:false,external:{enabled:true,host:"nas.local",user:"backup",keyFile:key,remoteDir:"/srv/backup"}});
  const result=await svc.runExternalNow();
  const state=await svc.getState();
  assert.equal(state.nextRunAt,null);
  assert.equal(state.backups.find(b=>b.name===result.name).kind,"external");
  assert.equal(state.lastExternalSuccess.name,result.name);
});

test("PC-Upload: Sicherung eines anderen Systems wiederherstellen, ohne Vor-Backup und Temp-Reste", async () => {
  const source = await setup();
  const target = await setup();
  try {
    const b = await source.svc.createBackup({ kind: "manual", external: false });
    const data = await fs.readFile(path.join(source.dir, "backups", b.name));
    await fs.writeFile(path.join(target.dir, "protocol.json"), '[{"nr":99}]');
    const r = await target.svc.restoreUpload(Readable.from([data]), { contentLength: data.length });
    assert.equal(r.ok, true);
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(target.dir, "protocol.json"), "utf8")), [{ nr: 1 }]);
    assert.equal((await target.svc.listBackups()).length,0);
    assert.equal(target.restored(), 1);
    assert.ok(!(await fs.readdir(path.join(target.dir, "backups"))).some(n => n.startsWith(".restore-upload-")));
  } finally {
    await fs.rm(source.dir, { recursive: true, force: true });
    await fs.rm(target.dir, { recursive: true, force: true });
  }
});

test("PC-Upload: ungültiges oder abgeschnittenes Archiv ändert keine Betriebsdaten", async () => {
  const { dir, svc } = await setup();
  try {
    const data = Buffer.from("kein Archiv");
    await assert.rejects(svc.restoreUpload(Readable.from([data]), { contentLength: data.length }), /Ungültige Backup-Datei/);
    await assert.rejects(svc.restoreUpload(Readable.from([data]), { contentLength: data.length + 1 }), /unvollständig/);
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, "protocol.json"), "utf8")), [{ nr: 1 }]);
    assert.deepEqual(await svc.listBackups(), []);
    assert.deepEqual(await fs.readdir(path.join(dir, "backups")), []);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("PC-Upload: Zielpfad über vorhandenen Symlink wird nicht überschrieben", { skip: process.platform === "win32" }, async () => {
  const source = await setup();
  const target = await setup();
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "esas-outside-"));
  try {
    const b = await source.svc.createBackup({ kind: "manual", external: false });
    const data = await fs.readFile(path.join(source.dir, "backups", b.name));
    await fs.rm(path.join(target.dir, "uploads"), { recursive: true });
    await fs.writeFile(path.join(outside, "a.txt"), "unverändert");
    await fs.symlink(outside, path.join(target.dir, "uploads"));
    await assert.rejects(target.svc.restoreUpload(Readable.from([data]), { contentLength: data.length }), /Unzulässiges Rücksicherungsziel/);
    assert.equal(await fs.readFile(path.join(outside, "a.txt"), "utf8"), "unverändert");
  } finally {
    await fs.rm(source.dir, { recursive: true, force: true });
    await fs.rm(target.dir, { recursive: true, force: true });
    await fs.rm(outside, { recursive: true, force: true });
  }
});

test("Rücksicherung: erzwungener Rename-Fehler rollt bereits ersetzte Dateien zurück", async (t) => {
  const { dir, svc } = await setup();
  try {
    await fs.writeFile(path.join(dir, "a.json"), '{"v":"alt"}');
    await fs.writeFile(path.join(dir, "z.json"), '{"v":"alt"}');
    const b = await svc.createBackup({ kind: "manual", external: false });
    await fs.writeFile(path.join(dir, "a.json"), '{"v":"neu"}');
    await fs.writeFile(path.join(dir, "z.json"), '{"v":"neu"}');
    const rename = fs.rename.bind(fs);
    t.mock.method(fs, "rename", async (src, dst) => {
      if (String(src).includes(".restore-work-") && String(dst) === path.join(dir, "z.json")) {
        throw new Error("test-rename-failed");
      }
      return rename(src, dst);
    });
    await assert.rejects(svc.restoreBackup(b.name), /alter Stand wiederhergestellt/);
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, "a.json"), "utf8")), { v: "neu" });
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, "z.json"), "utf8")), { v: "neu" });
  } finally { t.mock.restoreAll(); await fs.rm(dir, { recursive: true, force: true }); }
});

test("Datei-Rücksicherung enthält keine abgelösten Benutzer-Metadaten", async () => {
  const { dir } = await setup();
  const calls = [];
  const svc = createBackupService({configStore:testConfigStore(dir),checkPressure:async()=>{}, dataDir: dir, logger: quiet, transferArtifact:async()=>{try{await shell("ssh",[]);await shell("scp",[]);}catch{throw new Error("ssh fehlgeschlagen");}}, onRestored: async (info) => { calls.push(info); } });
  try {
    await fs.mkdir(path.join(dir, "user"));
    await fs.writeFile(path.join(dir, "user", "User_master.json"), '{}');
    const b = await svc.createBackup({ kind: "manual", external: false });
    const data = await fs.readFile(path.join(dir, "backups", b.name));
    const result = await svc.restoreUpload(Readable.from([data]), { contentLength: data.length });
    assert.equal(result.reauthRequired, false);
    assert.equal(calls.length, 1);
    assert.ok(!calls[0].files.includes("user/User_master.json"));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("Manifest v2 erkennt gleich große manipulierte Datei bei lokalem Restore", async () => {
  const { dir, svc } = await setup();
  const b = await svc.createBackup({ kind: "manual", external: false });
  const archive = path.join(dir, "backups", b.name);
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "esas-manifest-"));
  try {
    execFileSync("tar", ["-xzf", archive, "-C", tmp]);
    await fs.writeFile(path.join(tmp, "uploads", "a.txt"), "Hallo");
    execFileSync("tar", ["-czf", archive, "-C", tmp, "."]);
    await assert.rejects(svc.restoreBackup(b.name), /Prüfsummen/);
    assert.equal(await fs.readFile(path.join(dir, "uploads", "a.txt"), "utf8"), "hallo");
  } finally { await fs.rm(tmp, { recursive: true, force: true }); await fs.rm(dir, { recursive: true, force: true }); }
});

test("Manifest V1: alte Sicherung mit während der Erstellung gelöschter Datei bleibt rücksicherbar", async () => {
  const { dir, svc } = await setup();
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "esas-legacy-count-"));
  try {
    await fs.mkdir(path.join(dir, "backups"), { recursive: true });
    const data = '[{"nr":42}]';
    await fs.writeFile(path.join(tmp, "protocol.json"), data);
    const manifest = { format: 1, createdAt: new Date().toISOString(), fileCount: 2, totalBytes: Buffer.byteLength(data) };
    const name = "esas-backup-20200101-000011-manual.tar.gz";
    const archive = path.join(dir, "backups", name);
    const pack = async () => {
      await fs.writeFile(path.join(tmp, ".esas-backup.json"), JSON.stringify(manifest));
      execFileSync("tar", ["-czf", archive, "-C", tmp, "."]);
    };
    await pack();
    assert.equal((await svc.restoreBackup(name)).ok, true);
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, "protocol.json"), "utf8")), [{ nr: 42 }]);
    const uploaded = await fs.readFile(archive);
    assert.equal((await svc.restoreUpload(Readable.from([uploaded]), { contentLength: uploaded.length })).ok, true);
    manifest.totalBytes++;
    await pack();
    await assert.rejects(svc.restoreBackup(name), /Manifest/);
    manifest.totalBytes--;
    manifest.fileCount = 1;
    await fs.writeFile(path.join(tmp, "extra.txt"), "");
    await pack();
    await assert.rejects(svc.restoreBackup(name), /Manifest/);
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, "protocol.json"), "utf8")), [{ nr: 42 }]);
  } finally { await fs.rm(tmp, { recursive: true, force: true }); await fs.rm(dir, { recursive: true, force: true }); }
});

test("Datei-Restore prüft Altmanifest, importiert keine ausgemusterten Config-Dateien",async(t)=>{
  const {dir,svc}=await setup();
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),"esas-retired-config-"));
  t.after(async()=>{await fs.rm(tmp,{recursive:true,force:true});await fs.rm(dir,{recursive:true,force:true});});
  await fs.mkdir(path.join(dir,"backups"),{recursive:true});
  await fs.mkdir(path.join(tmp,"conf"));
  await fs.mkdir(path.join(tmp,"uploads"));
  await fs.mkdir(path.join(tmp,"mailbox","S2"),{recursive:true});
  const entries={"protocol.json":"[]","conf/speech.json":"{}", "conf/pegel.json":"{}","conf/thesaurus.json":"{}","uploads/pegel.json":"original","conf/mailboxes.json":"{}","mailbox/S2/index.json":"{}"};
  for(const [name,data] of Object.entries(entries))await fs.writeFile(path.join(tmp,name),data);
  await fs.writeFile(path.join(tmp,".esas-backup.json"),JSON.stringify({format:1,createdAt:new Date().toISOString(),
    fileCount:Object.keys(entries).length,totalBytes:Object.values(entries).reduce((n,x)=>n+Buffer.byteLength(x),0)}));
  const name="esas-backup-20200101-000012-manual.tar.gz";
  execFileSync("tar",["-czf",path.join(dir,"backups",name),"-C",tmp,"."]);
  await fs.writeFile(path.join(dir,"conf","speech.json"),"local");
  assert.equal((await svc.restoreBackup(name)).ok,true);
  assert.equal(await fs.readFile(path.join(dir,"conf","speech.json"),"utf8"),"local");
  await assert.rejects(fs.access(path.join(dir,"conf","pegel.json")),{code:"ENOENT"});
  await assert.rejects(fs.access(path.join(dir,"conf","thesaurus.json")),{code:"ENOENT"});
  assert.equal(await fs.readFile(path.join(dir,"uploads","pegel.json"),"utf8"),"original");
  await assert.rejects(fs.access(path.join(dir,"conf","mailboxes.json")),{code:"ENOENT"});
  await assert.rejects(fs.access(path.join(dir,"mailbox","S2","index.json")),{code:"ENOENT"});
});

test("Datei-Backup und Restore greifen nicht auf abgelöste Benutzerdateien zu",async()=>{
  const {dir,svc}=await setup();
  try{
    await fs.mkdir(path.join(dir,"user"),{recursive:true});
    const index=path.join(dir,"user","User_authIndex.json");
    const journal=path.join(dir,"user","User_transaction.json");
    await fs.writeFile(index,'{"v":1,"users":[]}');
    const b=await svc.createBackup({kind:"manual",external:false});
    await fs.writeFile(journal,'{"v":1,"vault":{},"index":{"users":[]}}');
    await svc.restoreBackup(b.name);
    assert.equal(await fs.readFile(journal,"utf8"),'{"v":1,"vault":{},"index":{"users":[]}}');
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test("Sicherung darf Stat-Zugriffsfehler nicht als gelöschte Datei behandeln",async t=>{
  const {dir,svc}=await setup();
  const file=path.join(dir,"protocol.json");
  const original=fs.stat.bind(fs);
  try{
    t.mock.method(fs,"stat",async (p,...args)=>{
      if(String(p)===file)throw Object.assign(new Error("simulierter Zugriff verweigert"),{code:"EACCES"});
      return original(p,...args);
    });
    const stage=path.join(dir,"backups",".stage-test");
    await fs.mkdir(stage,{recursive:true});
    await assert.rejects(svc.stageFileArchive({stage,part:path.join(dir,"backups","test.part"),kind:"manual"}),/Zugriff verweigert/);
  }finally{t.mock.restoreAll();await fs.rm(dir,{recursive:true,force:true});}
});

test("Dateisicherung: täglicher lokaler und externer Termin wird nicht übersprungen",async(t)=>{
  const {dir,svc}=await setup();
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  await setStabStatus(dir,false);
  await svc.saveConfig({intervalMinutes:1440,startAt:"02:00",onStart:false,onEnd:false,
    external:{enabled:true,intervalMinutes:1440,startAt:"02:00",onStart:false,onEnd:false,
      host:"nas.example",user:"backup",keyFile:"/srv/key",remoteDir:"/srv/backup"}});
  const last=new Date(2026,11,4,2,0,15).getTime();
  await fs.writeFile(path.join(dir,"conf","backup-runtime-state.json"),JSON.stringify({
    lastAutoAt:last,status:{lastExternal:{at:new Date(last).toISOString()}}}));
  const state=await createBackupService({configStore:testConfigStore(dir),checkPressure:async()=>{},dataDir:dir,logger:quiet}).getState();
  const expected=new Date(2026,11,5,2).toISOString();
  assert.equal(state.nextRunAt,expected);
  assert.equal(state.nextExternalAt,expected);
});

test("Verschobene externe Sicherung bleibt nach Stabsende und Neustart fällig",async(t)=>{
  const {dir,svc}=await setup();
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const deferredAt=new Date(2026,11,4,2,0,15);
  t.mock.timers.enable({apis:["Date"],now:deferredAt});
  await svc.saveConfig({enabled:false,external:{enabled:true,intervalMinutes:1440,startAt:"02:00",
    onStart:false,onEnd:false,host:"nas.example",user:"backup",keyFile:"/srv/key",remoteDir:"/srv/backup"}});
  const stateFile=path.join(dir,"conf","backup-runtime-state.json");
  const previous={at:new Date(2026,11,3,2,0,15).toISOString(),name:"old",ok:true};
  await fs.writeFile(stateFile,JSON.stringify({status:{lastExternal:previous,lastExternalSuccess:previous}}));
  const before=createBackupService({configStore:testConfigStore(dir),checkPressure:async()=>{},dataDir:dir,logger:quiet});
  await setStabStatus(dir,true);
  await assert.rejects(before.runExternalNow(undefined,undefined,"scheduled-external"),/Stabsbetrieb/);
  const active=await before.getState();
  assert.equal(active.lastExternalSuccess.at,previous.at);
  assert.equal(active.lastExternal.deferred,true);
  assert.ok(Date.parse(active.nextExternalAt)>=deferredAt.getTime()+60000);
  // A subsequent manual deferral cannot erase the scheduled pending job.
  await assert.rejects(before.runExternalNow(undefined,undefined,"manual"),/Stabsbetrieb/);
  assert.equal((await before.getState()).lastExternal.scheduled,false);
  t.mock.timers.setTime(new Date(2026,11,4,2,30).getTime());
  await setStabStatus(dir,false);
  const restarted=createBackupService({configStore:testConfigStore(dir),checkPressure:async()=>{},dataDir:dir,logger:quiet});
  const after=await restarted.getState();
  assert.equal(Date.parse(after.nextExternalAt),deferredAt.getTime()+60000);
  assert.ok(Date.parse(after.nextExternalAt)<=Date.now());
  // A deferred first scheduled attempt is not lost either.
  await fs.writeFile(stateFile,JSON.stringify({status:{lastExternal:active.lastExternal}}));
  const first=await createBackupService({configStore:testConfigStore(dir),checkPressure:async()=>{},dataDir:dir,logger:quiet}).getState();
  assert.ok(Date.parse(first.nextExternalAt)<=Date.now());
});

test("Dateisicherung erfasst Board und Lageprotokoll erst nach vollständiger Transaktion",async(t)=>{
  const {dir,svc}=await setup();
  const {withBoardFiles,commitBoardPair,BOARD_LOG_HEADERS}=await import("../utils/boardTransaction.mjs");
  const board=path.join(dir,"board.json"),log=path.join(dir,"Lage_log.csv");
  const journal=path.join(dir,"board-transaction.json");
  const stage=path.join(dir,"backups",".stage-test"),part=path.join(dir,"backups","test.part");
  await fs.mkdir(stage,{recursive:true});
  await fs.writeFile(log,BOARD_LOG_HEADERS.join(";")+"\n");
  const next={columns:{new:{items:[]}}},row="2026-12-04;Test;1;Einsatz;neu;;;;;id-1\n";
  let enter,release,otherCopied;
  const halfway=new Promise(r=>{enter=r;});
  const resume=new Promise(r=>{release=r;});
  const other=new Promise(r=>{otherCopied=r;});
  const originalRename=fs.rename.bind(fs),originalReaddir=fs.readdir.bind(fs),originalCopy=fs.copyFile.bind(fs);
  let writer,halfPublished=false,copiedWhileHalfPublished=false,backup;
  try{
    t.mock.method(fs,"rename",async(src,dst)=>{
      if(dst===log){halfPublished=true;enter();await resume;}
      return originalRename(src,dst);
    });
    t.mock.method(fs,"readdir",async(p,...args)=>{
      if(String(p)===dir&&!writer){
        writer=withBoardFiles(board,()=>commitBoardPair(board,next,{rows:[row]}));
        await halfway;
      }
      return originalReaddir(p,...args);
    });
    t.mock.method(fs,"copyFile",async(src,...args)=>{
      if(halfPublished&&(src===board||src===log))copiedWhileHalfPublished=true;
      const result=await originalCopy(src,...args);
      if(src===path.join(dir,"protocol.json"))otherCopied();
      return result;
    });
    backup=svc.stageFileArchive({stage,part,kind:"manual"});
    // Attach a handler immediately so a regression cannot become an unhandled rejection.
    backup.catch(()=>{});
    await Promise.race([other,backup.then(()=>{throw Error("Sicherung vor Transaktionsfreigabe abgeschlossen");})]);
    assert.deepEqual(JSON.parse(await fs.readFile(board,"utf8")),next);
    assert.doesNotMatch(await fs.readFile(log,"utf8"),/id-1/);
    await fs.access(journal);
    await sleep(100);
    assert.equal(copiedWhileHalfPublished,false,"Dateisicherung darf die Board-Dateien nicht während der halben Transaktion kopieren");
    release();
    await writer;
    halfPublished=false;
    await backup;
    assert.deepEqual(JSON.parse(execFileSync("tar",["-xOf",part,"./board.json"],{encoding:"utf8"})),next);
    assert.match(execFileSync("tar",["-xOf",part,"./Lage_log.csv"],{encoding:"utf8"}),/id-1/);
    assert.doesNotMatch(execFileSync("tar",["-tzf",part],{encoding:"utf8"}),/board-transaction|board\.json\.lock/);
  }finally{
    release();await writer?.catch(()=>{});await backup?.catch(()=>{});
    t.mock.restoreAll();await fs.rm(dir,{recursive:true,force:true});
  }
});

test("Dateisicherung spielt ein liegengebliebenes Board-Journal nicht ein",async(t)=>{
  const {dir,svc}=await setup();
  const board=path.join(dir,"board.json"),log=path.join(dir,"Lage_log.csv"),journal=path.join(dir,"board-transaction.json");
  const stage=path.join(dir,"backups",".stage-test"),part=path.join(dir,"backups","test.part");
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  await fs.mkdir(stage,{recursive:true});
  const old=await fs.readFile(board,"utf8");
  const pending=JSON.stringify({format:1,board:{columns:{new:{items:[]}}},csv:"pending"});
  await fs.writeFile(journal,pending);
  await assert.rejects(svc.stageFileArchive({stage,part,kind:"manual"}),/Board-Transaktion ausstehend/);
  assert.equal(await fs.readFile(board,"utf8"),old);
  assert.equal(await fs.readFile(journal,"utf8"),pending);
  await assert.rejects(fs.access(log),{code:"ENOENT"});
  await assert.rejects(fs.access(part),{code:"ENOENT"});
  await assert.rejects(fs.access(board+".lock"),{code:"ENOENT"});
});

test("Erzwungener Abbruch des Sicherungsworkers gibt Board-Sperre sofort frei",async(t)=>{
  const {dir}=await setup();
  const {stageFileBackup}=await import("../services/fileBackupProcess.mjs");
  const {withBoardFiles}=await import("../utils/boardTransaction.mjs");
  const board=path.join(dir,"board.json");
  const stage=path.join(dir,"backups",".stage-test"),part=path.join(dir,"backups","test.part");
  await fs.mkdir(stage,{recursive:true});
  let notified;
  const granted=new Promise(r=>{notified=r;});
  let backup;
  try{
    // Simulate a worker that stalls just after the supervisor acquires the lock.
    backup=stageFileBackup({dataDir:dir,stage,part,kind:"manual",checkPressure:async()=>{}},(...args)=>{
      const child=spawn(...args),send=child.send.bind(child);
      child.send=(message,...sendArgs)=>{
        if(message?.boardLock==="granted"){notified();return true;}
        return send(message,...sendArgs);
      };
      return child;
    });
    backup.catch(()=>{});
    await Promise.race([granted,backup.then(()=>{throw Error("Sicherung ohne Sperre abgeschlossen");})]);
    await fs.access(board+".lock");
    await setStabStatus(dir,true);
    await assert.rejects(backup,{code:"EINFO_BACKUP_DEFERRED"});
    await fs.access(board);
    await assert.rejects(fs.access(board+".lock"),{code:"ENOENT"});
    assert.equal(await withBoardFiles(board,()=>42),42);
    await assert.rejects(fs.access(part),{code:"ENOENT"});
  }finally{
    // If a test assertion fails before cancellation, still stop the worker.
    await setStabStatus(dir,true).catch(()=>{});
    await backup?.catch(()=>{});
    t.mock.restoreAll();await fs.rm(dir,{recursive:true,force:true});
  }
});


test("Datenträgerlast wird vor Start des Sicherungsworkers als Aufschub gemeldet",async()=>{
  const {dir}=await setup();
  try{
    const svc=createBackupService({configStore:testConfigStore(dir),dataDir:dir,logger:quiet,checkPressure:async()=>{
      throw Object.assign(Error("Sicherung verschoben: Datenträgerlast"),{code:"EINFO_BACKUP_DEFERRED",status:409});
    }});
    await assert.rejects(svc.createBackup({kind:"manual"}),{code:"EINFO_BACKUP_DEFERRED"});
    const files=await fs.readdir(path.join(dir,"backups"));
    assert.equal(files.filter(isBackupName).length,0);
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test("Datei-Restore ergänzt unveränderliche Objekte, überschreibt niemals andere Bytes",async()=>{
  const {dir,svc}=await setup();
  const objects=path.join(dir,"files",".objects"),file=path.join(objects,"00000000-0000-4000-8000-000000000001");
  try{
    await fs.mkdir(objects,{recursive:true,mode:0o700});await fs.writeFile(file,"original",{mode:0o400});
    const b=await svc.createBackup({kind:"manual"});
    await fs.unlink(file);await fs.rmdir(objects);
    assert.equal((await svc.restoreBackup(b.name)).ok,true);
    assert.equal(await fs.readFile(file,"utf8"),"original");
    assert.equal((await fs.stat(objects)).mode&0o077,0);
    await fs.chmod(file,0o600);await fs.writeFile(file,"modified");
    await assert.rejects(svc.restoreBackup(b.name),/darf nicht überschrieben/);
    assert.equal(await fs.readFile(file,"utf8"),"modified");
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test("Core-Dateisicherung lässt Altpfade unangetastet, sichert und schützt unveränderliche SQL-Nutzdaten und Archivdateien",async()=>{
  const {dir}=await setup();
  try{
    const id="aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",key="bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
    const attachment="operational-payloads/"+key+"/1-"+id,archive="archive/operational-core/core-"+id+".zip";
    for(const rel of [attachment,archive,"operational-payloads/.staging/partial","task_files/legacy.txt","uploads/board.json"]){
      await fs.mkdir(path.dirname(path.join(dir,rel)),{recursive:true});await fs.writeFile(path.join(dir,rel),"original");
    }
    await fs.writeFile(path.join(dir,"board.json"),"poison");
    const stage=path.join(dir,"backups",".stage-core"),name="esas-backup-20261204-000000-manual.tar.gz",part=path.join(dir,"backups",name);
    await fs.mkdir(stage,{recursive:true});
    const svc=createBackupService({dataDir:dir,coreMode:true,configStore:testConfigStore(dir),logger:quiet});
    await svc.stageFileArchive({stage,part,kind:"manual",withBoardSnapshotLock:()=>{throw Error("legacy lock");}});
    const entries=execFileSync("tar",["-tzf",part],{encoding:"utf8"});
    assert.ok(entries.includes(attachment));assert.ok(entries.includes(archive));assert.ok(entries.includes("uploads/board.json"));
    assert.doesNotMatch(entries,/^\.\/(?:board\.json|protocol\.json|task_files|operational-payloads\/\.staging)/m);
    await fs.writeFile(path.join(dir,attachment),"invalid");
    await assert.rejects(svc.restoreBackup(name),/darf nicht überschrieben werden/);
    await fs.unlink(path.join(dir,attachment));await fs.unlink(path.join(dir,archive));
    assert.equal((await svc.restoreBackup(name)).ok,true);
    for(const rel of [attachment,archive])assert.equal(await fs.readFile(path.join(dir,rel),"utf8"),"original");
    assert.equal(await fs.readFile(path.join(dir,"board.json"),"utf8"),"poison");
    assert.equal(await fs.stat(path.join(dir,attachment)).then(s=>s.mode&0o777),0o400);
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test("SQL-Betrieb: Dateisicherung operativer Daten läuft bei aktivem Stab; Rücksicherung bleibt gesperrt, Löschen erlaubt",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"esas-bk-active-"));
  try{
    const id="aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",key="bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
    const attachment="operational-payloads/"+key+"/1-"+id;
    await fs.mkdir(path.dirname(path.join(dir,attachment)),{recursive:true});await fs.writeFile(path.join(dir,attachment),"anhang");
    await setStabStatus(dir,true);
    const stage=path.join(dir,"backups",".stage-active"),name="esas-backup-20261206-103300-auto.tar.gz",part=path.join(dir,"backups",name);
    await fs.mkdir(stage,{recursive:true});
    const svc=createBackupService({dataDir:dir,coreMode:true,configStore:testConfigStore(dir),logger:quiet});
    await svc.stageFileArchive({stage,part,kind:"auto",withBoardSnapshotLock:()=>{throw Error("legacy lock");}});
    assert.ok(execFileSync("tar",["-tzf",part],{encoding:"utf8"}).includes(attachment));
    await assert.rejects(svc.restoreBackup(name),/Stabsbetrieb/);
    // Löschen einer Sicherung ist auch im Stabsbetrieb zulässig (Anforderung 06.12.2026), Legacy-Modus bleibt gesperrt.
    const legacyDelete=createBackupService({dataDir:dir,coreMode:false,configStore:testConfigStore(dir),logger:quiet});
    await assert.rejects(legacyDelete.deleteBackup(name),{status:409});
    await svc.deleteBackup(name);
    await assert.rejects(fs.access(part));
    // Legacy-Modus (ohne SQL-Core) verschiebt weiterhin.
    const legacy=createBackupService({dataDir:dir,coreMode:false,configStore:testConfigStore(dir),logger:quiet});
    await assert.rejects(legacy.stageFileArchive({stage,part:part+".2",kind:"auto",withBoardSnapshotLock:fn=>fn()}),/Stabsbetrieb/);
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test("stageFileBackup: operational überspringt Stab-/Lastprüfung, sonst verschoben",async()=>{
  const {stageFileBackup}=await import("../services/fileBackupProcess.mjs");
  const {EventEmitter}=await import("node:events");
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"esas-bk-op-"));
  try{
    await setStabStatus(dir,true);
    let spawned=0;
    const fake=()=>{spawned++;const c=new EventEmitter();c.pid=0;c.send=()=>{};c.kill=()=>{};
      setTimeout(()=>{c.emit("message",{ok:true,result:{fileCount:1}});c.emit("close",0);},20);return c;};
    const pressure=async()=>{throw Object.assign(Error("Sicherung verschoben: Operative Lastspitze"),{status:409});};
    assert.deepEqual(await stageFileBackup({dataDir:dir,stage:dir,part:dir+"/x",kind:"auto",checkPressure:pressure,operational:true},fake),{fileCount:1});
    await assert.rejects(stageFileBackup({dataDir:dir,stage:dir,part:dir+"/y",kind:"auto",checkPressure:async()=>{}},fake),/Stabsbetrieb/);
    assert.equal(spawned,1);
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test("Dateisicherung extern löschen: Auftrags-ID wie beim Upload, nur Dateinamen der Sicherung, Audit",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"esas-bk-extdel-"));
  try{
    const calls=[],audits=[];
    const svc=createBackupService({dataDir:dir,coreMode:true,configStore:testConfigStore(dir),logger:quiet,
      audit:{event:async e=>{audits.push(e);}},removeRemote:async o=>{calls.push(o);return {ok:true,removed:[o.names[3]]};}});
    const name="esas-backup-20261206-103300-auto.tar.gz";
    const r=await svc.deleteExternal(name,"admin");
    assert.equal(r.ok,true);
    const digest=createHash("sha256").update(name).digest("hex").slice(0,32);
    const id=[digest.slice(0,8),digest.slice(8,12),digest.slice(12,16),digest.slice(16,20),digest.slice(20)].join("-");
    assert.ok(calls[0].names.every(n=>n.includes("-files-"+id)));
    assert.ok(calls[0].names.includes("einfo-scheduled-external-files-"+id+".tar.gz.gpg"));
    assert.deepEqual(audits.map(a=>[a.action,a.target,a.result]),[["delete","files","completed"]]);
    await assert.rejects(svc.deleteExternal("../x"),{status:400});
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
