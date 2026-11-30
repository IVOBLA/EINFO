import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import { cleanName, cleanRelPath, createFilesService } from "../services/filesService.js";
import { createFilesRoutes } from "../routes/filesRoutes.js";

const hasRole = (u, r) => !!u && (u.role === r || (u.roles || []).includes(r));
const S2 = { id: "u2", username: "s2", displayName: "Maier", role: "S2" };
const S3 = { id: "u3", username: "s3", displayName: "Huber", role: "S3" };
const LTSTB = { id: "u9", username: "lt", displayName: "Chef", roles: ["LtStb"] };

function setup() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "files-"));
  const svc = createFilesService({ dataDir, hasRole });
  const tmp = (content = "x") => { const p = path.join(dataDir, `t-${Math.random()}`); fs.writeFileSync(p, content); return p; };
  return { dataDir, svc, tmp };
}

test("Namen und Pfade: keine Ausbrüche aus der Ablage", () => {
  assert.equal(cleanName("../../etc/passwd"), null);
  assert.equal(cleanName(".htaccess"), null);
  assert.equal(cleanName("Lage 12:00/Plan?.pdf"), "Lage 12_00_Plan_.pdf");
  assert.deepEqual(cleanRelPath("Einsatz/Pläne"), ["Einsatz", "Pläne"]);
  assert.equal(cleanRelPath("Einsatz/../../x"), null);
  assert.equal(cleanRelPath("a/.git"), null);
});

test("Hochladen, gleicher Name, Ordner, Liste", async () => {
  const { svc, tmp } = setup();
  await svc.list("", S2);
  assert.equal((await svc.addFile("", "Lageplan.pdf", tmp("1"), S2)).name, "Lageplan.pdf");
  assert.equal((await svc.addFile("", "Lageplan.pdf", tmp("2"), S3)).name, "Lageplan (2).pdf");
  await svc.mkdir("", "Checklisten", S2);
  await svc.addFile("Checklisten", "S1.docx", tmp(), S2);
  const root = await svc.list("", S3);
  assert.deepEqual(root.folders.map((f) => f.name), ["Checklisten"]);
  assert.equal(root.files.length, 2);
  const mine = root.files.find((f) => f.name === "Lageplan.pdf");
  assert.equal(mine.by, "Maier");
  assert.equal(mine.canManage, false);                     // S3 darf fremde Datei nicht löschen
  await assert.rejects(svc.list("../", S2), { status: 400 });
  await assert.rejects(svc.addFile("gibtsnicht", "a.txt", tmp(), S2), { status: 404 });
});

test("Löschen/Umbenennen: Ersteller, LtStb; Ordner nur leer", async () => {
  const { svc, tmp } = setup();
  await svc.list("", S2);
  await svc.addFile("", "a.txt", tmp(), S2);
  await assert.rejects(svc.remove("a.txt", S3), { status: 403 });
  assert.equal((await svc.rename("a.txt", "b.txt", S2)).path, "b.txt");
  await svc.mkdir("", "Ordner", S2);
  await svc.addFile("Ordner", "c.txt", tmp(), S3);
  await assert.rejects(svc.remove("Ordner", LTSTB), { status: 409 }); // nicht leer
  await svc.remove("Ordner/c.txt", LTSTB);
  await svc.remove("Ordner", S2);
  await svc.remove("b.txt", LTSTB);
  const l = await svc.list("", S2);
  assert.equal(l.files.length + l.folders.length, 0);
});

