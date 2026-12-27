import test from "node:test";
import { PROTOCOL_BUSY, withProtocolClaim } from "../utils/protocolClaims.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import {randomUUID} from "node:crypto";
import os from "node:os";
import path from "node:path";
import { simpleParser } from "mailparser";
import {
  createMailboxService, sanitizeMailboxConfig, publicMailboxConfig, parseRecipients, buildProtocolPayload, mailProtocolRecipients, INTERNAL_HEADER,
} from "../services/mailboxService.js";
import express from "express";
import { canAccessMailbox,createMailboxRoutes } from "../routes/mailboxRoutes.js";

const raw = ({ id, from = "Leitstelle <lst@feuerwehr.at>", to = "s2@stab.at", subject = "Lage", text = "Text", inReplyTo, date = "Mon, 30 Nov 2026 10:00:00 +0100", attach }) => {
  const h = [`From: ${from}`, `To: ${to}`, `Subject: ${subject}`, `Date: ${date}`, `Message-ID: <${id}>`];
  if (inReplyTo) h.push(`In-Reply-To: <${inReplyTo}>`, `References: <${inReplyTo}>`);
  if (!attach) return Buffer.from([...h, "Content-Type: text/plain; charset=utf-8", "", text, ""].join("\r\n"));
  return Buffer.from([...h, "MIME-Version: 1.0", 'Content-Type: multipart/mixed; boundary="B"', "",
    "--B", "Content-Type: text/plain; charset=utf-8", "", text,
    "--B", `Content-Type: application/pdf; name="${attach}"`, `Content-Disposition: attachment; filename="${attach}"`, "Content-Transfer-Encoding: base64", "",
    Buffer.from("%PDF-1.4 test").toString("base64"), "--B--", ""].join("\r\n"));
};

/** Fake-IMAP-Server: Nachrichten je UID, uidValidity fest */
function fakeImap() {
  const server = { uidValidity: 7, messages: [], appended: [], moved: [], moveCalls:0, deleted: [], connects: 0, fullFetches: 0 };
  const factory = () => ({
    mailbox: null,
    async connect() { server.connects++; },
    async getMailboxLock() { this.mailbox = { uidValidity: server.uidValidity, uidNext: (server.messages.at(-1)?.uid || 0) + 1 }; return { release() {} }; },
    async *fetch(range, query) {
      const from = Number(range.split(":")[0]);
      const list = server.messages.filter((m) => m.uid >= from);
      // IMAP liefert bei "n:*" mindestens die letzte Nachricht, auch wenn deren UID < n
      for (const m of (list.length ? list : server.messages.slice(-1))) {
        if (query?.source) server.fullFetches++;
        yield { uid: m.uid, size: m.size ?? m.source.length, envelope: m.envelope, ...(query?.source ? { source: m.source } : {}) };
      }
    },
    async fetchOne(uid) { server.fullFetches++; const m = server.messages.find((x) => String(x.uid) === String(uid)); return m && { uid: m.uid, source: m.source }; },
    async messageMove(uid, folder) { server.moveCalls++;for(const value of [uid].flat())server.moved.push({ uid: Number(value), folder }); },
    async messageDelete(uid) { server.deleted.push(Number(uid)); },
    async list() { return [{ path: "INBOX.Sent", name: "Sent", specialUse: "\\Sent" }, { path: "INBOX.Trash", name: "Trash", specialUse: "\\Trash" }]; },
    async append(folder, data) { server.appended.push({ folder, size: data.length }); },
    async status() { return { messages: server.messages.length, unseen: 0 }; },
    async logout() {},
  });
  return { server, factory, add: (source, extra = {}) => server.messages.push({ uid: (server.messages.at(-1)?.uid || 0) + 1, source, ...extra }) };
}

// Test-only SQL store double. Production uses the verified Config and Core registries.
function memoryStore(){
  let config={version:1,pollSeconds:60,mailboxes:{}};
  const indexes=new Map(),bodies=new Map(),receipts=new Set();
  const key=(role,id)=>role+":"+id;
  return {
    async getConfig(){return structuredClone(config);},
    async saveConfig(transform){config=transform(structuredClone(config));return structuredClone(config);},
    async readIndex(role){return {...structuredClone(indexes.get(role)||{uidValidity:null,lastUid:0,revision:0,messages:[]}),pending:new Map(),receipts:new Set()};},
    async hasReceipt(role,source,id){return receipts.has(JSON.stringify([role,source,id]));},
    async writeIndex(role,idx){
      const previous=indexes.get(role);
      assert.equal(idx.revision,previous?.revision||0);
      for(const m of previous?.messages||[])if(!idx.messages.some(n=>n.id===m.id))bodies.delete(key(role,m.id));
      for(const [id,value] of idx.pending)bodies.set(key(role,id),structuredClone(value));
      const {pending,receipts:newReceipts,...rest}=idx;
      for(const id of newReceipts)receipts.add(JSON.stringify([role,idx.sourceKey,id]));
      newReceipts.clear();
      idx.revision++;
      indexes.set(role,structuredClone({...rest,revision:idx.revision}));
      pending.clear();
    },
    async deleteMessages(role,idx,folder,ids){
      await this.writeIndex(role,{...idx,messages:idx.messages.filter(m=>m.folder!==folder||!ids.includes(m.id))});
    },
    async readBody(role,id){const item=bodies.get(key(role,id));if(!item)throw Error("Nachricht nicht gefunden");return structuredClone(item.body);},
    async readAttachment(role,id,n){const value=bodies.get(key(role,id))?.attachments.get(n);if(!value)throw Error("Anhang nicht gefunden");return Buffer.from(value);},
    async readBodies(role,ids){return new Map(await Promise.all(ids.map(async id=>[id,await this.readBody(role,id)])));},
    async readAttachments(role,id,ordinals){return new Map(await Promise.all(ordinals.map(async n=>[n,await this.readAttachment(role,id,n)])));},
    async allRoles(){return [...indexes.keys()];}
  };
}

