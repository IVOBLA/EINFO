// server/routes/mailboxRoutes.js
//
// E-Mail-Postfächer je Stabsstelle.
//   Benutzer:  /api/mailbox                      – Postfächer, die der Benutzer sehen darf (+ ungelesen)
//              /api/mailbox/:role/messages        – Liste (?folder=inbox|sent)
//              /api/mailbox/:role/messages/:id    – Nachricht (markiert als gelesen)
//              /api/mailbox/:role/messages/:id/attachments/:n
//              POST /api/mailbox/:role/send       – senden (optional gleich ins Protokoll)
//              POST /api/mailbox/:role/messages/:id/protocol – "Ins Protokoll"
//              POST /api/mailbox/:role/refresh    – jetzt abrufen
//   Admin:     /api/admin/mailbox (GET/PUT), POST /api/admin/mailbox/test/:role
//
// Sichtbarkeit: eigene Rolle; LtStb und LtStbStv sehen alle Postfächer.

import express from "express";
import {expectedScope} from "./operationalHttp.mjs";
import multer from "multer";
import fsp from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { randomUUID } from "node:crypto";
import { Transform, pipeline } from "node:stream";
import os from "node:os";
import path from "node:path";
import { User_hasRole, User_requireAdmin } from "../User_auth.mjs";
import { publicMailboxConfig, MAX_SEND_ATTACHMENTS, MAX_SEND_ATTACHMENT_BYTES } from "../services/mailboxService.js";

const OVERVIEW_ROLES = ["LtStb", "LtStbStv"];

export function canAccessMailbox(user, roleId) {
  if (!user || !roleId) return false;
  return User_hasRole(user, roleId) || OVERVIEW_ROLES.some((r) => User_hasRole(user, r));
}

const sendError = (res, e, fallback = "Fehler") => {
  const status = Number.isInteger(e?.status) && e.status >= 400 && e.status < 600 ? e.status : 500;
  res.status(status).json({ ok: false, error: e?.message || fallback, ...(e?.data?.existingNr ? { existingNr: e.data.existingNr } : {}) });
};

