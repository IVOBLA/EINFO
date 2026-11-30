// server/services/mailboxService.js
//
// E-Mail-Postfächer je Stabsstelle (Rolle):
//   - Konfiguration in conf/mailboxes.json (je Postfach eigener IMAP- und SMTP-Server, im Adminpanel)
//   - Abruf per IMAP im Hintergrund (Nachrichten bleiben am Mailserver, werden NICHT als gelesen markiert)
//   - lokale Ablage: mailbox/<Rolle>/index.json (+ msg/<id>.json), Anhänge in mailbox-files/<Rolle>/<id>/
//     (mailbox-files ist von der automatischen Sicherung ausgenommen – die Mails liegen am Mailserver)
//   - Versand per SMTP (eigenes Konto je Postfach), Kopie in "Gesendet" (lokal + IMAP, wenn möglich)
//   - Protokoll: "Ins Protokoll" beim Empfang/Senden legt einen Eintrag ein/aus an. Kommt eine Antwort auf eine
//     protokollierte GESENDETE Mail (In-Reply-To/References), wird automatisch ein Eintrag "ein" angelegt,
//     mit ZU = Nummer des Sende-Eintrags und dem Infotyp der gesendeten Mail.
//
// Protokolleinträge werden über die normale Protokoll-API angelegt (gleiche Prüfungen, Nummernvergabe,
// Folgeschritte wie bei der Eingabe von Hand):
//   - auf Knopfdruck im Namen des angemeldeten Benutzers (seine Sitzung wird weitergereicht)
//   - automatisch für Antworten mit einem internen Benutzer "E-Mail (automatisch)" in der Rolle des Postfachs
//     (nur über 127.0.0.1 mit einem zufälligen, nur im Speicher gehaltenen Schlüssel).

import crypto from "crypto";
import fs from "fs";
import fsp from "fs/promises";
import path from "path";

export const ROLE_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;
const MAX_MESSAGES = 2000;            // je Postfach (Eingang + Gesendet), ältere werden lokal entfernt
const INITIAL_IMPORT = 30;            // beim ersten Abruf: die letzten N Nachrichten übernehmen
const MAX_INFO_CHARS = 8000;          // Text im Protokolleintrag
const INFOTYPES = new Set(["Information", "Auftrag", "Lagemeldung"]);
export const INTERNAL_HEADER = "x-einfo-internal-mail";
const INTERNAL_ROLE_HEADER = "x-einfo-internal-role";

const str = (v, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const int = (v, min, max, dflt) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt; };
const bool = (v, dflt) => (typeof v === "boolean" ? v : dflt);

// ------------------------------------------------------------------ Konfiguration --
export const DEFAULT_MAILBOX_CONFIG = Object.freeze({ version: 1, pollSeconds: 60, mailboxes: {} });

function sanitizeServer(src, kind, prev = {}) {
  const s = src && typeof src === "object" ? src : {};
  const p = prev && typeof prev === "object" ? prev : {};
  const port = int(s.port, 1, 65535, kind === "imap" ? 993 : 587);
  const out = {
    host: str(s.host, 200),
    port,
    secure: bool(s.secure, kind === "imap" ? port === 993 : port === 465),
    user: str(s.user, 200),
    // Passwort: leer = bisheriges behalten (das Adminpanel bekommt es nie zurück)
    pass: typeof s.pass === "string" && s.pass !== "" ? s.pass.slice(0, 300) : (typeof p.pass === "string" ? p.pass : ""),
    rejectUnauthorized: s.rejectUnauthorized !== false,
  };
  if (kind === "imap") {
    out.mailbox = str(s.mailbox, 100) || "INBOX";
    out.sentMailbox = str(s.sentMailbox, 100); // leer = automatisch (\Sent), sonst fester Ordnername
  } else {
    out.starttls = bool(s.starttls, !out.secure);
  }
  return out;
}