const TEST_SCOPE={id:"mail-ci",generation:randomUUID()};
function setup(options={}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "mbx-"));
  const imap = fakeImap();
  const sent = [];
  const protocol = [];
  let nr = 100;
  const coreRows=new Map();
  const domain={snapshot:async fn=>fn({scenario_id:TEST_SCOPE.id,generation:TEST_SCOPE.generation},{protocol:{listByGz:async({numbers})=>numbers.map(n=>coreRows.get(n)).filter(Boolean)}})};
  const confirmation=(gz,value)=>{coreRows.get(gz).details.otherRecipientConfirmation={confirmed:value,by:"Chef"};};
  const svc = createMailboxService({
    domain,store:memoryStore(),
    imapFactory: imap.factory,
    parseMail: (src) => simpleParser(src),
    sendMail: async (opts) => { sent.push(opts); const messageId = `<out-${sent.length}@stab.at>`; return { messageId, raw: `Message-ID: ${messageId}\r\n\r\n${opts.text}` }; },
    protocolBaseUrl: "http://127.0.0.1:1",
    fetchFn: async (url, init) => {
      const body = JSON.parse(init.body);
      protocol.push({ url, headers: init.headers, body });
      const existing = protocol.find((p) => p !== protocol.at(-1) && p.body.clientRequestId === body.clientRequestId);
      const gz=existing?.nr??++nr;protocol.at(-1).nr=gz;
      const row=coreRows.get(gz)??{id:randomUUID(),gz,details:{}};coreRows.set(gz,row);
      assert.deepEqual(JSON.parse(init.headers["X-EINFO-Operational-Scope"]),TEST_SCOPE);
      return {ok:true,status:200,headers:new Headers({"X-EINFO-Operational-Scope":JSON.stringify(TEST_SCOPE)}),json:async()=>({ok:true,nr:gz,id:row.id})};
    },
    logger: { warn() {}, log() {} },...options,
  });
  return { dataDir, imap, sent, protocol, svc,confirmation };
}

const S2 = {
  enabled: true, address: "s2@stab.at", displayName: "Stab S2",
  imap: { host: "imap.x", port: 993, user: "s2", pass: "geheim" },
  smtp: { host: "smtp.x", port: 587, user: "s2", pass: "geheim" },
};

test("Konfiguration: Passwort bleibt bei leerer Eingabe, wird nie ausgegeben, ungültige Rollen fliegen raus", () => {
  const a = sanitizeMailboxConfig({ mailboxes: { S2, "../x": S2 } });
  assert.deepEqual(Object.keys(a.mailboxes), ["S2"]);
  const b = sanitizeMailboxConfig({ mailboxes: { S2: { ...S2, imap: { ...S2.imap, pass: "" } } } }, a);
  assert.equal(b.mailboxes.S2.imap.pass, "geheim");
  const pub = publicMailboxConfig(b);
  assert.equal(pub.mailboxes.S2.imap.pass, "");
  assert.equal(pub.mailboxes.S2.imap.hasPass, true);
  assert.equal(b.mailboxes.S2.imap.secure, true);     // 993 -> SSL
  assert.equal(b.mailboxes.S2.smtp.starttls, true);   // 587 -> STARTTLS
});

test("Empfänger-Eingabe", () => {
  assert.deepEqual(parseRecipients("a@b.at, Leitstelle <LST@ff.at>; kaputt, x@y"), [
    { name: "", address: "a@b.at" }, { name: "Leitstelle", address: "lst@ff.at" },
  ]);
});

test("Abruf: erste Übernahme, danach nur neue, Anhänge, Duplikate", async () => {
  const { imap, svc } = setup();
  await svc.saveConfig({ mailboxes: { S2 } });
  imap.add(raw({ id: "m1@x", text: "Erste Meldung" }));
  imap.add(raw({ id: "m2@x", text: "Mit Plan", attach: "plan.pdf" }));
  assert.equal((await svc.poll("S2")).new, 2);
  assert.equal((await svc.poll("S2")).new, 0);                 // nichts Neues
  imap.add(raw({ id: "m2@x", text: "dieselbe Message-ID nochmal" }));
  imap.add(raw({ id: "m3@x", subject: "Neu" }));
  assert.equal((await svc.poll("S2")).new, 1);
  const { items, unread } = await svc.list("S2");
  assert.equal(items.length, 3);
  assert.equal(unread, 3);
  const withAtt = items.find((m) => m.messageId === "m2@x");
  assert.equal(withAtt.attachments[0].filename, "plan.pdf");
  const a = await svc.attachment("S2", withAtt.id, 0);
  assert.match(a.content.toString("utf8"), /PDF-1.4/);
  const full = await svc.get("S2", withAtt.id);
  assert.match(full.text, /Mit Plan/);
  assert.equal((await svc.list("S2")).unread, 2);              // gelesen markiert
});