export function createMailboxRoutes({ service, files = null }) {
  const router = express.Router();
  router.use(express.json({ limit: "5mb" })); // HTML-Mails mit eingebetteten Bildern
  router.use(async(_req,res,next)=>{
    try{await service.reload();next();}catch(e){sendError(res,e,"Postfach-Konfiguration nicht verfügbar");}
  });


  router.get("/", async (req, res) => {
    try{
    const cfg = service.getConfig();
    const st = service.getStatus();
    const boxes = service.mailboxIds()
      .filter((id) => canAccessMailbox(req.user, id))
      .map((id) => ({
        role: id,
        address: cfg.mailboxes[id].address,
        displayName: cfg.mailboxes[id].displayName,
        own: User_hasRole(req.user, id),
        canSend: !!st[id]?.smtpReady,
        sendBlocker: st[id]?.sendBlocker || null,       // Grund, warum nicht gesendet werden kann
        confirmBeforeSend: !!st[id]?.confirmBeforeSend, // Meldestelle: Versand nach LtStb-Bestätigung
        canReceive: !!st[id]?.imapReady,
        lastPollAt: st[id]?.lastPollAt || null,
        lastError: st[id]?.lastError || null,
      }));
    res.set("Cache-Control", "no-store");
    const scope=service.coreMode?await service.operationalScope():null;
    res.json({ ok: true, mailboxes:service.coreMode?boxes.map(b=>({...b,operationalScope:scope})):boxes });
    }catch(e){sendError(res,e);}
  });

  // Zugriff auf ein bestimmtes Postfach
  router.use("/:role", (req, res, next) => {
    const role = req.params.role;
    if (!service.mailboxIds().includes(role)) return res.status(404).json({ ok: false, error: "Postfach nicht vorhanden" });
    if (!canAccessMailbox(req.user, role)) return res.status(403).json({ ok: false, error: "Kein Zugriff auf dieses Postfach" });
    next();
  });

  router.get("/:role/messages", async (req, res) => {
    try {
      const folder = req.query.folder === "sent" ? "sent" : "inbox";
      res.set("Cache-Control", "no-store");
      const q = typeof req.query.q === "string" ? req.query.q.slice(0, 200) : "";
      res.json({ ok: true, ...(await service.list(req.params.role, { folder, limit: Number(req.query.limit) || 200, q })) });
    } catch (e) { sendError(res, e); }
  });

  router.get("/:role/messages/:id", async (req, res) => {
    try {
      res.set("Cache-Control", "no-store");
      res.json({ ok: true, message: await service.get(req.params.role, req.params.id) });
    } catch (e) { sendError(res, e); }
  });

  router.get("/:role/messages/:id/attachments/:n", async (req, res) => {
    try {
      const a = await service.attachment(req.params.role, req.params.id, req.params.n);
      // immer als Download (kein Anzeigen im Browser-Kontext von EINFO)
      res.attachment(a.filename);
      res.set("Content-Type", "application/octet-stream"); // NACH attachment(), das sonst den Typ aus der Endung setzt
      res.set("X-Content-Type-Options", "nosniff");
      res.send(a.content);
    } catch (e) { sendError(res, e); }
  });

  // Anhang in die zentrale Dateiablage übernehmen
  router.post("/:role/messages/:id/attachments/:n/save", async (req, res) => {
    try {
      if (!files) return res.status(501).json({ ok: false, error: "Dateiablage nicht verfügbar" });
      const a = await service.attachment(req.params.role, req.params.id, req.params.n);
      const temporary=await fsp.mkdtemp(path.join(os.tmpdir(),"einfo-mail-save-"));
      try{
        const file=path.join(temporary,randomUUID());
        await fsp.writeFile(file,a.content,{mode:0o600,flag:"wx"});
        res.json({ok:true,...await files.addFile(req.body?.path||"",a.filename,file,req.user,{move:false})});
      }finally{await fsp.rm(temporary,{recursive:true,force:true});}
    } catch (e) { sendError(res, e, "Speichern fehlgeschlagen"); }
  });

  // Vorlage der Stabsstelle (eine je Postfach) – wird im Client beim Schreiben automatisch eingesetzt
  router.get("/:role/template", (req, res) => {
    res.set("Cache-Control", "no-store");
    res.json({ ok: true, template: service.template(req.params.role) });
  });

  router.delete("/:role/messages/:id", async (req, res) => {
    try { res.json(await service.remove(req.params.role, req.params.id)); }
    catch (e) { sendError(res, e, "Löschen fehlgeschlagen"); }
  });

  // JSON bleibt für alte Clients; multipart für lokale PC-Dateien.
  // Ein gemeinsames Bytebudget pro Anfrage, bevor Bytes auf die Platte gelangen.
  const budget = new WeakMap();
  const storage = {
    _handleFile(req, file, cb) {
      const state = budget.get(req) || { bytes: 0 };
      budget.set(req, state);
      const filename = randomUUID();
      const dest = path.join(req.mailTemp, filename);
      let size = 0;
      const bounded = new Transform({
        transform(chunk, _encoding, done) {
          if (state.bytes + chunk.length > MAX_SEND_ATTACHMENT_BYTES) {
            return done(new multer.MulterError("LIMIT_FILE_SIZE", file.fieldname));
          }
          state.bytes += chunk.length;
          size += chunk.length;
          done(null, chunk);
        },
      });
      // Multer verarbeitet Streamfehler selbst. Fehler aus dem Zielstream an
      // die Storage-Callback melden; unvollständige Dateien selbst entfernen.
      const output = createWriteStream(dest, { flags: "wx", mode: 0o600 });
      file.stream.pipe(bounded);
      pipeline(bounded, output, async (err) => {
        if (err) {
          file.stream.unpipe(bounded);
          file.stream.resume();
          await fsp.rm(dest, { force: true }).catch(() => {});
          return cb(err);
        }
        cb(null, { destination: req.mailTemp, filename, path: dest, size });
      });
      file.stream.once("error", err => bounded.destroy(err));
    },
    _removeFile(_req, file, cb) {
      fsp.rm(file.path, { force: true }).then(() => cb(null), cb);
    },
  };
  const upload = multer({storage,
    limits:{files:MAX_SEND_ATTACHMENTS,fileSize:MAX_SEND_ATTACHMENT_BYTES,fields:1,fieldSize:5*1024*1024,parts:MAX_SEND_ATTACHMENTS+1}}).array("attachments",MAX_SEND_ATTACHMENTS);
  router.post("/:role/send", async (req, res) => {
    let temp;
    try {
      let body = req.body || {};
      if (req.is("multipart/form-data")) {
        temp = await fsp.mkdtemp(path.join(os.tmpdir(),"einfo-mail-"));
        req.mailTemp = temp;
        await new Promise((resolve,reject)=>upload(req,res,err=>err ? reject(Object.assign(err,{status:err.code === "LIMIT_FILE_SIZE" ? 413 : 400})) : resolve()));
        try { body = JSON.parse(req.body?.message || "{}"); } catch { throw Object.assign(new Error("Ungültige Maildaten"),{status:400}); }
      }
      const { to, cc, subject, text, html, replyTo, protocol, filePaths = [] } = body || {};
      if (!Array.isArray(filePaths) || filePaths.some(x=>typeof x !== "string") || new Set(filePaths).size !== filePaths.length)
        throw Object.assign(new Error("Ungültige Dateiauswahl"),{status:400});
      const local = temp ? req.files || [] : [];
      const localBytes = local.reduce((n,f)=>n+f.size,0);
      if (filePaths.length + local.length > MAX_SEND_ATTACHMENTS || localBytes > MAX_SEND_ATTACHMENT_BYTES)
        throw Object.assign(new Error("Maximal 10 Anhänge mit insgesamt 15 MB"),{status:413});
      if (filePaths.length && !files) throw Object.assign(new Error("Dateiablage nicht verfügbar"),{status:503});
      const attachments = filePaths.length ? await files.readMailAttachments(filePaths,req.user,MAX_SEND_ATTACHMENT_BYTES-localBytes) : [];
      for (const f of local) attachments.push({filename:Buffer.from(f.originalname,"latin1").toString("utf8"),content:await fsp.readFile(f.path)});
      const r = await service.send(req.params.role, {
        to, cc, subject, text, html, replyTo, attachments,
        protocol: protocol ? { infoTyp: protocol.infoTyp } : null,
      }, { cookie: req.headers.cookie, user: req.user,scope:service.coreMode&&protocol?expectedScope(req):null });
      res.json({ ok: true, ...r });
    } catch (e) { sendError(res, e, "Senden fehlgeschlagen"); }
    finally { if(temp) await fsp.rm(temp,{recursive:true,force:true}).catch(()=>{}); }
  });

  router.post("/:role/messages/:id/protocol", async (req, res) => {
    try {
      const { infoTyp, confirmDuplicate } = req.body || {};
      res.json(await service.logToProtocol(req.params.role, req.params.id, { infoTyp, confirmDuplicate: confirmDuplicate === true }, { cookie: req.headers.cookie,scope:service.coreMode?expectedScope(req):null }));
    } catch (e) { sendError(res, e, "Protokolleintrag fehlgeschlagen"); }
  });

  router.post("/:role/refresh", async (req, res) => {
    try { res.json({ ok: true, ...(await service.poll(req.params.role)) }); }
    catch (e) { sendError(res, e); }
  });

  return router;
}

export function createAdminMailboxRoutes({ service }) {
  const router = express.Router();
  router.use(User_requireAdmin);
  router.use(express.json({ limit: "100kb" }));
  const state = () => ({ ok: true, config: publicMailboxConfig(service.getConfig()), status: service.getStatus() });

  router.get("/", async (_req, res) => {
    try { await service.reload();res.set("Cache-Control", "no-store");res.json(state()); }
    catch(e){sendError(res,e,"Postfach-Konfiguration nicht verfügbar");}
  });
  router.put("/", async (req, res) => {
    try { await service.saveConfig(req.body,req.user?.id); res.json(state()); }
    catch (e) { sendError(res, e, "Speichern fehlgeschlagen"); }
  });
  router.post("/test/:role", async (req, res) => {
    try { res.json(await service.testImap(req.params.role)); }
    catch (e) { sendError(res, e, "Verbindung fehlgeschlagen"); }
  });
  return router;
}