export function sanitizeMailboxConfig(input, prev = DEFAULT_MAILBOX_CONFIG) {
  const src = input && typeof input === "object" ? input : {};
  const prevBoxes = prev?.mailboxes || {};
  const mailboxes = {};
  for (const [rawId, mb] of Object.entries(src.mailboxes && typeof src.mailboxes === "object" ? src.mailboxes : {})) {
    const roleId = String(rawId).trim();
    if (!ROLE_KEY_RE.test(roleId) || !mb || typeof mb !== "object") continue;
    const old = prevBoxes[roleId] || {};
    mailboxes[roleId] = {
      enabled: mb.enabled !== false,
      address: str(mb.address, 200),
      displayName: str(mb.displayName, 120),
      imap: sanitizeServer(mb.imap, "imap", old.imap),
      smtp: sanitizeServer(mb.smtp, "smtp", old.smtp),
    };
  }
  return { version: 1, pollSeconds: int(src.pollSeconds, 20, 3600, DEFAULT_MAILBOX_CONFIG.pollSeconds), mailboxes };
}

/** Für das Adminpanel: Passwörter nie herausgeben, nur ob eines gesetzt ist */
export function publicMailboxConfig(cfg) {
  const mailboxes = {};
  for (const [id, mb] of Object.entries(cfg.mailboxes || {})) {
    mailboxes[id] = {
      ...mb,
      imap: { ...mb.imap, pass: "", hasPass: !!mb.imap?.pass },
      smtp: { ...mb.smtp, pass: "", hasPass: !!mb.smtp?.pass },
    };
  }
  return { ...cfg, mailboxes };
}

const imapReady = (mb) => !!(mb?.enabled && mb.imap?.host && mb.imap?.user && mb.imap?.pass);
const smtpReady = (mb) => !!(mb?.enabled && mb.smtp?.host && mb.address);