test("Senden mit 'Ins Protokoll' -> Eintrag aus; Antwort -> automatisch Eintrag ein mit ZU und gleichem Infotyp", async () => {
  const { imap, sent, protocol, svc } = setup();
  await svc.saveConfig({ mailboxes: { S2 } });
  const r = await svc.send("S2", { to: "Leitstelle <lst@feuerwehr.at>", subject: "Bitte Pumpen", text: "Wir brauchen 2 Pumpen.", protocol: { infoTyp: "Auftrag" } }, { cookie: "User_sid=abc",scope:TEST_SCOPE });
  assert.equal(sent[0].config.host, "smtp.x");
  assert.equal(sent[0].config.from.address, "s2@stab.at");
  assert.equal(r.protocol.nr, 101);
  const out = protocol[0];
  assert.equal(out.headers.cookie, "User_sid=abc");                         // im Namen des Benutzers
  assert.equal(out.body.uebermittlungsart.aus, true);
  assert.equal(out.body.uebermittlungsart.kanalNr, "E-Mail");
  assert.equal(out.body.infoTyp, "Auftrag");
  assert.match(out.body.anvon, /^An: Leitstelle <lst@feuerwehr.at>/);
  assert.match(out.body.information, /Betreff: Bitte Pumpen[\s\S]*2 Pumpen/);
  assert.equal(imap.server.appended[0].folder, "INBOX.Sent");                // Kopie in "Gesendet"

  // Antwort der Leitstelle (In-Reply-To = gesendete Mail)
  imap.add(raw({ id: "reply1@ff.at", subject: "AW: Bitte Pumpen", text: "Pumpen unterwegs.", inReplyTo: "out-1@stab.at" }));
  await svc.poll("S2");
  const auto = protocol[1];
  assert.equal(auto.headers.cookie, undefined);
  assert.equal(auto.headers[INTERNAL_HEADER].length, 64);                    // interner Benutzer
  assert.equal(auto.headers["x-einfo-internal-role"], "S2");
  assert.equal(auto.body.zu, "101");                                         // verknüpft mit Sende-Eintrag
  assert.equal(auto.body.infoTyp, "Auftrag");                                // wie die gesendete Mail
  assert.equal(auto.body.uebermittlungsart.ein, true);
  assert.match(auto.body.anvon, /^Von: Leitstelle/);
  const reply = (await svc.list("S2")).items[0];
  assert.equal(reply.protocolNr, 102);
  assert.equal(reply.protocolAuto, true);

  // Antwort auf eine NICHT protokollierte Mail -> kein automatischer Eintrag
  await svc.send("S2", { to: "x@y.at", subject: "ohne Protokoll", text: "t" });
  imap.add(raw({ id: "reply2@y.at", inReplyTo: "out-2@stab.at" }));
  await svc.poll("S2");
  assert.equal(protocol.length, 2);
});

test("Antworten auf protokollierte Mail: In-Reply-To/References und ZU der Antwort", async () => {
  const { imap, sent, protocol, svc } = setup();
  await svc.saveConfig({ mailboxes: { S2 } });
  imap.add(raw({ id: "in1@lst.at", subject: "Anfrage" }));
  await svc.poll("S2");
  const msg = (await svc.list("S2")).items[0];
  const p = await svc.logToProtocol("S2", msg.id, { infoTyp: "Lagemeldung" }, { cookie: "c",scope:TEST_SCOPE });
  assert.equal(p.nr, 101);
  assert.equal(protocol[0].body.uebermittlungsart.ein, true);
  assert.deepEqual(protocol[0].body.ergehtAn, ["LtStb", "S2"]);
  assert.equal(protocol[0].body.uebermittlungsart.kanalNr, "E-Mail");
  assert.equal((await svc.logToProtocol("S2", msg.id, { infoTyp: "Information" }, { cookie: "c",scope:TEST_SCOPE })).existing, true); // nicht doppelt
  await svc.send("S2", { to: "lst@feuerwehr.at", subject: "AW: Anfrage", text: "ok", replyTo: msg.id, protocol: { infoTyp: "Information" } }, { cookie: "c",scope:TEST_SCOPE });
  assert.equal(sent[0].headers["In-Reply-To"], "<in1@lst.at>");
  assert.equal(protocol[1].body.zu, "101");
});

test("Interner Benutzer nur mit Schlüssel, über 127.0.0.1 und für eingerichtete Postfächer", async () => {
  const { svc, protocol } = setup();
  await svc.saveConfig({ mailboxes: { S2 } });
  await svc.send("S2", { to: "a@b.at", subject: "x", text: "y", protocol: { infoTyp: "Information" } }, { cookie: "c",scope:TEST_SCOPE });
  const { imap: _i } = {};
  // Schlüssel aus einem automatischen Eintrag holen
  const tokenReq = { headers: { [INTERNAL_HEADER]: "0".repeat(64), "x-einfo-internal-role": "S2" }, socket: { remoteAddress: "127.0.0.1" } };
  assert.equal(svc.internalUser(tokenReq), null);                            // falscher Schlüssel
  assert.ok(protocol.length);
});

