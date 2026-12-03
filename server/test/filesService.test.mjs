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
  assert.deepEqual(sub.access, { others: "none", roles: { S2: "write" } });   // alte Listenform = Schreiben
  assert.equal(sub.folders[0].access, null);                                   // geerbt
  assert.deepEqual(sub.folders[0].effective, { others: "none", roles: { S2: "write" } });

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
  assert.deepEqual((await svc.list("S2 intern/Entwürfe", S3)).access, { others: "none", roles: { S2: "write", S3: "write" } });
  await svc.setAccess("S2 intern/Entwürfe", ["s2", "S3"], S2);     // gleich wie Eltern (Groß/klein egal) -> erbt
  assert.equal((await svc.list("S2 intern", S2)).folders[0].access, null);
  await svc.setAccess("S2 intern/Entwürfe", ["S2"], S2);           // abweichend -> eigene Freigabe
  assert.deepEqual((await svc.list("S2 intern", S2)).folders[0].access, { others: "none", roles: { S2: "write" } });
});

test("Lese- und Schreibrecht je Rolle, eigene Ordner gekennzeichnet", async () => {
  const { svc, tmp } = setup();
  const S4 = { id: "u4", username: "s4", displayName: "Gruber", role: "S4" };
  await svc.list("", S2);
  // S2 legt an: S2 schreibt, S3 liest, übrige kein Zugriff
  await svc.mkdir("", "Lage", S2, { others: "none", roles: { S2: "write", S3: "read" } });
  await svc.addFile("Lage", "lage.pdf", tmp("x"), S2);
  const asS3 = (await svc.list("", S3)).folders.find((f) => f.name === "Lage");
  assert.equal(asS3.level, "read");
  assert.equal(asS3.mine, false);
  const asS2 = (await svc.list("", S2)).folders.find((f) => f.name === "Lage");
  assert.equal(asS2.level, "write");
  assert.equal(asS2.mine, true);                                    // von der eigenen Rolle angelegt
  assert.equal(asS2.createdRole, "S2");
  assert.ok(!(await svc.list("", S4)).folders.some((f) => f.name === "Lage")); // kein Zugriff -> unsichtbar
  // S3 darf lesen/herunterladen, aber nicht hochladen, keinen Unterordner anlegen, nicht löschen
  assert.equal((await svc.fileFor("Lage/lage.pdf", S3)).name, "lage.pdf");
  assert.equal((await svc.list("Lage", S3)).level, "read");
  assert.equal((await svc.list("Lage", S3)).files[0].canManage, false);
  await assert.rejects(svc.addFile("Lage", "x.txt", tmp(), S3), { status: 403 });
  await assert.rejects(svc.mkdir("Lage", "neu", S3), { status: 403 });
  await assert.rejects(svc.remove("Lage/lage.pdf", S3), { status: 403 });
  // LtStb darf immer schreiben
  await svc.addFile("Lage", "chef.txt", tmp(), LTSTB);
  // "Alle übrigen: Lesen"
  await svc.setAccess("Lage", { others: "read", roles: { S2: "write" } }, S2);
  assert.equal((await svc.list("", S4)).folders.find((f) => f.name === "Lage").level, "read");
  // Ersteller kann sich nicht selbst aussperren
  await svc.setAccess("Lage", { others: "none", roles: { S3: "write" } }, S2);
  assert.equal((await svc.list("", S2)).folders.find((f) => f.name === "Lage").level, "write");
  // Ganz oben: alle schreiben; Ordner einer anderen Rolle ist nicht "eigen"
  await svc.mkdir("", "Allgemein", S3);
  const allg = (await svc.list("", S2)).folders.find((f) => f.name === "Allgemein");
  assert.equal(allg.level, "write");
  assert.equal(allg.mine, false);
  assert.equal(allg.restricted, false);
});

test("Ältere Einträge ohne Rolle: Rolle über den Ersteller nachtragen (Filter/Kennzeichnung)", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "files-"));
  fs.mkdirSync(path.join(dataDir, "files", "MSTEST"), { recursive: true });
  fs.writeFileSync(path.join(dataDir, "files", "alt.txt"), "x");
  // Stand vor dem Update: nur byId, keine Rolle
  fs.writeFileSync(path.join(dataDir, "files-meta.json"), JSON.stringify({
    MSTEST: { by: "Melder", byId: 7, folder: true }, "alt.txt": { by: "Melder", byId: 7 }, Weg: { byId: 99, folder: true },
  }));
  const users = { 7: { id: 7, username: "ms", role: "MS", roles: ["MS"] } };
  const svc = createFilesService({ dataDir, hasRole, userById: async (id) => users[id] || null });
  const MS = { id: 8, username: "ms2", role: "MS" };
  const l = await svc.list("", MS);
  assert.equal(l.folders[0].createdRole, "MS");
  assert.equal(l.folders[0].mine, true);          // andere Person, gleiche Rolle -> "Meine"
  assert.equal(l.files[0].mine, true);
  assert.equal((await svc.list("", S2)).folders[0].mine, false);
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, "files-meta.json"), "utf8"));
  assert.equal(saved.MSTEST.role, "MS");           // dauerhaft nachgetragen
});

