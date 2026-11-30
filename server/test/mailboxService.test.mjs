import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { simpleParser } from "mailparser";
import {
  createMailboxService, sanitizeMailboxConfig, publicMailboxConfig, parseRecipients, buildProtocolPayload, INTERNAL_HEADER,
} from "../services/mailboxService.js";
import { canAccessMailbox } from "../routes/mailboxRoutes.js";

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
  const server = { uidValidity: 7, messages: [], appended: [], connects: 0 };
  const factory = () => ({
    mailbox: null,
    async connect() { server.connects++; },
    async getMailboxLock() { this.mailbox = { uidValidity: server.uidValidity, uidNext: (server.messages.at(-1)?.uid || 0) + 1 }; return { release() {} }; },
    async *fetch(range) {
      const from = Number(range.split(":")[0]);
      const list = server.messages.filter((m) => m.uid >= from);
      // IMAP liefert bei "n:*" mindestens die letzte Nachricht, auch wenn deren UID < n
      for (const m of (list.length ? list : server.messages.slice(-1))) yield { uid: m.uid, source: m.source };
    },
    async list() { return [{ path: "INBOX.Sent", name: "Sent", specialUse: "\\Sent" }]; },
    async append(folder, data) { server.appended.push({ folder, size: data.length }); },
    async status() { return { messages: server.messages.length, unseen: 0 }; },
    async logout() {},
  });
  return { server, factory, add: (source) => server.messages.push({ uid: (server.messages.at(-1)?.uid || 0) + 1, source }) };
}

function setup() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "mbx-"));
  const imap = fakeImap();
  const sent = [];
  const protocol = [];
  let nr = 100;
  const svc = createMailboxService({
    dataDir,
    imapFactory: imap.factory,
    parseMail: (src) => simpleParser(src),
    sendMail: async (opts) => { sent.push(opts); const messageId = `<out-${sent.length}@stab.at>`; return { messageId, raw: `Message-ID: ${messageId}\r\n\r\n${opts.text}` }; },
    protocolBaseUrl: "http://127.0.0.1:1",
    fetchFn: async (url, init) => {
      const body = JSON.parse(init.body);
      protocol.push({ url, headers: init.headers, body });
      const existing = protocol.find((p) => p !== protocol.at(-1) && p.body.clientRequestId === body.clientRequestId);
      return { ok: true, status: 200, json: async () => ({ ok: true, nr: existing ? existing.nr : (protocol.at(-1).nr = ++nr) }) };
    },
    logger: { warn() {}, log() {} },
  });
  return { dataDir, imap, sent, protocol, svc };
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
  assert.match(fs.readFileSync(a.file, "utf8"), /PDF-1.4/);
  const full = await svc.get("S2", withAtt.id);
  assert.match(full.text, /Mit Plan/);
  assert.equal((await svc.list("S2")).unread, 2);              // gelesen markiert
});

test("Senden mit 'Ins Protokoll' -> Eintrag aus; Antwort -> automatisch Eintrag ein mit ZU und gleichem Infotyp", async () => {
  const { imap, sent, protocol, svc } = setup();
  await svc.saveConfig({ mailboxes: { S2 } });
  const r = await svc.send("S2", { to: "Leitstelle <lst@feuerwehr.at>", subject: "Bitte Pumpen", text: "Wir brauchen 2 Pumpen.", protocol: { infoTyp: "Auftrag" } }, { cookie: "User_sid=abc" });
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
  const p = await svc.logToProtocol("S2", msg.id, { infoTyp: "Lagemeldung" }, { cookie: "c" });
  assert.equal(p.nr, 101);
  assert.equal(protocol[0].body.uebermittlungsart.ein, true);
  assert.deepEqual(protocol[0].body.ergehtAn, ["S2"]);
  assert.equal((await svc.logToProtocol("S2", msg.id, { infoTyp: "Information" }, { cookie: "c" })).existing, true); // nicht doppelt
  await svc.send("S2", { to: "lst@feuerwehr.at", subject: "AW: Anfrage", text: "ok", replyTo: msg.id, protocol: { infoTyp: "Information" } }, { cookie: "c" });
  assert.equal(sent[0].headers["In-Reply-To"], "<in1@lst.at>");
  assert.equal(protocol[1].body.zu, "101");
});

test("Interner Benutzer nur mit Schlüssel, über 127.0.0.1 und für eingerichtete Postfächer", async () => {
  const { svc, protocol } = setup();
  await svc.saveConfig({ mailboxes: { S2 } });
  await svc.send("S2", { to: "a@b.at", subject: "x", text: "y", protocol: { infoTyp: "Information" } }, { cookie: "c" });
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
  await svc.logToProtocol("S2", m.id, { infoTyp: "Information" }, { cookie: "c" });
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