test("Initialsetup löst Protokoll-Verknüpfungen, Mails bleiben", async () => {
  const { imap, svc } = setup();
  await svc.saveConfig({ mailboxes: { S2 } });
  imap.add(raw({ id: "a@x" }));
  await svc.poll("S2");
  const m = (await svc.list("S2")).items[0];
  await svc.logToProtocol("S2", m.id, { infoTyp: "Information" }, { cookie: "c",scope:TEST_SCOPE });
  await svc.clearProtocolLinks();
  const after = (await svc.list("S2")).items[0];
  assert.equal(after.protocolNr, undefined);
  assert.equal(after.messageId, "a@x");
});

test("Sichtbarkeit: eigene Rolle, LtStb/LtStbStv alle", () => {
  assert.equal(canAccessMailbox({ role: "S2" }, "S2"), true);
  assert.equal(canAccessMailbox({ role: "S3" }, "S2"), false);
  assert.equal(canAccessMailbox({ roles: ["LtStb"] }, "S2"), true);
  assert.equal(canAccessMailbox({ roles: ["LtStbStv"] }, "S4"), true);
  assert.equal(canAccessMailbox(null, "S2"), false);
});

test("Protokoll-Eintrag: Pflichtfelder", () => {
  const p = buildProtocolPayload({ msg: { from: { name: "A", address: "a@b.at" }, subject: "S", date: "2026-11-30T09:05:00Z", attachments: [{ filename: "x.pdf" }] }, text: "T", dir: "ein", roleId: "S2", infoTyp: "??" });
  for (const k of ["datum", "zeit", "anvon", "infoTyp", "information", "uebermittlungsart"]) assert.ok(p[k], k);
  assert.equal(p.infoTyp, "Information");
  assert.match(p.information, /Anhänge: x\.pdf/);
  assert.equal(p.printCount, undefined);                                     // setzt der Server
});

test("Protokoll aus E-Mail: LtStb immer unter Ergeht an, Kanal E-Mail", () => {
  const msg = { from: { address: "a@b.at" }, to: [{ address: "c@d.at" }], subject: "S", date: "2026-12-10T09:00:00Z" };
  const ein = buildProtocolPayload({ msg, text: "T", dir: "ein", roleId: "S6" });
  assert.deepEqual(ein.ergehtAn, ["LtStb", "S6"]);
  assert.equal(ein.uebermittlungsart.kanalNr, "E-Mail");
  const aus = buildProtocolPayload({ msg, text: "T", dir: "aus", roleId: "S6" });
  assert.deepEqual(aus.ergehtAn, ["LtStb"]);
  assert.equal(aus.uebermittlungsart.kanalNr, "E-Mail");
  assert.deepEqual(mailProtocolRecipients("LTSTB", false), ["LtStb"]);
});


test("Große Mail wird nicht vollständig geladen (nur Kopfdaten)", async () => {
  const { imap, svc } = setup();
  await svc.saveConfig({ mailboxes: { S2 } });
  imap.add(raw({ id: "big@x" }), { size: 40 * 1024 * 1024, envelope: { messageId: "<big@x>", subject: "Riesig", from: [{ name: "A", address: "a@b.at" }], to: [], date: new Date() } });
  imap.add(raw({ id: "small@x" }));
  await svc.poll("S2");
  assert.equal(imap.server.fullFetches, 1);                        // nur die kleine Mail vollständig
  const big = (await svc.list("S2")).items.find((m) => m.messageId === "big@x");
  assert.equal(big.subject, "Riesig");
  assert.match((await svc.get("S2", big.id)).text, /zu groß/);
});

test("HTML-Mail: bereinigt versendet, Text erzeugt, Anzeige bereinigt", async () => {
  const { sent, svc } = setup();
  await svc.saveConfig({ mailboxes: { S2 } });
  await svc.send("S2", { to: "a@b.at", subject: "Lage", html: '<p onclick="x()">Hallo <b>Stab</b><script>alert(1)</script><img src="https://tracker/x.png"></p><a href="javascript:x">l</a>' });
  assert.equal(sent[0].html.includes("<script"), false);
  assert.equal(sent[0].html.includes("onclick"), false);
  assert.equal(sent[0].html.includes("tracker"), false);
  assert.equal(sent[0].html.includes("javascript:"), false);
  assert.match(sent[0].html, /<b>Stab<\/b>/);
  assert.match(sent[0].text, /Hallo Stab/);
});

test("Senden: Rückfall auf IMAP-Server/-Benutzer, sonst klarer Grund", async () => {
  const { sent, svc } = setup();
  await svc.saveConfig({ mailboxes: { S2: { enabled: true, imap: { host: "w01.kasserver.com", port: 993, user: "s2@stab.at", pass: "pw" }, smtp: {} } } });
  assert.equal(svc.getStatus().S2.smtpReady, true);
  await svc.send("S2", { to: "a@b.at", subject: "x", text: "y" });
  assert.equal(sent[0].config.host, "w01.kasserver.com");
  assert.equal(sent[0].config.user, "s2@stab.at");
  assert.equal(sent[0].config.pass, "pw");
  assert.equal(sent[0].config.from.address, "s2@stab.at");
  await svc.saveConfig({ mailboxes: { S3: { enabled: true, imap: { host: "h", user: "kein-mail-benutzer", pass: "p" }, smtp: {} } } });
  assert.match(svc.getStatus().S3.sendBlocker, /Absender-Adresse/);
  await assert.rejects(svc.send("S3", { to: "a@b.at", subject: "x", text: "y" }), { status: 409 });
});

