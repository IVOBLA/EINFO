// server/services/mailboxService.js
//
// E-Mail-Postfächer je Stabsstelle (Rolle):
//   - Konfiguration in Config (je Postfach eigener IMAP- und SMTP-Server, im Adminpanel)
//   - Abruf per IMAP im Hintergrund (Nachrichten bleiben am Mailserver, werden NICHT als gelesen markiert)
//   - Nachrichten, Abrufstatus und Anhänge transaktional in Config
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
import sanitizeHtml from "sanitize-html";
import { convert as htmlToText } from "html-to-text";
import fsp from "fs/promises";
import path from "path";
import {createConfigMailboxStore} from "./configMailboxStore.mjs";

export const ROLE_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;
export const MAX_SEND_ATTACHMENT_BYTES = 15 * 1024 * 1024;
export const MAX_SEND_ATTACHMENTS = 10;
const MAX_MESSAGES = 2000;            // je Postfach (Eingang + Gesendet), ältere werden lokal entfernt
const INITIAL_IMPORT = 30;            // beim ersten Abruf: die letzten N Nachrichten übernehmen
const MAX_INFO_CHARS = 8000;          // Text im Protokolleintrag
const MAX_FETCH_BYTES = 25 * 1024 * 1024; // größere Mails nicht vollständig laden (Speicher) – nur Kopfdaten
const INFOTYPES = new Set(["Information", "Auftrag", "Lagemeldung"]);
export const INTERNAL_HEADER = "x-einfo-internal-mail";
const INTERNAL_ROLE_HEADER = "x-einfo-internal-role";

const str = (v, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const int = (v, min, max, dflt) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt; };
const bool = (v, dflt) => (typeof v === "boolean" ? v : dflt);