test("Codex #835: genannte Rolle geht vor 'übrige', Freigabe ändern nur mit Schreibrecht, Erben sperrt Ersteller nicht aus", async () => {
  const { svc } = setup();
  await svc.list("", S2);
  // S3 ausdrücklich nur Lesen, obwohl übrige schreiben dürfen
  await svc.mkdir("", "A", LTSTB, { others: "write", roles: { S3: "read" } });
  assert.equal((await svc.list("", S3)).folders.find((f) => f.name === "A").level, "read");
  assert.equal((await svc.list("", S2)).folders.find((f) => f.name === "A").level, "write");
  // S3 ausdrücklich kein Zugriff, übrige lesen
  await svc.mkdir("", "B", LTSTB, { others: "read", roles: { S3: "none" } });
  assert.ok(!(await svc.list("", S3)).folders.some((f) => f.name === "B"));
  // Mehrere Rollen: höchste genannte gilt; eine Rolle gleich wie "übrige" bleibt erhalten
  const S2S3 = { id: "u23", username: "x", roles: ["S2", "S3"] };
  await svc.mkdir("", "C", LTSTB, { others: "write", roles: { S3: "read", S2: "write" } });
  assert.equal((await svc.list("", S2S3)).folders.find((f) => f.name === "C").level, "write");
  // Ordner einer anderen Stabsstelle (LtStb), S2 nur Lesen -> S2 darf die Freigabe nicht ändern
  await svc.mkdir("", "D", LTSTB);
  await svc.setAccess("D", { others: "read", roles: { S2: "read" } }, LTSTB);
  await assert.rejects(svc.setAccess("D", { others: "write", roles: {} }, S2), { status: 403 });
  // Eltern nur Lesen für S2, Unterordner mit eigener Schreib-Freigabe; "wie übergeordneter Ordner" sperrt S2 nicht aus
  await svc.mkdir("", "E", S2);
  await svc.mkdir("E", "Sub", S2);
  await svc.setAccess("E", { others: "none", roles: { S2: "read" } }, LTSTB);
  await svc.setAccess("E/Sub", { others: "none", roles: { S2: "write" } }, LTSTB);
  await svc.setAccess("E/Sub", null, S2);
  assert.equal((await svc.list("E", S2)).folders.find((f) => f.name === "Sub").level, "write");
});

test("Codex #836: Rolle nachtragen – Fehler beim Nachschlagen wird später erneut versucht, Schreiben nacheinander", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "files-"));
  fs.mkdirSync(path.join(dataDir, "files", "Alt"), { recursive: true });
  fs.writeFileSync(path.join(dataDir, "files-meta.json"), JSON.stringify({ Alt: { byId: 7, folder: true } }));
  let locked = true;
  const svc = createFilesService({ dataDir, hasRole, userById: async () => { if (locked) throw new Error("MASTER_LOCKED"); return { id: 7, role: "MS" }; } });
  await Promise.all([svc.list("", S2), svc.list("", S2), svc.list("", S2)]);   // gleichzeitig, kein ENOENT
  let saved = JSON.parse(fs.readFileSync(path.join(dataDir, "files-meta.json"), "utf8"));
  assert.equal(saved.Alt.role, undefined);
  assert.equal(saved.Alt.roleLookupFailed, undefined);   // NICHT als "nicht gefunden" gemerkt
  locked = false;
  await svc.list("", S2);
  saved = JSON.parse(fs.readFileSync(path.join(dataDir, "files-meta.json"), "utf8"));
  assert.equal(saved.Alt.role, "MS");
});

test("Eigene Stabsstelle hat im eigenen Ordner immer Lesen & Schreiben (auch nach Einschränkung)", async () => {
  const { svc, tmp } = setup();
  const S2b = { id: "u22", username: "s2b", displayName: "Kollege", role: "S2" };   // andere Person, gleiche Rolle
  await svc.list("", S2);
  await svc.mkdir("", "F", S2);
  await svc.mkdir("F", "Unter", S3);                                  // von S3 angelegt, liegt aber im S2-Ordner
  await svc.setAccess("F", { others: "none", roles: { S2: "read" } }, LTSTB);   // LtStb versucht S2 einzuschränken
  const f = (await svc.list("", S2b)).folders.find((x) => x.name === "F");
  assert.equal(f.level, "write");
  assert.equal(f.mine, true);
  assert.equal(f.canManage, false);                                  // Freigabe ändern: nur Ersteller selbst/LtStb
  assert.equal((await svc.list("", S2)).folders.find((x) => x.name === "F").canManage, true);
  assert.equal((await svc.list("F", S2b)).folders[0].level, "write"); // auch Unterordner im eigenen Ordner
  await svc.addFile("F/Unter", "x.txt", tmp(), S2b);
  assert.ok(!(await svc.list("", S3)).folders.some((x) => x.name === "F")); // S3: kein Zugriff auf F
});