test("Meldestelle: Versand erst nach Bestätigung durch LtStb", async () => {
  const { sent, protocol, svc,confirmation } = setup();
  await svc.saveConfig({ mailboxes: { MS: { ...S2, address: "ms@stab.at", confirmBeforeSend: true } } });
  await assert.rejects(svc.send("MS", { to: "a@b.at", subject: "x", text: "y" }), { status: 400 }); // ohne Protokoll nicht möglich
  const r = await svc.send("MS", { to: "bh@ktn.gv.at", subject: "Lagebericht", html: "<p>Lage stabil</p>", protocol: { infoTyp: "Lagemeldung" } }, { cookie: "c",scope:TEST_SCOPE });
  assert.equal(r.pending, true);
  assert.equal(sent.length, 0);                                    // noch nicht versendet
  assert.equal(protocol[0].body.uebermittlungsart.aus, true);
  const nr = r.protocol.nr;
  // Protokoll: noch nicht bestätigt
  confirmation(nr,false);
  await svc.deliverConfirmed();
  assert.equal(sent.length, 0);
  assert.equal((await svc.list("MS", { folder: "sent" })).items[0].status, "pending");
  // LtStb bestätigt
  confirmation(nr,true);
  await svc.deliverConfirmed();
  assert.equal(sent.length, 1);
  assert.match(sent[0].html, /Lage stabil/);
  const m = (await svc.list("MS", { folder: "sent" })).items[0];
  assert.equal(m.status, "sent");
  assert.equal(m.confirmedBy, "Chef");
  assert.ok(m.messageId);                                          // Antworten werden jetzt erkannt
  await svc.deliverConfirmed();
  assert.equal(sent.length, 1);                                    // nicht doppelt
});

test("Verworfener Protokolleintrag: wartende Mail wird nie versendet, auch wenn er vorher bestätigt war", async () => {
  const id = "fa0a3db9-9226-4900-8fb0-2e45ddc3de5f", scope = { id: "event-A", generation: null };
  const details = { otherRecipientConfirmation: { confirmed: true, by: "Chef" }, discarded: { by: "Chef" } };
  const domain = { snapshot: async (fn) => fn({ scenario_id: scope.id, generation: null }, { protocol: { listByGz: async () => [{ id, gz: 1, details }] } }) };
  const { svc, sent, dataDir } = setup({ domain, fetchFn: async () => ({ ok: true, status: 200,
    headers: new Headers({ "X-EINFO-Operational-Scope": JSON.stringify(scope) }), json: async () => ({ ok: true, nr: 1, id }) }) });
  try {
    await svc.saveConfig({ mailboxes: { MS: { ...S2, address: "ms@stab.at", confirmBeforeSend: true } } });
    await svc.send("MS", { to: "a@b.at", subject: "test", text: "x", protocol: { infoTyp: "Information" } }, { scope });
    await svc.deliverConfirmed();
    await svc.deliverConfirmed();
    assert.equal(sent.length, 0);
    const mail = (await svc.list("MS", { folder: "sent" })).items[0];
    assert.equal(mail.status, "error");
    assert.match(mail.sendError, /verworfen/);
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); }
});

test("Verwerfen und Versand schließen sich aus: Entscheidung während der vorigen Mail zählt noch", async () => {
  const scope = { id: "event-B", generation: null };
  const ids = ["fa0a3db9-9226-4900-8fb0-2e45ddc3de51", "fa0a3db9-9226-4900-8fb0-2e45ddc3de52"];
  const details = ids.map(() => ({ otherRecipientConfirmation: { confirmed: true, by: "Chef" } }));
  let open = 0;
  const domain = { snapshot: async (fn) => {
    assert.equal(++open, 1, "nie zwei Core-Verbindungen gleichzeitig (Poolgröße 1)");
    try {
      return await fn({ scenario_id: scope.id, generation: null }, { protocol: {
        listByGz: async ({ numbers }) => numbers.map((gz) => ({ id: ids[gz - 1], gz, details: structuredClone(details[gz - 1]) })) } });
    } finally { open -= 1; }
  } };
  let nr = 0;
  const { svc, sent, dataDir } = setup({ domain, fetchFn: async () => { nr += 1; return { ok: true, status: 200,
    headers: new Headers({ "X-EINFO-Operational-Scope": JSON.stringify(scope) }), json: ((n) => async () => ({ ok: true, nr: n, id: ids[n - 1] }))(nr) }; } });
  try {
    await svc.saveConfig({ mailboxes: { MS: { ...S2, address: "ms@stab.at", confirmBeforeSend: true } } });
    for (const subject of ["eins", "zwei"]) await svc.send("MS", { to: "a@b.at", subject, text: subject, protocol: { infoTyp: "Information" } }, { scope });
    // Während die erste Mail hinausgeht: diese Meldung ist reserviert, die andere wird verworfen.
    const push = sent.push.bind(sent);
    let busy;
    sent.push = (mail) => {
      const current = mail.subject === "eins" ? 1 : 2;
      busy = withProtocolClaim({ scopeId: scope.id, nr: current }, async () => "frei");
      details[2 - current].discarded = { by: "Chef" };
      return push(mail);
    };
    await svc.deliverConfirmed();
    assert.equal(await busy, PROTOCOL_BUSY);
    assert.equal(sent.length, 1);
    const states = (await svc.list("MS", { folder: "sent" })).items.map((m) => m.status).sort();
    assert.deepEqual(states, ["error", "sent"]);
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); }
});