// ------------------------------------------------------------------ HTML --
// Mails werden als HTML geschrieben (Editor) und empfangen. Angezeigt und versendet wird nur bereinigtes HTML:
// keine Skripte, Formulare, Ereignis-Attribute, externen Bilder (Tracking) oder eingebetteten Inhalte.
const HTML_OPTIONS = {
  allowedTags: ["p", "br", "div", "span", "b", "strong", "i", "em", "u", "s", "strike", "sub", "sup", "blockquote",
    "ul", "ol", "li", "h1", "h2", "h3", "h4", "a", "hr", "table", "thead", "tbody", "tr", "th", "td", "pre", "code", "font", "img", "mark"],
  allowedAttributes: {
    a: ["href", "title"], td: ["colspan", "rowspan", "align"], th: ["colspan", "rowspan", "align"],
    font: ["color"], img: ["src", "alt", "width", "height"], mark: ["data-color"], "*": ["style"],
  },
  allowedStyles: { "*": {
    color: [/^#[0-9a-f]{3,6}$/i, /^rgb\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\)$/i],
    "background-color": [/^#[0-9a-f]{3,6}$/i, /^rgb\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\)$/i], "text-align": [/^(left|right|center|justify)$/],
    "font-weight": [/^(bold|normal|\d{3})$/], "font-style": [/^(italic|normal)$/], "text-decoration": [/^[a-z -]+$/],
  } },
  allowedSchemes: ["http", "https", "mailto", "tel"],
  allowedSchemesByTag: { img: ["data"] },          // nur eingebettete Bilder, keine externen (Tracking)
  transformTags: { a: (tagName, attribs) => ({ tagName, attribs: { ...attribs, target: "_blank", rel: "noopener noreferrer" } }) },
};
export function cleanHtml(html) {
  const out = sanitizeHtml(String(html || ""), { ...HTML_OPTIONS, allowedAttributes: { ...HTML_OPTIONS.allowedAttributes, a: ["href", "title", "target", "rel"] } });
  return out.slice(0, 500_000);
}
export function htmlAsText(html) {
  return htmlToText(String(html || ""), { wordwrap: false, selectors: [{ selector: "a", options: { hideLinkHrefIfSameAsText: true } }, { selector: "img", format: "skip" }] }).trim();
}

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
    if (!ROLE_KEY_RE.test(roleId) || ["__proto__","constructor","prototype"].includes(roleId) || !mb || typeof mb !== "object") continue;
    const old = prevBoxes[roleId] || {};
    // Genau EINE Vorlage je Postfach (Stabsstelle) – wird beim Schreiben automatisch eingesetzt.
    // Übernahme aus der früheren Liste "templates" (erste Vorlage), falls noch keine "template" gespeichert ist.
    const t = mb.template && typeof mb.template === "object" ? mb.template
      : (Array.isArray(mb.templates) && mb.templates[0] && typeof mb.templates[0] === "object" ? mb.templates[0] : null);
    const template = t ? {
      subject: str(t.subject, 500), to: str(t.to, 500), cc: str(t.cc, 500),
      html: cleanHtml(String(t.html || "").slice(0, 100_000)),
      infoTyp: INFOTYPES.has(t.infoTyp) ? t.infoTyp : "", // leer = keine Vorgabe
    } : null;
    mailboxes[roleId] = {
      enabled: mb.enabled !== false,
      address: str(mb.address, 200),
      displayName: str(mb.displayName, 120),
      // Versand erst nach Bestätigung durch LtStb (gedacht für die Meldestelle): Mail wird mit dem
      // Protokolleintrag "aus" angelegt und erst verschickt, wenn der Eintrag bestätigt ist
      confirmBeforeSend: mb.confirmBeforeSend === true,
      imap: sanitizeServer(mb.imap, "imap", old.imap),
      smtp: sanitizeServer(mb.smtp, "smtp", old.smtp),
      template: template && (template.subject || template.to || template.cc || template.html || template.infoTyp) ? template : null,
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
// Rückfälle: SMTP-Server leer = IMAP-Server; Absender leer = IMAP-Benutzer, wenn er eine Adresse ist
const fromAddress = (mb) => mb?.address || (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mb?.imap?.user || "") ? mb.imap.user : "");
const smtpHost = (mb) => mb?.smtp?.host || mb?.imap?.host || "";
function sendBlocker(mb) {
  if (!mb?.enabled) return "Postfach ist deaktiviert";
  if (!smtpHost(mb)) return "Kein SMTP-Server eingetragen (Adminpanel → E-Mail-Postfächer)";
  if (!fromAddress(mb)) return "Keine Absender-Adresse eingetragen (Adminpanel → E-Mail-Postfächer)";
  if (!(mb.smtp?.user || mb.imap?.user)) return "Kein Benutzer für den Versand eingetragen";
  return null;
}
const smtpReady = (mb) => !sendBlocker(mb);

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
  runBackground = fn => fn(),
  dataDir,
  domain=null,
  store = createConfigMailboxStore(),
  sendMail,                       // (options) -> { messageId, raw }
  parseMail,                      // (Buffer) -> mailparser-ähnliches Objekt
  imapFactory,                    // (options) -> ImapFlow-kompatibler Client
  protocolBaseUrl,                // z. B. http://127.0.0.1:4000
  fetchFn = fetch,
  emit = () => {},
  logger = console,
}) {
  const internalToken = crypto.randomBytes(32).toString("hex");
  let config = sanitizeMailboxConfig(DEFAULT_MAILBOX_CONFIG);
  let configAvailable=false,configGeneration=0;
  const status = {};       // roleId -> { lastPollAt, lastError, lastNew, polling }
  const locks = new Map(); // roleId -> Promise (je Postfach nacheinander)
  let timer = null;

  const withLock = (roleId, fn) => {
    const prev = locks.get(roleId) || Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    locks.set(roleId, next.catch(() => {}));
    return next;
  };
  const readIndex = roleId => store.readIndex(roleId);
  const writeIndex = (roleId,idx) => store.writeIndex(roleId,idx);

  async function loadConfig() {
    try {
      for(let attempt=0;attempt<3;attempt++){
        const epoch=configGeneration;
        const saved=await store.getConfig();
        if(epoch!==configGeneration)continue;
        if(!configAvailable||saved.revision===undefined||saved.revision!==config.revision)
          config={...sanitizeMailboxConfig(saved),revision:saved.revision};
        configAvailable=true;
        return config;
      }
      throw Object.assign(Error("Postfach-Konfiguration wird gerade geändert. Bitte erneut versuchen."),{status:503});
    }catch(error){
      configAvailable=false;
      config=sanitizeMailboxConfig(DEFAULT_MAILBOX_CONFIG);
      throw error;
    }
  }
  async function saveConfig(input, actor) {
    // Serialize admin changes against in-flight IMAP/SMTP operations. An old
    // worker must not publish its cursor after an account has been changed.
    return withLock("__config__",async()=>{
      const roles=[...new Set([...Object.keys(config.mailboxes),...Object.keys(input?.mailboxes||{})])].filter(role=>role!=="__config__").sort();
      const save=async()=>{
        config = await store.saveConfig(previous => {
          if(!input||typeof input!=="object"||!input.mailboxes||Array.isArray(input.mailboxes)||typeof input.mailboxes!=="object")
            throw Object.assign(Error("Ungültige Postfach-Konfiguration"),{status:400});
          if(previous.revision!==undefined&&input.revision!==previous.revision)
            throw Object.assign(Error("Postfach-Konfiguration wurde geändert. Bitte neu laden."),{status:409});
          const next=sanitizeMailboxConfig(input,previous);
          if(Object.keys(next.mailboxes).length!==Object.keys(input.mailboxes).length)
            throw Object.assign(Error("Ungültige Postfachrolle"),{status:400});
          return next;
        },actor);
        configAvailable=true;
        restartTimer();
        return config;
      };
      const lock=idx=>idx===roles.length?save():withLock(roles[idx],()=>lock(idx+1));
      return lock(0);
    });
  }
  const getConfig = () => {
    if(!configAvailable)throw Object.assign(Error("Postfach-Konfiguration nicht verfügbar"),{status:503});
    return config;
  };
  const mailboxIds = () => configAvailable?Object.keys(config.mailboxes).filter(id => config.mailboxes[id].enabled):[];

  // Persist metadata, body, attachment bytes and cursor in one transaction.
  async function storeMessage(roleId,idx,meta,body,attachments=[]){
    const id=crypto.randomUUID();
    const files=[],payload=new Map();
    let total=0;
    for(let i=0;i<attachments.length;i++){
      const a=attachments[i];
      if(!Buffer.isBuffer(a?.content))continue;
      total+=a.content.length;
      if(total>MAX_FETCH_BYTES)throw Object.assign(Error("Mail-Anhänge zu groß"),{status:413});
      files.push({n:i,filename:safeFile(a.filename||`anhang-${i+1}`),size:a.content.length,contentType:str(a.contentType,100)||"application/octet-stream"});
      payload.set(i,a.content);
    }
    const entry={id,...meta,attachments:files,seen:meta.folder==="sent"};
    idx.pending.set(id,{body:{text:body.text||"",html:body.html?String(body.html).slice(0,500000):"",...(body.out?{out:body.out}:{})},attachments:payload});
    idx.messages.push(entry);
    return entry;
  }
  async function prune(_roleId,idx){
    if(idx.messages.length<=MAX_MESSAGES)return;
    // Never discard a message still awaiting approval or with uncertain SMTP outcome.
    const droppable=idx.messages.filter(m=>!["pending","sending"].includes(m.status)).sort((a,b)=>(a.date||"").localeCompare(b.date||""));
    const drop=new Set(droppable.slice(0,idx.messages.length-MAX_MESSAGES).map(m=>m.id));
    idx.messages=idx.messages.filter(m=>!drop.has(m.id));
    for(const id of drop)idx.pending.delete(id);
  }

  // Mail metadata contains an immutable Core identity, not a bare GZ.
  const sameScope=(a,b)=>!!a&&!!b&&a.id===b.id&&a.generation===b.generation;
  const linked=(m,scope)=>!!m?.protocolNr&&(!domain||!!m.protocolId&&Number.isSafeInteger(Number(m.protocolNr))&&Number(m.protocolNr)>0&&sameScope(m.protocolScope,scope));
  const operationalScope=async()=>domain?domain.snapshot(state=>({id:state.scenario_id,generation:state.generation})):null;
  async function requireScope(expected){
    if(!domain)return;
    if(!expected?.id||!sameScope(expected,await operationalScope()))throw Object.assign(Error("Arbeitsbereich oder Startgeneration veraltet"),{status:409});
  }
  function visibleMessage(m,scope){
    if(!domain)return m;
    if(linked(m,scope))return {...m,operationalScope:scope};
    const copy={...m,operationalScope:scope};
    for(const key of ["protocolNr","protocolId","protocolScope","protocolInfoTyp","protocolAuto","protocolZu"])delete copy[key];
    if(m.protocolNr&&m.status==="pending")copy.protocolError="Bestätigung gehört zu einem früheren Arbeitsbereich";
    return copy;
  }
  const linkFields=(r,scope)=>domain?{protocolId:r.id,protocolScope:scope}:{};
  // ---- Protokoll ---------------------------------------------------------------
  /** POST /api/protocol über 127.0.0.1 – im Namen des Benutzers (cookie) oder intern (Rolle des Postfachs) */
  async function createProtocol(payload, { cookie = null, internalRole = null, clientRequestId, confirmDuplicate = false, scope=null } = {}) {
    const headers = { "Content-Type": "application/json" };
    if(domain){
      if(!scope?.id)throw Object.assign(Error("Arbeitsbereich erforderlich"),{status:428});
      headers["X-EINFO-Operational-Scope"]=JSON.stringify(scope);
    }
    if (cookie) headers.cookie = cookie;
    if (internalRole) headers[INTERNAL_ROLE_HEADER] = internalRole;
    // Schlüssel immer mitsenden: weist den Aufruf als "vom Postfach-Dienst" aus (nötig für directCommunication).
    // Ohne Rollen-Kopfzeile bleibt der angemeldete Benutzer (cookie) der Ersteller.
    headers[INTERNAL_HEADER] = internalToken;
    const res = await fetchFn(`${protocolBaseUrl}/api/protocol`, {
      method: "POST", headers,
      body: JSON.stringify({ ...payload, clientRequestId, ...(confirmDuplicate ? { confirmDuplicate: true } : {}) }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok) {
      throw Object.assign(new Error(data?.error || `Protokoll: Fehler ${res.status}`), { status: res.status, data });
    }
    if(domain){
      let actual;
      try{actual=JSON.parse(res.headers.get("X-EINFO-Operational-Scope"));}catch{}
      if(!sameScope(scope,actual)||typeof data.id!=="string")throw Object.assign(Error("Ungültige Core-Verknüpfung"),{status:503});
    }
    return data; // { nr, id, zu }
  }

  /** Aufruf kommt vom Postfach-Dienst selbst (nur 127.0.0.1 + gültiger Schlüssel) */
  function isAttested(req) {
    const tok = req?.headers?.[INTERNAL_HEADER];
    if (typeof tok !== "string" || tok.length !== internalToken.length) return false;
    if (!crypto.timingSafeEqual(Buffer.from(tok), Buffer.from(internalToken))) return false;
    const remote = req?.socket?.remoteAddress || "";
    return ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(remote);
  }

  /** Interner Benutzer für automatische Einträge (nur 127.0.0.1 + gültiger Schlüssel + Rollen-Kopfzeile) */
  function internalUser(req) {
    if (!isAttested(req)) return null;
    const role = String(req.headers[INTERNAL_ROLE_HEADER] || "");
    if (!configAvailable || !ROLE_KEY_RE.test(role) || !config.mailboxes[role]) return null;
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
    const scope=domain?original.protocolScope:null;
    if(domain&&!linked(original,scope))return;
    try {
      if(domain)await requireScope(scope);
      const payload = buildProtocolPayload({ msg: entry, text, dir: "ein", roleId, infoTyp: original.protocolInfoTyp, zu: original.protocolNr });
      const r = await createProtocol(payload, { internalRole: roleId, clientRequestId: `mail-${entry.id}`, confirmDuplicate: true,scope });
      Object.assign(entry, { ...linkFields(r,scope),protocolNr: r.nr, protocolInfoTyp: payload.infoTyp, protocolAuto: true, protocolZu: String(original.protocolNr), protocolError: null });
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
    return withLock(roleId, async () => {
      const mb=getConfig().mailboxes[roleId];
      if(!imapReady(mb))return {new:0};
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
            // 1) nur UID, Größe und Kopf (klein) – große Mails werden NICHT vollständig geladen (Codex-Review #830)
            const pending = [];
            for await (const h of client.fetch(`${idx.lastUid + 1}:*`, { uid: true, size: true, envelope: true }, { uid: true })) {
              if (h?.uid && h.uid > idx.lastUid) pending.push(h); // "n:*" liefert sonst die letzte Nachricht erneut
            }
            pending.sort((a, b) => a.uid - b.uid);
            for (const h of pending) {
              idx.lastUid = h.uid;
              let p;
              if ((h.size || 0) > MAX_FETCH_BYTES) {
                const env = h.envelope || {};
                p = {
                  messageId: env.messageId, inReplyTo: env.inReplyTo, references: null,
                  from: { value: env.from || [] }, to: { value: env.to || [] }, cc: { value: env.cc || [] },
                  subject: env.subject, date: env.date,
                  text: `[Nachricht zu groß für EINFO (${Math.round(h.size / 1048576)} MB) – bitte im Mailprogramm öffnen.]`,
                  attachments: [],
                };
              } else {
                const raw = await client.fetchOne(String(h.uid), { uid: true, source: true }, { uid: true });
                try { p = await parseMail(raw?.source); } catch (e) { logger.warn?.(`[mailbox] ${roleId}: Nachricht ${h.uid} unlesbar: ${e.message}`); await writeIndex(roleId, idx); continue; }
              }
              const messageId = normId(p.messageId) || `uid-${idx.uidValidity}-${h.uid}@local`;
              if (known.has(messageId)) { await writeIndex(roleId, idx); continue; }
              known.add(messageId);
              const meta = {
                folder: "inbox", uid: h.uid, uidValidity: idx.uidValidity, messageId,
                inReplyTo: normId(p.inReplyTo) || null, references: splitRefs(p.references),
                from: addrList(p.from)[0] || { name: "", address: "" }, to: addrList(p.to), cc: addrList(p.cc),
                subject: str(p.subject, 500), date: (p.date instanceof Date && !Number.isNaN(p.date.getTime()) ? p.date : new Date()).toISOString(),
                snippet: str(String(p.text || "").replace(/\s+/g, " "), 160),
              };
              const entry = await storeMessage(roleId, idx, meta, { text: p.text || "", html: p.html || "" }, p.attachments || []);
              await autoProtocolReply(roleId, idx, entry, p.text || "");
              added += 1;
              // Retention before committing each cursor prevents a burst exceeding the SQL index bound.
              await prune(roleId,idx);
              await writeIndex(roleId, idx);
            }
          }
          await prune(roleId, idx);
          await writeIndex(roleId, idx);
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
    await reload();
    for (const id of mailboxIds()) await poll(id).catch(() => {});
  }
  function restartTimer() {
    if (timer) clearInterval(timer);
    timer = null;
    if (!mailboxIds().some((id) => imapReady(config.mailboxes[id]))) return;
    timer = setInterval(() => { Promise.resolve(runBackground(pollAll)).catch(() => {}); }, config.pollSeconds * 1000);
    timer.unref?.();
  }
  let confirmTimer = null;
  async function start() {
    await loadConfig();
    restartTimer();
    setTimeout(() => { Promise.resolve(runBackground(pollAll)).catch(() => {}); }, 5000).unref?.();
    // wartende Mails (Meldestelle) versenden, sobald der LtStb bestätigt hat
    confirmTimer = setInterval(() => { Promise.resolve(runBackground(async()=>{await reload();await deliverConfirmed();})).catch(() => {}); }, 15_000);
    confirmTimer.unref?.();
  }
  function stop() { if (timer) clearInterval(timer); timer = null; if (confirmTimer) clearInterval(confirmTimer); confirmTimer = null; }
  /** z. B. nach einer Rücksicherung: Konfiguration neu einlesen, Abruf neu planen */
  function invalidateConfig(){configAvailable=false;configGeneration++;}
  async function reload({force=false}={}) {
    return withLock("__config__",async()=>{
      const previous=config;
      if(force)invalidateConfig();
      await loadConfig();
      if(config!==previous||!timer&&mailboxIds().some(id=>imapReady(config.mailboxes[id])))restartTimer();
      return config;
    });
  }

  // ---- Lesen ----------------------------------------------------------------------
  /** Suchtext einer Nachricht: Betreff, Absender, An, Cc, Textanfang */
  const searchText = (m) => {
    const addr = (a) => `${a?.name || ""} ${a?.address || ""}`;
    return [m.subject, addr(m.from), ...(m.to || []).map(addr), ...(m.cc || []).map(addr), m.snippet].join(" ").toLowerCase();
  };
  async function list(roleId, { folder = "inbox", limit = 200, q = "" } = {}) {
    const idx = await readIndex(roleId);
    // Suche über ALLE aufbewahrten Nachrichten (nicht nur die angezeigten neuesten 200) – Codex #843
    const terms = String(q || "").toLowerCase().split(/\s+/).filter(Boolean).slice(0, 10);
    const items = idx.messages
      .filter((m) => m.folder === folder)
      .filter((m) => !terms.length || terms.every((t) => searchText(m).includes(t)))
      .sort((a, b) => (b.date || "").localeCompare(a.date || ""))
      .slice(0, Math.max(1, Math.min(1000, limit)));
    const unread = idx.messages.filter((m) => m.folder === "inbox" && !m.seen).length;
    const scope=await operationalScope();
    return {items:domain?items.map(m=>visibleMessage(m,scope)):items,unread,...(domain?{operationalScope:scope}:{})};
  }
  async function get(roleId, id, { markSeen = true } = {}) {
    return withLock(roleId, async () => {
      const idx = await readIndex(roleId);
      const m = idx.messages.find((x) => x.id === id);
      if (!m) throw Object.assign(new Error("Nachricht nicht gefunden"), { status: 404 });
      if (markSeen && !m.seen) { m.seen = true; await writeIndex(roleId, idx); }
      const body = await store.readBody(roleId,id);
      // HTML nur bereinigt ausliefern (Anzeige im abgeschotteten Rahmen ohne Skripte)
      return { ...visibleMessage(m,await operationalScope()), text: body.text, html: body.html ? cleanHtml(body.html) : "" };
    });
  }
  async function attachment(roleId, id, n) {
    const idx = await readIndex(roleId);
    const m = idx.messages.find((x) => x.id === id);
    const a = m?.attachments?.find((x) => x.n === Number(n));
    if (!a) throw Object.assign(new Error("Anhang nicht gefunden"), { status: 404 });
    const content=await store.readAttachment(roleId,id,a.n);
    if(content.length!==a.size)throw Object.assign(Error("Anhang beschädigt"),{status:503});
    return {...a,content};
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

  /** SMTP-Konto des Postfachs (mit Rückfällen auf die IMAP-Daten) */
  const smtpConfig = (mb) => ({
    host: smtpHost(mb), port: mb.smtp.port, secure: mb.smtp.secure, starttls: mb.smtp.starttls,
    // SMTP-Benutzer leer -> Zugangsdaten des IMAP-Kontos (bei den meisten Anbietern dasselbe Konto)
    user: mb.smtp.user || mb.imap.user, pass: mb.smtp.user ? mb.smtp.pass : mb.imap.pass,
    rejectUnauthorized: mb.smtp.rejectUnauthorized,
    from: { name: mb.displayName || "", address: fromAddress(mb) },
  });

  /** Tatsächlicher SMTP-Versand einer gespeicherten (ausgehenden) Nachricht */
  async function deliver(roleId, entry, out) {
    const mb = getConfig().mailboxes[roleId];
    const blocker = sendBlocker(mb);
    if (blocker) throw Object.assign(new Error(blocker), { status: 409 });
    const attachments = [];
    let total = 0;
    const metadata=entry.attachments||[];
    const contents=await store.readAttachments(roleId,entry.id,metadata.map(a=>a.n));
    for (const a of metadata) {
      const content=contents.get(a.n);
      if(content.length!==a.size||total+content.length>MAX_SEND_ATTACHMENT_BYTES)throw Error("Anhang fehlt oder hat sich verändert");
      total += content.length;
      attachments.push({filename:a.filename,content,contentType:a.contentType});
    }
    const result = await sendMail({
      attachments,
      config: smtpConfig(mb),
      to: out.to, cc: out.cc, subject: out.subject, text: out.text, html: out.html || "", headers: out.headers || {},
    });
    entry.messageId = normId(result.messageId);
    entry.status = "sent";
    entry.date = new Date().toISOString();
    entry.sendError = null;
    if (result.raw && imapReady(mb)) appendToSent(mb, result.raw).catch(() => {});
    return entry;
  }

  /**
   * Senden (HTML aus dem Editor; Text wird daraus erzeugt).
   *   protocol = { infoTyp } -> Protokolleintrag "aus" (im Namen des Benutzers, cookie)
   *   replyTo  = lokale ID der beantworteten Nachricht (In-Reply-To/References; ZU = deren Protokollnummer)
   * Postfach mit "Versand erst nach Bestätigung" (Meldestelle): "Ins Protokoll" ist Pflicht, die Mail wartet
   * (status "pending"), bis der LtStb den Protokolleintrag bestätigt hat – dann versendet sie der Server.
   */
  async function send(roleId, { to, cc, subject, text, html, replyTo, protocol, attachments = [] }, { cookie, user,scope=null } = {}) {
    if (!Array.isArray(attachments) || attachments.length > MAX_SEND_ATTACHMENTS || attachments.some(a => !Buffer.isBuffer(a?.content))) throw Object.assign(new Error("Ungültige Anhänge"),{status:400});
    if (attachments.reduce((n,a)=>n+a.content.length,0)>MAX_SEND_ATTACHMENT_BYTES) throw Object.assign(new Error("Anhänge insgesamt zu groß (max. 15 MB)"),{status:413});
    attachments = attachments.map(a=>({filename:safeFile(a.filename),content:a.content,size:a.content.length,contentType:"application/octet-stream"}));
    const mb = getConfig().mailboxes[roleId];
    const blocker = sendBlocker(mb);
    if (blocker) throw Object.assign(new Error(blocker), { status: 409 });
    const toList = parseRecipients(to);
    const ccList = parseRecipients(cc);
    if (!toList.length) throw Object.assign(new Error("Bitte mindestens einen gültigen Empfänger angeben"), { status: 400 });
    const subj = str(subject, 500);
    const bodyHtml = html ? cleanHtml(html) : "";
    const body = bodyHtml ? htmlAsText(bodyHtml) : String(text || "").slice(0, 200_000);
    if (!subj && !body.trim()) throw Object.assign(new Error("Betreff oder Text fehlt"), { status: 400 });
    const needsConfirm = mb.confirmBeforeSend === true;
    if (needsConfirm && !protocol) {
      throw Object.assign(new Error("Für dieses Postfach ist „Ins Protokoll“ Pflicht – versendet wird nach Bestätigung durch den LtStb."), { status: 400 });
    }

    if(domain&&protocol)await requireScope(scope);
    let orig = null;
    if (replyTo) orig = (await readIndex(roleId)).messages.find((m) => m.id === replyTo) || null;
    const headers = {};
    if (orig?.messageId && !orig.messageId.endsWith("@local")) {
      const refs = [...(orig.references || []), orig.messageId].slice(-20);
      headers["In-Reply-To"] = `<${orig.messageId}>`;
      headers.References = refs.map((r) => `<${r}>`).join(" ");
    }
    const out = { to: toList, cc: ccList, subject: subj, text: body, html: bodyHtml, headers };

    // 1) Nachricht anlegen (bei Bestätigungspflicht noch NICHT versenden)
    const entry = await withLock(roleId, async () => {
      if(!configAvailable||config.mailboxes[roleId]!==mb)throw Object.assign(Error("Postfach wurde geändert. Bitte erneut versuchen."),{status:409});
      const idx = await readIndex(roleId);
      const e = await storeMessage(roleId, idx, {
        folder: "sent", status: needsConfirm ? "pending" : "sending", messageId: null,
        inReplyTo: orig?.messageId || null,
        references: orig ? [...(orig.references || []), orig.messageId] : [],
        from: { name: mb.displayName || "", address: fromAddress(mb) }, to: toList, cc: ccList,
        subject: subj, date: new Date().toISOString(), snippet: str(body.replace(/\s+/g, " "), 160),
        sentBy: user?.displayName || user?.username || "",
        ...(domain&&protocol?{protocolIntentScope:scope}:{}),
      }, { text: body, html: bodyHtml, out }, attachments);
      await prune(roleId,idx);
      await writeIndex(roleId,idx);
      if (!needsConfirm) {
        try { await deliver(roleId, e, out); }
        catch (err) {
          // nicht versendet -> Eintrag wieder entfernen, Fehler melden
          idx.messages = idx.messages.filter((m) => m.id !== e.id);
          await writeIndex(roleId,idx);
          throw err;
        }
      }
      await prune(roleId, idx);
      await writeIndex(roleId, idx);
      return e;
    });
    emit("mailbox:changed", { role: roleId });

    // 2) Protokoll
    let protocolResult = null;
    if (protocol) {
      try {
        protocolResult = await logToProtocol(roleId, entry.id, { infoTyp: protocol.infoTyp, zu: linked(orig,scope)?orig.protocolNr:"" }, { cookie,scope });
      } catch (e) {
        protocolResult = { ok: false, error: e.message, status: e.status, data: e.data };
        if (needsConfirm) {
          // ohne Protokolleintrag keine Bestätigung möglich -> wartende Mail wieder entfernen
          if(domain){
            // An HTTP/Config failure can follow a successful Core commit.
            // Preserve the unsent intent and its stable mail request key for
            // an explicit retry from the sent folder, never SMTP-send it.
            await withLock(roleId,async()=>{
              const idx=await readIndex(roleId),m=idx.messages.find(x=>x.id===entry.id);
              if(m){m.protocolError=e.message;await writeIndex(roleId,idx);}
            }).catch(()=>{});
          }else await remove(roleId, entry.id).catch(() => {});
          throw Object.assign(new Error(`Protokolleintrag fehlgeschlagen – Mail NICHT versendet${domain?" (im Ordner Gesendet erneut verknüpfen)":""}: ${e.message}`), { status: e.status || 500, data: e.data });
        }
      }
    }
    return { message: entry, protocol: protocolResult, pending: needsConfirm };
  }

  // ---- Versand nach Bestätigung (Meldestelle) -------------------------------------------------
  const PROTOCOL_FILE = path.join(dataDir, "protocol.json");
  let protoCache = { mtimeMs: 0, byNr: new Map() };
  async function protocolEntry(nr) {
    if(domain)throw Error("Legacy protocol reads forbidden in Core mode");
    const st = await fsp.stat(PROTOCOL_FILE).catch(() => null);
    if (!st) return null;
    if (st.mtimeMs !== protoCache.mtimeMs) {
      const arr = await readJson(PROTOCOL_FILE, []);
      protoCache = { mtimeMs: st.mtimeMs, byNr: new Map((Array.isArray(arr) ? arr : []).map((e) => [String(e?.nr), e])) };
    }
    return protoCache.byNr.get(String(nr)) || null;
  }
  const isConfirmed = (e) => !!(e?.otherRecipientConfirmation?.confirmed || e?.msManualLtStbConfirmation?.confirmed);

  /** Wartende Mails versenden, sobald ihr Protokolleintrag bestätigt ist (läuft alle 15 s) */
  async function deliverConfirmed() {
    for (const roleId of mailboxIds()) {
      await withLock(roleId, async () => {
        const idx = await readIndex(roleId);
        let changed = false;
        const deliverReady=async(state,read)=>{
          const scope=state?{id:state.scenario_id,generation:state.generation}:null;
          const pending=idx.messages.filter(m=>m.folder==="sent"&&m.status==="pending"&&linked(m,scope));
          const byNr=new Map();
          if(domain&&pending.length&&read){
            const numbers=[...new Set(pending.map(m=>Number(m.protocolNr)))];
            for(let offset=0;offset<numbers.length;offset+=500){
              const rows=await read.protocol.listByGz({numbers:numbers.slice(offset,offset+500)});
              for(const row of rows)byNr.set(String(row.gz),row);
            }
          }
          const ready=[];
          for (const m of pending) {
            if (m.folder !== "sent" || m.status !== "pending" || !m.protocolNr) continue;
            const row=domain?byNr.get(String(m.protocolNr)):null;
            const pe=domain?(row?.id===m.protocolId?row.details:null):await protocolEntry(m.protocolNr);
            if(isConfirmed(pe))ready.push({m,pe});
          }
          const bodies=await store.readBodies(roleId,ready.map(({m})=>m.id));
          for(const {m,pe} of ready){
            const body=bodies.get(m.id);
            if (!body.out) { m.status = "error"; m.sendError = "Versanddaten fehlen"; changed = true; continue; }
            m.status="sending";
            await writeIndex(roleId,idx);
            try {
              await deliver(roleId, m, body.out);
              m.confirmedBy = pe?.otherRecipientConfirmation?.by || pe?.msManualLtStbConfirmation?.by || "";
            } catch (e) {
              m.status="pending";
              m.sendError = e.message;   // next retry only after the state is durably committed
            }
            await writeIndex(roleId,idx);
            changed = true;
          }
          if (changed) { await writeIndex(roleId, idx); emit("mailbox:changed", { role: roleId }); }
        };
        // Keep the lifecycle read lock until SMTP and its durable Config
        // outcome are recorded; an archive/start cannot race the send.
        if(domain)await domain.snapshot(deliverReady);else await deliverReady(null,null);
      }).catch((e) => logger.warn?.(`[mailbox] ${roleId}: Versand nach Bestätigung: ${e.message}`));
    }
  }

  // ---- Löschen ------------------------------------------------------------------------------
  /** Nachricht löschen: lokal; Eingang zusätzlich am Mailserver (in den Papierkorb, sonst endgültig) */
  async function remove(roleId, id) {
    const mb = getConfig().mailboxes[roleId];
    const m = await withLock(roleId, async () => {
      const idx = await readIndex(roleId);
      const found = idx.messages.find((x) => x.id === id);
      if (!found) throw Object.assign(new Error("Nachricht nicht gefunden"), { status: 404 });
      idx.messages = idx.messages.filter((x) => x.id !== id);
      await writeIndex(roleId, idx);
      return { ...found, idxValidity: idx.uidValidity };
    });
    let server = null;
    if (m.folder === "inbox" && m.uid && imapReady(mb) && String(m.uidValidity || m.idxValidity) === String(m.idxValidity)) {
      const client = imapClient(mb);
      try {
        await client.connect();
        const lock = await client.getMailboxLock(mb.imap.mailbox || "INBOX");
        try {
          const boxes = await client.list().catch(() => []);
          const trash = boxes.find((b) => b.specialUse === "\\Trash")?.path
            || boxes.find((b) => /^(trash|papierkorb|deleted)/i.test(b.name || ""))?.path;
          if (trash && trash !== (mb.imap.mailbox || "INBOX")) { await client.messageMove(String(m.uid), trash, { uid: true }); server = "Papierkorb"; }
          else { await client.messageDelete(String(m.uid), { uid: true }); server = "gelöscht"; }
        } finally { lock.release(); }
      } catch (e) {
        server = `nicht möglich: ${e.message}`;
        logger.warn?.(`[mailbox] ${roleId}: Löschen am Mailserver: ${e.message}`);
      } finally {
        try { await client.logout(); } catch { /* weg */ }
      }
    }
    emit("mailbox:changed", { role: roleId });
    return { ok: true, server };
  }

  // ---- Ins Protokoll (Knopf) ----------------------------------------------------------
  async function logToProtocol(roleId, id, { infoTyp, zu = "", confirmDuplicate = false } = {}, { cookie,scope=null } = {}) {
    return withLock(roleId, async () => {
      const idx = await readIndex(roleId);
      const m = idx.messages.find((x) => x.id === id);
      if (!m) throw Object.assign(new Error("Nachricht nicht gefunden"), { status: 404 });
      if(domain){
        await requireScope(scope);
        if(m.status==="pending"&&!sameScope(m.protocolIntentScope,scope))throw Object.assign(Error("Mail gehört zu einem früheren Arbeitsbereich"),{status:409});
      }
      if (linked(m,scope)) return { ok: true, nr: m.protocolNr, existing: true,...linkFields({id:m.protocolId},scope) };
      const body = await store.readBody(roleId,id);
      const dir = m.folder === "sent" ? "aus" : "ein";
      let zuNr = zu;
      if (!zuNr && m.folder === "inbox" && m.inReplyTo) {
        zuNr = idx.messages.find((x) => x.messageId === m.inReplyTo && linked(x,scope))?.protocolNr || "";
      }
      const payload = buildProtocolPayload({ msg: m, text: body.text, dir, roleId, infoTyp, zu: zuNr });
      // Von der Stabsstelle selbst versendet (nicht "wartet auf Bestätigung"): direkt kommuniziert ->
      // keine LtStb-Bestätigung nötig, Meldestelle kann drucken und abschließen
      if (dir === "aus" && m.status === "sent") {
        payload.directCommunication = { role: roleId, at: Date.parse(m.date) || Date.now(), by: m.sentBy || "" };
      }
      const r = await createProtocol(payload, { cookie, clientRequestId: `mail-${m.id}`, confirmDuplicate,scope });
      Object.assign(m, { ...linkFields(r,scope),protocolNr: r.nr, protocolInfoTyp: payload.infoTyp, protocolAuto: false, protocolZu: zuNr ? String(zuNr) : "", protocolError: null });
      await writeIndex(roleId, idx);
      emit("mailbox:changed", { role: roleId });
      return { ok: true, nr: r.nr, zu: zuNr,...linkFields(r,scope) };
    });
  }

  /** Initialsetup: Protokoll beginnt neu -> Verknüpfungen lösen (Mails bleiben erhalten) */
  async function clearProtocolLinks() {
    for (const roleId of await store.allRoles()) {
      await withLock(roleId, async () => {
        const idx = await readIndex(roleId);
        let changed = false;
        for (const m of idx.messages) {
          for (const k of ["protocolNr", "protocolId", "protocolScope", "protocolInfoTyp", "protocolAuto", "protocolZu", "protocolError"]) {
            if (k in m) { delete m[k]; changed = true; }
          }
        }
        if (changed) await writeIndex(roleId, idx);
      });
    }
    emit("mailbox:changed", { role: null });
  }

  // ---- Status / Test ------------------------------------------------------------------------
  function getStatus() {
    const out = {};
    for (const [id, mb] of Object.entries(config.mailboxes)) {
      out[id] = { enabled: mb.enabled, imapReady: imapReady(mb), smtpReady: smtpReady(mb), sendBlocker: sendBlocker(mb), confirmBeforeSend: mb.confirmBeforeSend === true, ...(status[id] || {}) };
    }
    return out;
  }
  async function testImap(roleId) {
    const mb = getConfig().mailboxes[roleId];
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
    list, get, attachment, send, logToProtocol, getStatus, testImap, internalUser, isAttested, clearProtocolLinks,
    remove, deliverConfirmed,operationalScope,coreMode:!!domain,
    template: (id) => (config.mailboxes[id]?.template || null),
    mailboxIds, smtpReady: (id) => configAvailable&&smtpReady(config.mailboxes[id]), reload,invalidateConfig,
  };
}