test("Route: Upload mit Umlauten, Download, unzulässiger Pfad", async () => {
  const { svc } = setup();
  const app = express();
  app.use((req, _res, next) => { req.user = S2; next(); });
  app.use("/api/files", createFilesRoutes({ service: svc }));
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/files`;
  try {
    await (await fetch(base)).json();
    const form = new FormData();
    form.append("files", new Blob(["Inhalt"]), "Überflutung Tiebel.txt");
    const up = await (await fetch(`${base}/upload?path=`, { method: "POST", body: form })).json();
    assert.equal(up.files[0].name, "Überflutung Tiebel.txt");
    const dl = await fetch(`${base}/download?path=${encodeURIComponent("Überflutung Tiebel.txt")}`);
    assert.equal(await dl.text(), "Inhalt");
    assert.equal(dl.headers.get("content-type"), "application/octet-stream");
    assert.equal((await fetch(`${base}/download?path=${encodeURIComponent("../files-meta.json")}`)).status, 400);
  } finally { server.close(); }
});

test("Initialsetup löscht keine CSV-Dateien in der Dateiablage und im Postfach", async () => {
  const { runInitialSetup } = await import("../utils/initialsetup.mjs");
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "init-"));
  fs.mkdirSync(path.join(dataDir, "files", "Listen"), { recursive: true });
  fs.mkdirSync(path.join(dataDir, "mailbox-files", "S2", "x"), { recursive: true });
  fs.writeFileSync(path.join(dataDir, "files", "Listen", "Kräfte.csv"), "a;b");
  fs.writeFileSync(path.join(dataDir, "mailbox-files", "S2", "x", "0"), "a;b");
  fs.writeFileSync(path.join(dataDir, "protocol.csv"), "alt");
  process.env.CHATBOT_BASE_URL = "http://127.0.0.1:9";       // Chatbot nicht erreichbar -> wird übersprungen
  await runInitialSetup({ dataDir });
  assert.equal(fs.existsSync(path.join(dataDir, "files", "Listen", "Kräfte.csv")), true);
  assert.equal(fs.existsSync(path.join(dataDir, "protocol.csv")), false);  // Betriebsdaten wie bisher zurückgesetzt
});

test("Ordnerrechte: für alle / nur Stabsstelle, Vererbung, LtStb sieht alles", async () => {
  const { svc, tmp } = setup();
  await svc.list("", S2);
  await svc.mkdir("", "Allgemein", S2);                        // für alle
  await svc.mkdir("", "S2 intern", S2, ["S2"]);                // nur S2
  await svc.mkdir("S2 intern", "Entwürfe", S2);                // erbt "nur S2"
  await svc.addFile("S2 intern/Entwürfe", "lage.docx", tmp("geheim"), S2);

  assert.deepEqual((await svc.list("", S3)).folders.map((f) => f.name), ["Allgemein"]);           // S3 sieht S2-Ordner nicht
  assert.deepEqual((await svc.list("", S2)).folders.map((f) => f.name), ["Allgemein", "S2 intern"]);
  assert.deepEqual((await svc.list("", LTSTB)).folders.map((f) => f.name), ["Allgemein", "S2 intern"]);
  await assert.rejects(svc.list("S2 intern/Entwürfe", S3), { status: 403 });                      // auch nicht direkt
  await assert.rejects(svc.fileFor("S2 intern/Entwürfe/lage.docx", S3), { status: 403 });
  await assert.rejects(svc.addFile("S2 intern", "x.txt", tmp(), S3), { status: 403 });
  assert.equal((await svc.fileFor("S2 intern/Entwürfe/lage.docx", LTSTB)).name, "lage.docx");
  const sub = await svc.list("S2 intern", S2);
  assert.deepEqual(sub.access, ["S2"]);
  assert.deepEqual(sub.folders[0].inherited, ["S2"]);

  // Freigabe ändern: S3 darf nicht, Ersteller schon -> S3 sieht den Ordner danach
  await assert.rejects(svc.setAccess("S2 intern", ["S2", "S3"], S3), { status: 403 });
  await svc.setAccess("S2 intern", ["S2", "S3"], S2);
  assert.ok((await svc.list("", S3)).folders.some((f) => f.name === "S2 intern"));
  await svc.setAccess("S2 intern", [], LTSTB);                   // wieder für alle
  assert.equal((await svc.list("S2 intern", S3)).access, null);
});

test("Unterordner mit gleichen Rollen wie der Elternordner erbt weiter (Codex #831)", async () => {
  const { svc } = setup();
  await svc.list("", S2);
  await svc.mkdir("", "S2 intern", S2, ["S2"]);
  await svc.mkdir("S2 intern", "Entwürfe", S2, ["S2"]);          // gleiche Rollen -> keine eigene Freigabe
  assert.equal((await svc.list("S2 intern", S2)).folders[0].access, null);
  await svc.setAccess("S2 intern", ["S2", "S3"], S2);              // Eltern erweitern
  assert.deepEqual((await svc.list("S2 intern/Entwürfe", S3)).access, ["S2", "S3"]);  // S3 sieht Unterordner
  await svc.setAccess("S2 intern/Entwürfe", ["s2", "S3"], S2);     // gleich wie Eltern (Groß/klein egal) -> erbt
  assert.equal((await svc.list("S2 intern", S2)).folders[0].access, null);
  await svc.setAccess("S2 intern/Entwürfe", ["S2"], S2);           // abweichend -> eigene Freigabe
  assert.deepEqual((await svc.list("S2 intern", S2)).folders[0].access, ["S2"]);
});