test("Löschen: Eingang am Mailserver in den Papierkorb, Gesendet nur lokal", async () => {
  const { imap, svc } = setup();
  await svc.saveConfig({ mailboxes: { S2 } });
  imap.add(raw({ id: "del@x", attach: "a.pdf" }));
  await svc.poll("S2");
  const m = (await svc.list("S2")).items[0];
  const r = await svc.remove("S2", m.id);
  assert.equal(r.server, "Papierkorb");
  assert.deepEqual(imap.server.moved, [{ uid: 1, folder: "INBOX.Trash" }]);
  assert.equal((await svc.list("S2")).items.length, 0);
  await assert.rejects(svc.attachment("S2", m.id, 0), { status: 404 });
  await svc.send("S2", { to: "a@b.at", subject: "x", text: "y" });
  const s = (await svc.list("S2", { folder: "sent" })).items[0];
  assert.equal((await svc.remove("S2", s.id)).server, null);
});

test("Eine Vorlage je Rolle: bereinigt, Farben bleiben, alte Liste wird übernommen", () => {
  const c = sanitizeMailboxConfig({ mailboxes: { S2: { ...S2, template: {
    subject: "Lagemeldung {{datum}}", to: "bh@ktn.gv.at", infoTyp: "Lagemeldung",
    html: '<p>Text<script>x</script> <span style="color: #dc2626">rot</span> <mark data-color="#fef08a" style="background-color: #fef08a">gelb</mark> <span style="color: expression(alert(1))">x</span></p>',
  } } } });
  const t = c.mailboxes.S2.template;
  assert.equal(t.html, '<p>Text <span style="color:#dc2626">rot</span> <mark data-color="#fef08a" style="background-color:#fef08a">gelb</mark> <span>x</span></p>');
  assert.equal(t.infoTyp, "Lagemeldung");
  // Migration aus der früheren Liste
  const m = sanitizeMailboxConfig({ mailboxes: { S2: { ...S2, templates: [{ name: "a", subject: "Alt", html: "<p>alt</p>" }, { name: "b" }] } } });
  assert.equal(m.mailboxes.S2.template.subject, "Alt");
  assert.equal(m.mailboxes.S2.templates, undefined);
  // leere Vorlage = keine
  assert.equal(sanitizeMailboxConfig({ mailboxes: { S2: { ...S2, template: { html: "" } } } }).mailboxes.S2.template, null);
});

test("Direkt kommuniziert: Stabsstelle sendet -> kein LtStb nötig; MS mit Bestätigungspflicht -> nicht", async () => {
  const { protocol, svc } = setup();
  await svc.saveConfig({ mailboxes: { S2, MS: { ...S2, address: "ms@stab.at", confirmBeforeSend: true }, MSX: { ...S2, address: "x@stab.at" } } });
  const before = Date.now();
  await svc.send("S2", { to: "bh@ktn.gv.at", subject: "Lage", text: "stabil", protocol: { infoTyp: "Lagemeldung" } }, { cookie: "c",scope:TEST_SCOPE });
  const p = protocol[0];
  assert.equal(p.body.directCommunication.role, "S2");
  assert.ok(p.body.directCommunication.at >= before);
  assert.equal(p.headers[INTERNAL_HEADER].length, 64);          // signiert: nur so übernimmt das Protokoll das Feld
  assert.equal(p.headers["x-einfo-internal-role"], undefined);  // Ersteller bleibt der angemeldete Benutzer
  assert.equal(p.headers.cookie, "c");
  // Meldestelle mit Bestätigungspflicht: kein directCommunication (LtStb bestätigt)
  await svc.send("MS", { to: "bh@ktn.gv.at", subject: "Lage", text: "x", protocol: { infoTyp: "Lagemeldung" } }, { cookie: "c",scope:TEST_SCOPE });
  assert.equal(protocol[1].body.directCommunication, undefined);
  // signierter Aufruf wird erkannt, fremder nicht
  const tok = p.headers[INTERNAL_HEADER];
  assert.equal(svc.isAttested({ headers: { [INTERNAL_HEADER]: tok }, socket: { remoteAddress: "127.0.0.1" } }), true);
  assert.equal(svc.isAttested({ headers: { [INTERNAL_HEADER]: tok }, socket: { remoteAddress: "10.0.0.5" } }), false);
  assert.equal(svc.isAttested({ headers: { [INTERNAL_HEADER]: "0".repeat(64) }, socket: { remoteAddress: "127.0.0.1" } }), false);
  assert.equal(svc.internalUser({ headers: { [INTERNAL_HEADER]: tok }, socket: { remoteAddress: "127.0.0.1" } }), null);
});

test("Codex #843: Suche über alle aufbewahrten Nachrichten inkl. Cc", async () => {
  const { svc } = setup();
  await svc.saveConfig({ mailboxes: { S2 } });
  await svc.send("S2", { to: "lst@feuerwehr.at", cc: "bh@ktn.gv.at", subject: "Alt", text: "x" });
  for (let i = 0; i < 5; i++) await svc.send("S2", { to: "a@b.at", subject: `Neu ${i}`, text: "y" });
  const all = await svc.list("S2", { folder: "sent", limit: 3 });
  assert.equal(all.items.length, 3);                                     // nur die neuesten 3
  const hit = await svc.list("S2", { folder: "sent", limit: 3, q: "bh@ktn" });  // nur im Cc, älteste Mail
  assert.deepEqual(hit.items.map((m) => m.subject), ["Alt"]);
  assert.equal((await svc.list("S2", { folder: "sent", q: "neu 3" })).items.length, 1); // mehrere Wörter = alle müssen passen
});