// ------------------------------------------------------------------ Hilfen --
function addrList(v) {
  const list = Array.isArray(v?.value) ? v.value : Array.isArray(v) ? v : [];
  return list.map((a) => ({ name: str(a?.name, 200), address: str(a?.address, 200).toLowerCase() })).filter((a) => a.address);
}
const fmtAddr = (a) => (a?.name ? `${a.name} <${a.address}>` : a?.address || "");
const normId = (v) => (typeof v === "string" ? v.trim().replace(/^<|>$/g, "").toLowerCase() : "");
function splitRefs(v) {
  if (!v) return [];
  const arr = Array.isArray(v) ? v : String(v).split(/\s+/);
  return arr.map(normId).filter(Boolean);
}
/** Empfänger-Eingabe "a@b.at, Name <c@d.at>; e@f.at" -> Liste (nur syntaktisch gültige Adressen) */
export function parseRecipients(input) {
  const out = [];
  for (const part of String(input || "").split(/[,;\n]+/)) {
    const m = part.match(/^\s*(?:"?([^"<]*)"?\s*)?<\s*([^<>\s]+@[^<>\s]+\.[^<>\s]+)\s*>\s*$/) || part.match(/^\s*()([^<>\s,;]+@[^<>\s,;]+\.[^<>\s,;]+)\s*$/);
    if (m) out.push({ name: str(m[1], 200), address: m[2].toLowerCase() });
  }
  return out;
}
function localDatumZeit(date) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return { datum: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, zeit: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}
const safeFile = (name) => String(name || "anhang").replace(/[\\/\0<>:"|?*\x00-\x1f]+/g, "_").slice(0, 120) || "anhang";

async function writeJsonAtomic(file, data, mode) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${crypto.randomBytes(3).toString("hex")}`;
  await fsp.writeFile(tmp, JSON.stringify(data, null, 1), mode ? { mode } : undefined);
  await fsp.rename(tmp, file);
}
async function readJson(file, dflt) {
  try { return JSON.parse(await fsp.readFile(file, "utf8")); } catch { return dflt; }
}

/** Text für den Protokolleintrag */
export function protocolInformation(msg, text, dir) {
  const head = dir === "aus"
    ? `E-Mail an ${(msg.to || []).map(fmtAddr).join(", ")}${msg.cc?.length ? ` (Cc: ${msg.cc.map(fmtAddr).join(", ")})` : ""}`
    : `E-Mail von ${fmtAddr(msg.from)}`;
  let body = String(text || "").replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  const att = (msg.attachments || []).map((a) => a.filename).filter(Boolean);
  let info = `${head}\nBetreff: ${msg.subject || "(kein Betreff)"}\n\n${body}`;
  if (att.length) info += `\n\nAnhänge: ${att.join(", ")}`;
  if (info.length > MAX_INFO_CHARS) info = `${info.slice(0, MAX_INFO_CHARS - 60)}\n\n[… gekürzt – vollständiger Text im Postfach]`;
  return info;
}

/** Protokoll-Eintrag (gleiche Felder wie bei der Eingabe von Hand) */
export function buildProtocolPayload({ msg, text, dir, roleId, infoTyp, zu = "" }) {
  const { datum, zeit } = localDatumZeit(msg.date ? new Date(msg.date) : new Date());
  const isOut = dir === "aus";
  const recipients = (msg.to || []).map(fmtAddr).join(", ");
  return {
    datum, zeit,
    infoTyp: INFOTYPES.has(infoTyp) ? infoTyp : "Information",
    uebermittlungsart: { kanalNr: "E-Mail", ein: !isOut, aus: isOut },
    anvon: isOut ? `An: ${recipients}` : `Von: ${fmtAddr(msg.from)}`,
    information: protocolInformation(msg, text, dir),
    rueckmeldung1: "",
    ergehtAn: isOut ? [] : [roleId],
    ergehtAnText: isOut ? recipients.slice(0, 300) : "",
    zu: zu ? String(zu) : "",
    prioritaet: false,
    massnahmen: Array.from({ length: 5 }, () => ({ massnahme: "", verantwortlich: "", done: false })),
    meta: { createdVia: "mail", mailbox: roleId, mailMessageId: msg.messageId || null },
  };
}

// ------------------------------------------------------------------ Dienst --
export function createMailboxService({
  dataDir,
  sendMail,                       // (options) -> { messageId, raw }
  parseMail,                      // (Buffer) -> mailparser-ähnliches Objekt
  imapFactory,                    // (options) -> ImapFlow-kompatibler Client
  protocolBaseUrl,                // z. B. http://127.0.0.1:4000
  fetchFn = fetch,
  emit = () => {},
  logger = console,
}) {
  const CONF_FILE = path.join(dataDir, "conf", "mailboxes.json");
  const BASE = path.join(dataDir, "mailbox");
  const FILES = path.join(dataDir, "mailbox-files");
  const internalToken = crypto.randomBytes(32).toString("hex");
  let config = sanitizeMailboxConfig(DEFAULT_MAILBOX_CONFIG);
  const status = {};       // roleId -> { lastPollAt, lastError, lastNew, polling }
  const locks = new Map(); // roleId -> Promise (je Postfach nacheinander)
  let timer = null;

  const withLock = (roleId, fn) => {
    const prev = locks.get(roleId) || Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    locks.set(roleId, next.catch(() => {}));
    return next;
  };
  const dirOf = (roleId) => { if (!ROLE_KEY_RE.test(roleId)) throw Object.assign(new Error("Ungültiges Postfach"), { status: 400 }); return path.join(BASE, roleId); };
  const indexFile = (roleId) => path.join(dirOf(roleId), "index.json");
  const msgFile = (roleId, id) => path.join(dirOf(roleId), "msg", `${id}.json`);
  const attDir = (roleId, id) => path.join(FILES, roleId, id);
  const readIndex = (roleId) => readJson(indexFile(roleId), { uidValidity: null, lastUid: 0, messages: [] });

  async function loadConfig() {
    config = sanitizeMailboxConfig(await readJson(CONF_FILE, DEFAULT_MAILBOX_CONFIG));
    return config;
  }
  async function saveConfig(input) {
    const next = sanitizeMailboxConfig(input, config);
    await writeJsonAtomic(CONF_FILE, next, 0o600);
    config = next;
    restartTimer();
    return config;
  }
  const getConfig = () => config;
  const mailboxIds = () => Object.keys(config.mailboxes).filter((id) => config.mailboxes[id].enabled);

  // ---- Ablage ------------------------------------------------------------------
  async function storeMessage(roleId, idx, meta, body, attachments = []) {
    const id = crypto.randomUUID();
    const files = [];
    if (attachments.length) {
      const dir = attDir(roleId, id);
      await fsp.mkdir(dir, { recursive: true });
      for (let i = 0; i < attachments.length; i++) {
        const a = attachments[i];
        if (!a?.content) continue;
        const filename = safeFile(a.filename || `anhang-${i + 1}`);
        await fsp.writeFile(path.join(dir, String(i)), a.content);
        files.push({ n: i, filename, size: a.size || a.content.length || 0, contentType: str(a.contentType, 100) || "application/octet-stream" });
      }
    }
    const entry = { id, ...meta, attachments: files, seen: meta.folder === "sent" };
    await writeJsonAtomic(msgFile(roleId, id), { text: body.text || "", html: body.html ? String(body.html).slice(0, 500_000) : "" });
    idx.messages.push(entry);
    return entry;
  }

  async function prune(roleId, idx) {
    if (idx.messages.length <= MAX_MESSAGES) return;
    idx.messages.sort((a, b) => (a.date || "").localeCompare(b.date || ""));
    const drop = idx.messages.splice(0, idx.messages.length - MAX_MESSAGES);
    for (const m of drop) {
      await fsp.rm(msgFile(roleId, m.id), { force: true }).catch(() => {});
      await fsp.rm(attDir(roleId, m.id), { recursive: true, force: true }).catch(() => {});
    }
  }

  // ---- Protokoll ---------------------------------------------------------------
  /** POST /api/protocol über 127.0.0.1 – im Namen des Benutzers (cookie) oder intern (Rolle des Postfachs) */
  async function createProtocol(payload, { cookie = null, internalRole = null, clientRequestId, confirmDuplicate = false } = {}) {
    const headers = { "Content-Type": "application/json" };
    if (cookie) headers.cookie = cookie;
    if (internalRole) { headers[INTERNAL_HEADER] = internalToken; headers[INTERNAL_ROLE_HEADER] = internalRole; }
    const res = await fetchFn(`${protocolBaseUrl}/api/protocol`, {
      method: "POST", headers,
      body: JSON.stringify({ ...payload, clientRequestId, ...(confirmDuplicate ? { confirmDuplicate: true } : {}) }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok) {
      throw Object.assign(new Error(data?.error || `Protokoll: Fehler ${res.status}`), { status: res.status, data });
    }
    return data; // { nr, id, zu }
  }

  /** Interner Benutzer für automatische Einträge (nur 127.0.0.1 + gültiger Schlüssel) */
  function internalUser(req) {
    const tok = req?.headers?.[INTERNAL_HEADER];
    if (typeof tok !== "string" || tok.length !== internalToken.length) return null;
    if (!crypto.timingSafeEqual(Buffer.from(tok), Buffer.from(internalToken))) return null;
    const remote = req?.socket?.remoteAddress || "";
    if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(remote)) return null;
    const role = String(req.headers[INTERNAL_ROLE_HEADER] || "");
    if (!ROLE_KEY_RE.test(role) || !config.mailboxes[role]) return null;
    return { id: `system-mail-${role}`, username: "system-mail", displayName: "E-Mail (automatisch)", role, roles: [role] };
  }

  /** Antwort auf eine protokollierte, gesendete Mail? -> Eintrag automatisch anlegen */
  async function autoProtocolReply(roleId, idx, entry, text) {
    const refs = new Set([...(entry.inReplyTo ? [entry.inReplyTo] : []), ...(entry.references || [])]);
    if (!refs.size) return;
    const original = idx.messages
      .filter((m) => m.folder === "sent" && m.protocolNr && refs.has(m.messageId))
      .sort((a, b) => (b.date || "").localeCompare(a.date || ""))[0];
    if (!original) return;
    try {
      const payload = buildProtocolPayload({ msg: entry, text, dir: "ein", roleId, infoTyp: original.protocolInfoTyp, zu: original.protocolNr });
      const r = await createProtocol(payload, { internalRole: roleId, clientRequestId: `mail-${entry.id}`, confirmDuplicate: true });
      Object.assign(entry, { protocolNr: r.nr, protocolInfoTyp: payload.infoTyp, protocolAuto: true, protocolZu: String(original.protocolNr), protocolError: null });
    } catch (e) {
      entry.protocolError = `Automatischer Protokolleintrag fehlgeschlagen: ${e.message}`;
      logger.warn?.(`[mailbox] ${roleId}: ${entry.protocolError}`);
    }
  }

  // ---- Abruf (IMAP) --------------------------------------------------------------
  function imapClient(mb) {
    return imapFactory({
      host: mb.imap.host, port: mb.imap.port, secure: mb.imap.secure,
      auth: { user: mb.imap.user, pass: mb.imap.pass },
      tls: { rejectUnauthorized: mb.imap.rejectUnauthorized !== false },
      logger: false, emitLogs: false,
    });
  }

  async function poll(roleId) {
    const mb = config.mailboxes[roleId];
    if (!imapReady(mb)) return { new: 0 };
    return withLock(roleId, async () => {
      const st = (status[roleId] ||= {});
      st.polling = true;
      let added = 0;
      const client = imapClient(mb);
      try {
        await client.connect();
        const lock = await client.getMailboxLock(mb.imap.mailbox || "INBOX");
        try {
          const idx = await readIndex(roleId);
          const box = client.mailbox || {};
          const uidNext = Number(box.uidNext) || 1;
          if (String(idx.uidValidity) !== String(box.uidValidity)) {
            // erstes Mal (oder Postfach neu angelegt): nur die letzten Nachrichten übernehmen
            idx.uidValidity = String(box.uidValidity);
            idx.lastUid = Math.max(0, uidNext - 1 - INITIAL_IMPORT);
          }
          if (uidNext > idx.lastUid + 1) {
            const known = new Set(idx.messages.filter((m) => m.folder === "inbox").map((m) => m.messageId).filter(Boolean));
            for await (const raw of client.fetch(`${idx.lastUid + 1}:*`, { uid: true, source: true }, { uid: true })) {
              if (!raw?.uid || raw.uid <= idx.lastUid) continue; // "n:*" liefert sonst die letzte Nachricht erneut
              idx.lastUid = raw.uid;
              let p;
              try { p = await parseMail(raw.source); } catch (e) { logger.warn?.(`[mailbox] ${roleId}: Nachricht ${raw.uid} unlesbar: ${e.message}`); continue; }
              const messageId = normId(p.messageId) || `uid-${idx.uidValidity}-${raw.uid}@local`;
              if (known.has(messageId)) continue;
              known.add(messageId);
              const meta = {
                folder: "inbox", uid: raw.uid, messageId,
                inReplyTo: normId(p.inReplyTo) || null, references: splitRefs(p.references),
                from: addrList(p.from)[0] || { name: "", address: "" }, to: addrList(p.to), cc: addrList(p.cc),
                subject: str(p.subject, 500), date: (p.date instanceof Date && !Number.isNaN(p.date.getTime()) ? p.date : new Date()).toISOString(),
                snippet: str(String(p.text || "").replace(/\s+/g, " "), 160),
              };
              const entry = await storeMessage(roleId, idx, meta, { text: p.text || "", html: p.html || "" }, p.attachments || []);
              await autoProtocolReply(roleId, idx, entry, p.text || "");
              added += 1;
            }
          }
          await prune(roleId, idx);
          await writeJsonAtomic(indexFile(roleId), idx);
        } finally {
          lock.release();
        }
        st.lastError = null;
      } catch (e) {
        st.lastError = e?.message || String(e);
        logger.warn?.(`[mailbox] ${roleId}: Abruf fehlgeschlagen: ${st.lastError}`);
      } finally {
        st.polling = false;
        st.lastPollAt = new Date().toISOString();
        st.lastNew = added;
        try { await client.logout(); } catch { /* weg */ }
      }
      if (added) emit("mailbox:changed", { role: roleId, added });
      return { new: added, error: st.lastError };
    });
  }

  async function pollAll() {
    for (const id of mailboxIds()) await poll(id).catch(() => {});
  }
  function restartTimer() {
    if (timer) clearInterval(timer);
    timer = null;
    if (!mailboxIds().some((id) => imapReady(config.mailboxes[id]))) return;
    timer = setInterval(() => { pollAll().catch(() => {}); }, config.pollSeconds * 1000);
    timer.unref?.();
  }
  async function start() {
    await loadConfig();
    restartTimer();
    setTimeout(() => { pollAll().catch(() => {}); }, 5000).unref?.();
  }
  function stop() { if (timer) clearInterval(timer); timer = null; }

  // ---- Lesen ----------------------------------------------------------------------
  async function list(roleId, { folder = "inbox", limit = 200 } = {}) {
    const idx = await readIndex(roleId);
    const items = idx.messages
      .filter((m) => m.folder === folder)
      .sort((a, b) => (b.date || "").localeCompare(a.date || ""))
      .slice(0, Math.max(1, Math.min(1000, limit)));
    const unread = idx.messages.filter((m) => m.folder === "inbox" && !m.seen).length;
    return { items, unread };
  }
  async function get(roleId, id, { markSeen = true } = {}) {
    return withLock(roleId, async () => {
      const idx = await readIndex(roleId);
      const m = idx.messages.find((x) => x.id === id);
      if (!m) throw Object.assign(new Error("Nachricht nicht gefunden"), { status: 404 });
      if (markSeen && !m.seen) { m.seen = true; await writeJsonAtomic(indexFile(roleId), idx); }
      const body = await readJson(msgFile(roleId, id), { text: "", html: "" });
      return { ...m, text: body.text, hasHtml: !!body.html };
    });
  }
  async function attachment(roleId, id, n) {
    const idx = await readIndex(roleId);
    const m = idx.messages.find((x) => x.id === id);
    const a = m?.attachments?.find((x) => x.n === Number(n));
    if (!a) throw Object.assign(new Error("Anhang nicht gefunden"), { status: 404 });
    const file = path.join(attDir(roleId, id), String(a.n));
    if (!fs.existsSync(file)) throw Object.assign(new Error("Anhang nicht mehr vorhanden"), { status: 404 });
    return { file, ...a };
  }

  // ---- Senden -----------------------------------------------------------------------
  async function appendToSent(mb, raw) {
    const client = imapClient(mb);
    try {
      await client.connect();
      let folder = mb.imap.sentMailbox;
      if (!folder) {
        const boxes = await client.list();
        folder = boxes.find((b) => b.specialUse === "\\Sent")?.path || boxes.find((b) => /^(sent|gesendet)/i.test(b.name || ""))?.path;
      }
      if (folder) await client.append(folder, raw, ["\\Seen"]);
    } catch (e) {
      logger.warn?.(`[mailbox] Kopie in "Gesendet" am Mailserver nicht möglich: ${e.message}`);
    } finally {
      try { await client.logout(); } catch { /* weg */ }
    }
  }

  /**
   * Senden. protocol = { infoTyp } -> danach Protokolleintrag "aus" (im Namen des Benutzers, cookie).
   * replyTo = lokale ID der beantworteten Nachricht (In-Reply-To/References; ZU = deren Protokollnummer).
   */
  async function send(roleId, { to, cc, subject, text, replyTo, protocol }, { cookie, user } = {}) {
    const mb = config.mailboxes[roleId];
    if (!smtpReady(mb)) throw Object.assign(new Error("Postfach ist zum Senden nicht eingerichtet"), { status: 409 });
    const toList = parseRecipients(to);
    const ccList = parseRecipients(cc);
    if (!toList.length) throw Object.assign(new Error("Bitte mindestens einen gültigen Empfänger angeben"), { status: 400 });
    const subj = str(subject, 500);
    const body = String(text || "").slice(0, 200_000);
    if (!subj && !body.trim()) throw Object.assign(new Error("Betreff oder Text fehlt"), { status: 400 });

    let orig = null;
    if (replyTo) orig = (await readIndex(roleId)).messages.find((m) => m.id === replyTo) || null;
    const headers = {};
    if (orig?.messageId && !orig.messageId.endsWith("@local")) {
      const refs = [...(orig.references || []), orig.messageId].slice(-20);
      headers["In-Reply-To"] = `<${orig.messageId}>`;
      headers.References = refs.map((r) => `<${r}>`).join(" ");
    }

    const result = await sendMail({
      config: {
        host: mb.smtp.host, port: mb.smtp.port, secure: mb.smtp.secure, starttls: mb.smtp.starttls,
        // SMTP-Benutzer leer -> Zugangsdaten des IMAP-Kontos (bei den meisten Anbietern dasselbe Konto)
        user: mb.smtp.user || mb.imap.user, pass: mb.smtp.user ? mb.smtp.pass : mb.imap.pass,
        rejectUnauthorized: mb.smtp.rejectUnauthorized,
        from: { name: mb.displayName || "", address: mb.address },
      },
      to: toList, cc: ccList, subject: subj, text: body, headers,
    });

    const entry = await withLock(roleId, async () => {
      const idx = await readIndex(roleId);
      const e = await storeMessage(roleId, idx, {
        folder: "sent", messageId: normId(result.messageId), inReplyTo: orig?.messageId || null,
        references: orig ? [...(orig.references || []), orig.messageId] : [],
        from: { name: mb.displayName || "", address: mb.address }, to: toList, cc: ccList,
        subject: subj, date: new Date().toISOString(), snippet: str(body.replace(/\s+/g, " "), 160),
        sentBy: user?.displayName || user?.username || "",
      }, { text: body });
      await prune(roleId, idx);
      await writeJsonAtomic(indexFile(roleId), idx);
      return e;
    });
    if (result.raw && imapReady(mb)) appendToSent(mb, result.raw).catch(() => {});
    emit("mailbox:changed", { role: roleId });

    let protocolResult = null;
    if (protocol) {
      try {
        protocolResult = await logToProtocol(roleId, entry.id, { infoTyp: protocol.infoTyp, zu: orig?.protocolNr || "" }, { cookie });
      } catch (e) {
        // Mail ist versendet – Protokoll kann im Ordner "Gesendet" nachgeholt werden
        protocolResult = { ok: false, error: e.message, status: e.status, data: e.data };
      }
    }
    return { message: entry, protocol: protocolResult };
  }

  // ---- Ins Protokoll (Knopf) ----------------------------------------------------------
  async function logToProtocol(roleId, id, { infoTyp, zu = "", confirmDuplicate = false } = {}, { cookie } = {}) {
    return withLock(roleId, async () => {
      const idx = await readIndex(roleId);
      const m = idx.messages.find((x) => x.id === id);
      if (!m) throw Object.assign(new Error("Nachricht nicht gefunden"), { status: 404 });
      if (m.protocolNr) return { ok: true, nr: m.protocolNr, existing: true };
      const body = await readJson(msgFile(roleId, id), { text: "" });
      const dir = m.folder === "sent" ? "aus" : "ein";
      let zuNr = zu;
      if (!zuNr && m.folder === "inbox" && m.inReplyTo) {
        zuNr = idx.messages.find((x) => x.messageId === m.inReplyTo && x.protocolNr)?.protocolNr || "";
      }
      const payload = buildProtocolPayload({ msg: m, text: body.text, dir, roleId, infoTyp, zu: zuNr });
      const r = await createProtocol(payload, { cookie, clientRequestId: `mail-${m.id}`, confirmDuplicate });
      Object.assign(m, { protocolNr: r.nr, protocolInfoTyp: payload.infoTyp, protocolAuto: false, protocolZu: zuNr ? String(zuNr) : "", protocolError: null });
      await writeJsonAtomic(indexFile(roleId), idx);
      emit("mailbox:changed", { role: roleId });
      return { ok: true, nr: r.nr, zu: zuNr };
    });
  }

  /** Initialsetup: Protokoll beginnt neu -> Verknüpfungen lösen (Mails bleiben erhalten) */
  async function clearProtocolLinks() {
    let ids = [];
    try { ids = (await fsp.readdir(BASE, { withFileTypes: true })).filter((d) => d.isDirectory() && ROLE_KEY_RE.test(d.name)).map((d) => d.name); }
    catch { return; }
    for (const roleId of ids) {
      await withLock(roleId, async () => {
        const idx = await readIndex(roleId);
        let changed = false;
        for (const m of idx.messages) {
          for (const k of ["protocolNr", "protocolInfoTyp", "protocolAuto", "protocolZu", "protocolError"]) {
            if (k in m) { delete m[k]; changed = true; }
          }
        }
        if (changed) await writeJsonAtomic(indexFile(roleId), idx);
      });
    }
    emit("mailbox:changed", { role: null });
  }

  // ---- Status / Test ------------------------------------------------------------------------
  function getStatus() {
    const out = {};
    for (const [id, mb] of Object.entries(config.mailboxes)) {
      out[id] = { enabled: mb.enabled, imapReady: imapReady(mb), smtpReady: smtpReady(mb), ...(status[id] || {}) };
    }
    return out;
  }
  async function testImap(roleId) {
    const mb = config.mailboxes[roleId];
    if (!mb?.imap?.host || !mb.imap.user || !mb.imap.pass) throw Object.assign(new Error("IMAP-Einstellungen unvollständig"), { status: 400 });
    const client = imapClient({ ...mb, enabled: true });
    try {
      await client.connect();
      const st = await client.status(mb.imap.mailbox || "INBOX", { messages: true, unseen: true });
      return { ok: true, messages: st?.messages ?? null, unseen: st?.unseen ?? null };
    } finally {
      try { await client.logout(); } catch { /* weg */ }
    }
  }

  return {
    loadConfig, saveConfig, getConfig, start, stop, poll, pollAll,
    list, get, attachment, send, logToProtocol, getStatus, testImap, internalUser, clearProtocolLinks,
    mailboxIds, smtpReady: (id) => smtpReady(config.mailboxes[id]),
  };
}