test("Codex #839: alter Fehlschlag-Marker wird erneut versucht", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "files-"));
  fs.mkdirSync(path.join(dataDir, "files", "Alt"), { recursive: true });
  fs.writeFileSync(path.join(dataDir, "files-meta.json"), JSON.stringify({ Alt: { byId: "123", folder: true, roleLookupFailed: true } }));
  const svc = createFilesService({ dataDir, hasRole, userById: async (id) => (id === "123" ? { id: 5, role: "S4" } : null) });
  assert.equal((await svc.list("", S2)).folders[0].createdRole, "S4");
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, "files-meta.json"), "utf8"));
  assert.equal(saved.Alt.roleLookupFailed, undefined);
});

test("Datei verschieben: Rechte, Metadaten, kein Überschreiben, Mail-Leserechte",async()=>{
 const {dataDir,svc,tmp}=setup();
 try{
  await svc.list("",S2);await svc.mkdir("","Ziel",S2,{others:"none",roles:{S2:"write"}});
  await svc.addFile("","Log.txt",tmp("original"),S2);
  await assert.rejects(svc.moveFile("Log.txt","Ziel",S3),{status:403});
  await svc.addFile("Ziel","Log.txt",tmp("existing"),S2);
  await assert.rejects(svc.moveFile("Log.txt","Ziel",S2),{status:409});
  await svc.remove("Ziel/Log.txt",S2);
  assert.equal((await svc.moveFile("Log.txt","Ziel",S2)).path,"Ziel/Log.txt");
  assert.equal((await svc.list("Ziel",S2)).files[0].by,"Maier");
  assert.equal((await svc.list("",S2)).files.length,0);
  await assert.rejects(svc.readMailAttachments(["Ziel/Log.txt"],S3,100),{status:403});
  await assert.rejects(svc.readMailAttachments(["Ziel/Log.txt"],S2,1),{status:413});
  assert.equal((await svc.readMailAttachments(["Ziel/Log.txt"],S2,100))[0].content.toString(),"original");
 }finally{fs.rmSync(dataDir,{recursive:true,force:true});}
});

test("Socket-Pfade nur für leseberechtigte Nutzer", async () => {
  const { dataDir, svc } = setup();
  try {
    assert.equal(svc.canNotify(S2,""),false);
    await svc.list("",S2);
    await svc.mkdir("","Vertraulich",S2,["S2"]);
    assert.equal(svc.canNotify(S2,"Vertraulich"),true);
    assert.equal(svc.canNotify(S3,"Vertraulich"),false);
    assert.equal(svc.canNotify(LTSTB,"Vertraulich"),true);
    assert.equal(svc.canNotify(null,""),false);
    assert.equal(svc.canNotify(S2,"../../x"),false);
  } finally { fs.rmSync(dataDir,{recursive:true,force:true}); }
});