test("Ausgehende Anhänge: persistenter Snapshot und Versand erst nach Bestätigung",async()=>{
 const {dataDir,svc,sent,confirmation}=setup();
 try{
  await svc.saveConfig({mailboxes:{MS:{...S2,address:"ms@stab.at",confirmBeforeSend:true}}});
  const result=await svc.send("MS",{to:"a@b.at",subject:"Lage",text:"Anbei",protocol:{infoTyp:"Information"},attachments:[{filename:"Lage.txt",content:Buffer.from("original")}]},{cookie:"c",scope:TEST_SCOPE});
  assert.equal(sent.length,0);
  const a=await svc.attachment("MS",result.message.id,0);
  assert.equal(a.content.toString("utf8"),"original");
  confirmation(result.protocol.nr,true);
  await svc.deliverConfirmed();
  assert.equal(sent.length,1);assert.equal(sent[0].attachments[0].content.toString(),"original");
  await svc.deliverConfirmed();assert.equal(sent.length,1);
  await svc.remove("MS",result.message.id);await assert.rejects(svc.attachment("MS",result.message.id,0),/Anhang nicht gefunden/);
 }finally{fs.rmSync(dataDir,{recursive:true,force:true});}
});

test("Core mailbox confirmation requires the exact scenario, generation and immutable message UUID",async()=>{
  const generation="fa0a3db9-9226-4900-8fb0-2e45ddc3de5e";
  const id="fa0a3db9-9226-4900-8fb0-2e45ddc3de5f";
  const scope={id:"event-A",generation};let current=scope,confirmed=false,rowId=id;
  let reads=0,requests=0;
  const domain={snapshot:async fn=>fn({scenario_id:current.id,generation:current.generation},
    {protocol:{listByGz:async({numbers})=>{reads++;assert.deepEqual(numbers,[1]);
      return [{id:rowId,gz:1,details:{otherRecipientConfirmation:{confirmed,by:"Chef"}}}];}}})};
  const {svc,sent,dataDir}=setup({domain,fetchFn:async(_url,init)=>{
    requests++;assert.deepEqual(JSON.parse(init.headers["X-EINFO-Operational-Scope"]),scope);
    return {ok:true,status:200,headers:new Headers({"X-EINFO-Operational-Scope":JSON.stringify(scope)}),
      json:async()=>({ok:true,nr:1,id})};
  }});
  try{
    await svc.saveConfig({mailboxes:{MS:{...S2,address:"ms@stab.at",confirmBeforeSend:true}}});
    await assert.rejects(svc.send("MS",{to:"a@b.at",subject:"test",text:"x",protocol:{infoTyp:"Information"}},{scope:{id:"other",generation}}),{status:409});
    const r=await svc.send("MS",{to:"a@b.at",subject:"test",text:"x",protocol:{infoTyp:"Information"}},{scope});
    assert.equal(r.pending,true);assert.equal(requests,1);
    const pending=(await svc.list("MS",{folder:"sent"})).items[0];
    assert.equal(pending.protocolId,id);assert.deepEqual(pending.protocolScope,scope);
    // A deliberately misleading legacy file must never be consulted.
    fs.writeFileSync(path.join(dataDir,"protocol.json"),JSON.stringify([{nr:1,otherRecipientConfirmation:{confirmed:true}}]));
    await svc.deliverConfirmed();assert.equal(sent.length,0);
    confirmed=true;rowId="other-uuid";
    await svc.deliverConfirmed();assert.equal(sent.length,0);
    current={id:"event-B",generation};
    await svc.deliverConfirmed();assert.equal(sent.length,0);assert.equal(reads,2);
    const hidden=(await svc.list("MS",{folder:"sent"})).items[0];
    assert.equal(hidden.protocolNr,undefined);
    assert.match(hidden.protocolError,/früheren Arbeitsbereich/);
    await assert.rejects(svc.logToProtocol("MS",pending.id,{infoTyp:"Information"},{scope:current}),{status:409});
    current=scope;rowId=id;
    await svc.deliverConfirmed();assert.equal(sent.length,1);
    await svc.deliverConfirmed();assert.equal(sent.length,1);
  }finally{svc.stop();fs.rmSync(dataDir,{recursive:true,force:true});}
});

test("IMAP resumes at the first uncommitted UID after an interruption and service restart",async()=>{
  const store=memoryStore();
  const imap=fakeImap();
  imap.add(raw({id:"one@test.invalid",subject:"First"}));
  imap.add(raw({id:"two@test.invalid",subject:"Second",attach:"report.pdf"}));
  imap.add(raw({id:"one@test.invalid",subject:"Repeated Message-ID"}));
  const first=setup({store,imapFactory:imap.factory,parseMail:async bytes=>{
    const mail=await simpleParser(bytes);
    if(mail.subject==="Second")throw Error("Interrupted parsing");
    return mail;
  }}).svc;
  await first.saveConfig({mailboxes:{S2}});
  assert.match((await first.poll("S2")).error,/Interrupted parsing/);
  assert.equal((await store.readIndex("S2")).lastUid,1);
  first.stop();

  const reopened=setup({store,imapFactory:imap.factory}).svc;
  await reopened.reload();
  try{
    assert.deepEqual(await reopened.poll("S2"),{new:1,error:null});
    assert.deepEqual(await reopened.poll("S2"),{new:0,error:null});
    const result=await reopened.list("S2");
    assert.equal(result.items.length,2);
    const second=result.items.find(m=>m.subject==="Second");
    assert.equal((await reopened.attachment("S2",second.id,0)).content.toString(),"%PDF-1.4 test");
    assert.equal((await store.readIndex("S2")).lastUid,3);
  }finally{reopened.stop();}
});

test("batch deletion is folder scoped, includes hidden messages, and makes one IMAP move",async()=>{
  const store=memoryStore(),{svc,imap,protocol}=setup({store});
  let batches=0;
  const original=store.deleteMessages;
  store.deleteMessages=async function(...args){batches++;return original.apply(this,args);};
  try{
    await svc.saveConfig({mailboxes:{S2,MS:S2}});
    imap.add(raw({id:"one@test.invalid",subject:"First"}));
    imap.add(raw({id:"two@test.invalid",subject:"Second"}));
    imap.add(raw({id:"three@test.invalid",subject:"Third"}));
    await svc.poll("S2");
    const {items,folderIds}=await svc.list("S2",{limit:1});
    assert.equal(items.length,1);
    assert.equal(folderIds.length,3);
    const {message:sent}=await svc.send("S2",{to:"x@y.at",subject:"Sent",text:"body"});
    await svc.logToProtocol("S2",items[0].id,{infoTyp:"Information"},{cookie:"test",scope:TEST_SCOPE});
    await assert.rejects(svc.removeMany("MS",{folder:"inbox",ids:folderIds},"42"),{status:409});
    await assert.rejects(svc.removeMany("S2",{folder:"inbox",ids:[sent.id]},"42"),{status:409});
    await assert.rejects(svc.removeMany("S2",{folder:"inbox",all:true,ids:[items[0].id]},"42"),{status:409});
    assert.equal(batches,0);

    const deleted=await svc.removeMany("S2",{folder:"inbox",all:true,ids:folderIds},"42");
    assert.deepEqual(deleted,{ok:true,ids:folderIds,unread:0,server:"Papierkorb"});
    assert.equal(batches,1);
    assert.equal(imap.server.moveCalls,1);
    assert.deepEqual(imap.server.moved.map(m=>m.uid),[1,2,3]);
    assert.equal((await svc.list("S2")).folderIds.length,0);
    assert.equal(protocol.length,1);
    const sentDeletion=await svc.removeMany("S2",{folder:"sent",ids:[sent.id]},"42");
    assert.equal(sentDeletion.server,null);
    assert.equal(imap.server.moveCalls,1);
    assert.equal((await svc.list("S2",{folder:"sent"})).folderIds.length,0);
  }finally{svc.stop();}
});

test("batch endpoint enforces mailbox authorization before passing the folder and user to the service",async(t)=>{
  const app=express(),calls=[];
  app.use((req,_res,next)=>{
    req.user={id:42,role:"S2",roles:["S2"]};
    next();
  });
  const service={reload:async()=>{},mailboxIds:()=>["S2","S3"],
    removeMany:async(...args)=>{calls.push(args);return {ok:true};}};
  app.use("/api/mailbox",createMailboxRoutes({service}));
  const server=await new Promise(resolve=>{const listening=app.listen(0,"127.0.0.1",()=>resolve(listening));});
  t.after(()=>server.close());
  const body={folder:"sent",ids:[randomUUID()],all:true};
  const request=role=>fetch(`http://127.0.0.1:${server.address().port}/api/mailbox/${role}/messages/delete`,{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),
  });
  assert.equal((await request("S3")).status,403);
  assert.equal((await request("S2")).status,200);
  assert.deepEqual(calls,[["S2",body,"42"]]);
});
 
test("Große eingebettete Mailbilder bleiben vollständig außerhalb des Core-Mailtexts", async () => {
  const store=memoryStore();
  const {svc,imap,sent}=setup({store});
  await svc.saveConfig({mailboxes:{S2}});
  const image="data:image/png;base64,"+Buffer.alloc(400_000,65).toString("base64");
  const html='<p>Vorher</p><img src="'+image+'"><p>Nachher</p>';
  imap.add(Buffer.from(["From: lst@ff.at","To: s2@stab.at","Message-ID: <large-image@ff.at>","Subject: Bild",
    "Content-Type: text/html; charset=utf-8","Content-Transfer-Encoding: base64","",Buffer.from(html).toString("base64")].join("\r\n")));
  assert.equal((await svc.poll("S2")).new,1);
  const incoming=(await svc.list("S2")).items[0];
  const check=async id=>{
    const body=await store.readBody("S2",id);
    assert.equal(body.hasInlineImages,true);
    assert.doesNotMatch(body.html,/data:image|QUFBQUFB/);
    assert.match(body.html,/Nachher/);
    assert.match((await store.readAttachment("S2",id,2147483647)).toString(),/Nachher/);
    assert.ok((await store.readAttachment("S2",id,2147483647)).toString().includes(image));
    if(body.out)assert.doesNotMatch(body.out.html,/data:image/);
  };
  await check(incoming.id);
  await svc.send("S2",{to:"a@b.at",subject:"Bild",html});
  const outgoing=(await svc.list("S2",{folder:"sent"})).items[0];
  await check(outgoing.id);
  assert.ok(sent[0].html.includes(image));
});