test("ETB-Anhänge: S3-Ordner, Eintragsbindung, Wiederholung, Dateiname und Rechte",async()=>{
  const {dataDir,svc,tmp}=setup();
  try{
    const entry={id:"entry-1",scenario_id:"scenario-a",nr:7};
    const files=[{name:"Lageplan.pdf",path:tmp("abc"),size:3}];
    const saved=await svc.addEtbAttachments(entry,files,S2,"upload-1");
    assert.equal(saved[0].name,"ETB-7 - Lageplan.pdf");
    assert.deepEqual(await svc.addEtbAttachments(entry,files,S2,"upload-1"),saved);
    const listed=(await svc.list("ETB",S3)).files;
    assert.equal(listed.length,1);
    assert.equal(listed[0].mine,true); // sichtbar im Standardfilter "Meine (S3)" trotz Upload durch S2
    assert.equal(listed[0].role,"S2");
    assert.equal(listed[0].by,"Maier");
    assert.equal((await svc.list("ETB",LTSTB)).files[0].mine,false);
    const persisted=JSON.parse(fs.readFileSync(path.join(dataDir,"files-meta.json"),"utf8"));
    assert.equal(persisted["ETB/"+saved[0].name].role,"S2");
    assert.equal((await svc.list("",S3)).folders.find(f=>f.name==="ETB").createdRole,"S3");
    assert.ok(!(await svc.list("",S2)).folders.some(f=>f.name==="ETB"));
    await assert.rejects(svc.list("ETB",S2),{status:403});
    assert.equal((await svc.listEtbAttachments(entry)).length,1);
    assert.equal((await svc.listEtbAttachments({...entry,scenario_id:"scenario-b"})).length,0);
    await assert.rejects(svc.etbAttachmentFor({...entry,id:"entry-2"},saved[0].id),{status:404});
    const file=await svc.etbAttachmentFor(entry,saved[0].id);
    assert.equal(fs.readFileSync(file.abs,"utf8"),"abc");
    await assert.rejects(svc.remove("ETB/"+saved[0].name,LTSTB),{status:409});
    await assert.rejects(svc.moveFile("ETB/"+saved[0].name,"",LTSTB),{status:409});
    await assert.rejects(svc.rename("ETB","Andere",LTSTB),{status:409});
    svc.invalidate();
    assert.equal((await svc.listEtbAttachments(entry))[0].id,saved[0].id);
    // Auch ein neuer Dienst nach dem Deployment muss bestehende S2-Anhänge anzeigen.
    const reopened=createFilesService({dataDir,hasRole});
    assert.equal((await reopened.list("ETB",S3)).files[0].mine,true);
    assert.equal((await reopened.list("ETB",S3)).files[0].role,"S2");
  }finally{fs.rmSync(dataDir,{recursive:true,force:true});}
});
test("ETB-Anhänge: bestehende öffentliche Ablage wird nicht unbemerkt verwendet; Fehler hinterlässt keine Teiluploads",async()=>{
  const {dataDir,svc,tmp}=setup();
  try{
    const entry={id:"entry-1",scenario_id:"scenario-a",nr:1};
    await svc.list("",S2);await svc.mkdir("","ETB",S2);
    await assert.rejects(svc.addEtbAttachments(entry,[{name:"a.txt",path:tmp(),size:1}],S2,"u1"),{status:409});
    await svc.remove("ETB",S2);
    await assert.rejects(svc.addEtbAttachments(entry,[{name:"a.txt",path:tmp(),size:1},{name:"b.txt",path:path.join(dataDir,"missing"),size:1}],S2,"u2"));
    assert.equal((await svc.list("ETB",S3)).files.length,0);
    assert.deepEqual(await svc.listEtbAttachments(entry),[]);
  }finally{fs.rmSync(dataDir,{recursive:true,force:true});}
});

test("ETB-Freigabe ist unveränderlich; auch alte aufgeweitete Freigaben werden nicht wirksam",async()=>{
  const {dataDir,svc,tmp}=setup();
  try{
    const entry={id:"entry-1",scenario_id:"scenario-a",nr:1};
    const [saved]=await svc.addEtbAttachments(entry,[{name:"a.txt",path:tmp("abc"),size:3}],S2,"u1");
    const p="ETB/"+saved.name;
    for(const user of [LTSTB,{id:"admin",role:"Admin"},{id:"stv",role:"LtStbStv"}]){
      assert.equal((await svc.list("",user)).folders.find(f=>f.name==="ETB").canManage,false);
      await assert.rejects(svc.setAccess("ETB",{others:"read",roles:{S3:"write"}},user),{status:409});
      await assert.rejects(svc.setAccess("ETB",null,user),{status:409});
    }
    await assert.rejects(svc.fileFor(p,S2),{status:403});
    assert.equal((await svc.fileFor(p,S3)).name,saved.name);
    const metaPath=path.join(dataDir,"files-meta.json");
    const old=JSON.parse(fs.readFileSync(metaPath,"utf8"));
    old.ETB.access={others:"write",roles:{}};
    fs.writeFileSync(metaPath,JSON.stringify(old));
    const reopened=createFilesService({dataDir,hasRole});
    assert.ok(!(await reopened.list("",S2)).folders.some(f=>f.name==="ETB"));
    await assert.rejects(reopened.list("ETB",S2),{status:403});
    await assert.rejects(reopened.fileFor(p,S2),{status:403});
    await assert.rejects(reopened.readMailAttachments([p],S2,100),{status:403});
    assert.equal(reopened.canNotify(S2,"ETB"),false);
    assert.equal((await reopened.list("ETB",S3)).files[0].mine,true);
    assert.equal((await reopened.addEtbAttachments(entry,[{name:"b.txt",path:tmp("def"),size:3}],S2,"u2")).length,1);
    assert.deepEqual(JSON.parse(fs.readFileSync(metaPath,"utf8")).ETB.access,{others:"none",roles:{S3:"write"}});
  }finally{fs.rmSync(dataDir,{recursive:true,force:true});}
});
