import express from "express";
import crypto from "node:crypto";
import path from "node:path";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import multer from "multer";
import { DATA_ROOT } from "../utils/pdfPaths.mjs";
import { appendCsvRow } from "../auditLog.mjs";
import {pipeline} from "node:stream/promises";
import {Readable} from "node:stream";
import {expectedScope,scopeOf,actorOf,scopeHeader} from "./operationalHttp.mjs";
import { User_requireAuth } from "../User_auth.mjs";


const DEFAULT_TTL_MIN = 60;
const MIN_TTL_MIN = 1;
const MAX_TTL_MIN = 12 * 60; // 720
const MAX_FILENAME_LENGTH = 120;
const MAX_FILE_SIZE_MB = Number(process.env.INCIDENT_UPLOAD_MAX_FILE_SIZE_MB) || 20;
const MAX_FILES_PER_REQUEST = Number(process.env.INCIDENT_UPLOAD_MAX_FILES_PER_REQUEST) || 10;
const INCIDENT_HEADERS = [
  "Zeitpunkt",
  "Benutzer",
  "Aktion",
  "Einsatz",
  "Notiz",
];

const INCIDENT_UPLOAD_LOG_FILE = path.join(DATA_ROOT, "Einsatz_upload_log.csv");
const INCIDENT_UPLOAD_DIR = path.join(DATA_ROOT, "Einsatz");
const INCIDENT_UPLOAD_SECRET_FILE = path.join(DATA_ROOT, ".incident_upload_invite_secret");

export function resolveIncidentUploadInviteSecret() {
  const envSecret = String(process.env.INCIDENT_UPLOAD_INVITE_SECRET || "").trim();
  if (envSecret) return envSecret;

  try {
    const storedSecret = fsSync.readFileSync(INCIDENT_UPLOAD_SECRET_FILE, "utf8").trim();
    if (storedSecret) return storedSecret;
  } catch {
    // Datei existiert noch nicht oder ist nicht lesbar – neuer Key wird erstellt.
  }

  const generatedSecret = crypto.randomBytes(32).toString("hex");
  try {
    fsSync.mkdirSync(DATA_ROOT, { recursive: true });
    fsSync.writeFileSync(INCIDENT_UPLOAD_SECRET_FILE, `${generatedSecret}\n`, {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600,
    });
    return generatedSecret;
  } catch (err) {
    if (err?.code === "EEXIST") {
      try {
        const storedSecret = fsSync.readFileSync(INCIDENT_UPLOAD_SECRET_FILE, "utf8").trim();
        if (storedSecret) return storedSecret;
      } catch {
        // Fallback auf den frisch generierten Key.
      }
    }
  }

  console.warn("[incident-upload] INCIDENT_UPLOAD_INVITE_SECRET fehlt und persistenter Secret-Key konnte nicht gelesen/geschrieben werden.");
  return generatedSecret;
}

const inviteSecret = resolveIncidentUploadInviteSecret();

function sanitizeIncidentId(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  return raw.replace(/[^a-zA-Z0-9_-]/g, "");
}

function sanitizeFileName(raw) {
  if (typeof raw !== "string") return "";
  let name = raw
    .replace(/[/\\]/g, "")
    .replace(/\.\./g, "")
    .replace(/[:*?"<>|]/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1f\x7f]/g, "")
    .trim();

  name = name.replace(/\s+/g, " ");

  if (!name || name === "." || name === "..") return "";

  if (name.length > MAX_FILENAME_LENGTH) {
    const ext = path.extname(name);
    const maxBaseLength = Math.max(1, MAX_FILENAME_LENGTH - ext.length);
    name = name.slice(0, maxBaseLength) + ext;
  }
  return name;
}

function safeJoin(base, ...parts) {
  const resolved = path.resolve(base, ...parts);
  const normalizedBase = path.resolve(base) + path.sep;
  const normalizedResolved = path.resolve(resolved);
  if (
    normalizedResolved !== path.resolve(base) &&
    !normalizedResolved.startsWith(normalizedBase)
  ) {
    throw Object.assign(new Error("Path traversal detected"), { status: 400 });
  }
  return normalizedResolved;
}

function encodeToken(payload) {
  const json = JSON.stringify(payload);
  const data = Buffer.from(json, "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", inviteSecret).update(data).digest("base64url");
  return `${data}.${sig}`;
}

function decodeAndVerifyToken(token) {
  if (!token || typeof token !== "string") {
    throw Object.assign(new Error("token_missing"), { status: 401 });
  }
  const [data, sig] = token.split(".");
  if (!data || !sig) {
    throw Object.assign(new Error("token_invalid"), { status: 401 });
  }

  const expectedSig = crypto.createHmac("sha256", inviteSecret).update(data).digest("base64url");
  const sigBuffer = Buffer.from(sig);
  const expectedBuffer = Buffer.from(expectedSig);
  if (sigBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(sigBuffer, expectedBuffer)) {
    throw Object.assign(new Error("token_invalid"), { status: 401 });
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
  } catch {
    throw Object.assign(new Error("token_invalid"), { status: 401 });
  }

  const incidentId = sanitizeIncidentId(payload?.incidentId);
  const exp = Number(payload?.exp);
  if (!incidentId || !Number.isFinite(exp)) {
    throw Object.assign(new Error("token_invalid"), { status: 401 });
  }
  if (Date.now() > exp) {
    throw Object.assign(new Error("token_expired"), { status: 403 });
  }

  return { incidentId, exp, scope:payload.scope, displayId:payload.displayId };
}

function getBaseUrl(req) {
  const envUrl = String(process.env.PUBLIC_BASE_URL || "").trim();
  const origin = String(req.get("origin") || "").trim();
  if (origin) return origin.replace(/\/$/, "");
  if (envUrl) return envUrl.replace(/\/$/, "");
  const host = req.get("host");
  if (host) return `${req.protocol}://${host}`;
  return "";
}

async function appendIncidentAudit({ actionLabel, incidentId, note }, req) {
  const payload = {
    Aktion: actionLabel,
    Einsatz: incidentId,
    Notiz: note,
  };
  await appendCsvRow(INCIDENT_UPLOAD_LOG_FILE, INCIDENT_HEADERS, payload, req, {
    autoTimestampField: "Zeitpunkt",
    autoUserField: "Benutzer",
  });
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_MB * 1024 * 1024,
    files: MAX_FILES_PER_REQUEST,
  },
});

function detectKind(fileName) {
  const ext = path.extname(fileName).toLowerCase();
  if ([".jpg", ".jpeg", ".png", ".gif", ".webp"].includes(ext)) return "image";
  return "file";
}

function mimeTypeForFile(fileName) {
  const ext = path.extname(fileName).toLowerCase();
  const map = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".pdf": "application/pdf",
    ".txt": "text/plain; charset=utf-8",
  };
  return map[ext] || "application/octet-stream";
}

export function createIncidentUploadsRoutes({domain=null,requireAuth=User_requireAuth,onCommitted=()=>{}}={}){
const router=express.Router();
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const coreScope=req=>expectedScope(req.query.coreScope?{get:()=>req.query.coreScope}:req);
const parent=incidentId=>({kind:"incident",id:incidentId});
function sameScope(state,scope){
  const current=scopeOf(state);
  if(current.id!==scope.id||current.generation!==scope.generation)throw fail("Arbeitsbereich oder Startgeneration veraltet",409);
}
function checkedToken(req){
  const parsed=decodeAndVerifyToken(String(req.query?.t||req.get("x-upload-token")||""));
  if(domain){
    const scope=parsed.scope;
    if(!scope)throw fail("Upload-Einladung nicht mehr gültig",403);
    expectedScope({get:()=>JSON.stringify(scope)});
  }
  return parsed;
}
function describe(row,incidentId,scope){
  return {id:row.id,name:row.original_name,size:row.byte_count,mtime:new Date(row.created_at).getTime(),kind:detectKind(row.original_name),
    url:`/api/incidents/${encodeURIComponent(incidentId)}/uploads/${encodeURIComponent(row.id)}?coreScope=${encodeURIComponent(JSON.stringify(scope))}`};
}
async function readIncident(req,fn){
  const scope=coreScope(req);
  return domain.snapshot(async(state,read)=>{
    sameScope(state,scope);
    const [row]=await read.incidents.list({incidentId:req.params.incidentId});
    if(!row)throw fail("Einsatzstelle nicht gefunden",404);
    return fn(read,scope);
  });
}
router.post("/api/incidents/:incidentId/upload-invite", requireAuth, async (req, res) => {
  try {
    const incidentId = sanitizeIncidentId(req.params.incidentId);
    if (!incidentId) {
      return res.status(400).json({ ok: false, error: "incident_id_invalid" });
    }

    const rawTtl = req.body?.ttlMinutes;
    let ttlMinutes = DEFAULT_TTL_MIN;
    if (rawTtl !== undefined && rawTtl !== null) {
      const parsed = Number(rawTtl);
      if (Number.isFinite(parsed)) {
        ttlMinutes = Math.max(MIN_TTL_MIN, Math.min(MAX_TTL_MIN, Math.round(parsed)));
      }
    }

    const expiresAt = Date.now() + ttlMinutes * 60 * 1000;
    let scope,displayId=incidentId;
    if(domain){
      scope=expectedScope(req);
      displayId=await domain.atomic({scope,board:true},async tx=>{
        const card=await tx.incidents.item({id:incidentId});
        if(card.archived)throw fail("Einsatzstelle archiviert",409);
        if(!Number.isSafeInteger(req.body?.revision)||req.body.revision!==card.revision)throw fail("Einsatzstelle wurde bereits geändert",409);
        await tx.payloads.auditInvite({parent:parent(incidentId),actor:actorOf(req),expiresAt,parentLabel:card.humanId});
        return card.humanId;
      });
    }
    const token = encodeToken({ incidentId, exp: expiresAt,...(domain?{scope,displayId}:{}) });
    const baseUrl = getBaseUrl(req);
    if (!baseUrl) {
      return res.status(500).json({ ok: false, error: "base_url_missing" });
    }
    const uploadUrl = `${baseUrl}/m/einsatz-upload?t=${encodeURIComponent(token)}`;

    if(!domain)await appendIncidentAudit({
      actionLabel: "incident_upload_invite_created",
      incidentId,
      note: `incidentId=${incidentId}; ttlMinutes=${ttlMinutes}; expiresAt=${new Date(expiresAt).toISOString()}`,
    }, req);

    res.json({ ok: true, incidentId:displayId, expiresAt, ttlMinutes, uploadUrl });
  } catch (err) {
    if(!err.status||err.status>=500)console.error("[incident-upload] invite failed", err);
    res.status(err.status||500).json({ ok: false, error: err?.message || String(err) });
  }
});

router.get("/m/einsatz-upload", (req, res) => {
  const token = String(req.query?.t || "");
  let incidentId = "";
  let tokenValid = false;
  try {
    const parsed = checkedToken(req);
    incidentId = parsed.displayId || parsed.incidentId;
    tokenValid = true;
  } catch {
    tokenValid = false;
  }

  const escapedIncidentId = incidentId.replace(/[<>&"']/g, "");
  const html = `<!doctype html>
<html lang="de">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>EINFO Upload</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    html, body { height: 100%; margin: 0; }
    body { font-family: Arial, sans-serif; background: #f3f4f6; color: #111827; display: flex; flex-direction: column; }
    .wrap { flex: 1; display: flex; flex-direction: column; width: 100%; max-width: 560px; margin: 0 auto; padding: 16px; }
    .card { flex: 1; display: flex; flex-direction: column; background: white; border-radius: 12px; box-shadow: 0 4px 14px rgba(0,0,0,0.08); padding: 24px; }
    h2 { margin: 0 0 8px; font-size: clamp(18px, 5vw, 26px); }
    .btn { flex: 1; width: 100%; border: 0; border-radius: 12px; font-size: clamp(20px, 5.5vw, 30px); font-weight: 700; margin-top: 14px; cursor: pointer; min-height: 80px; }
    .btn-primary { background: #047857; color: white; }
    .btn-secondary { background: #0ea5e9; color: white; }
    .status { margin-top: 14px; font-size: clamp(15px, 4vw, 20px); }
    .error { color: #b91c1c; background: #fee2e2; border-radius: 8px; padding: 12px; }
    .ok { color: #065f46; background: #d1fae5; border-radius: 8px; padding: 12px; }
    .hint { color: #6b7280; font-size: clamp(13px, 3.5vw, 17px); margin-top: 4px; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <h2>EINFO Upload${escapedIncidentId ? ` – Einsatz ${escapedIncidentId}` : ""}</h2>
      <p class="hint">Fotos werden direkt nach Auswahl hochgeladen.</p>
      <div id="invalid" class="error" style="display:${tokenValid ? "none" : "block"};">Link abgelaufen/ungültig.</div>
      <div id="ui" style="display:${tokenValid ? "flex" : "none"};flex-direction:column;flex:1;">
        <input id="camera" type="file" accept="image/*" capture="environment" style="display:none" />
        <button id="cameraBtn" class="btn btn-primary" type="button">Fotos direkt aufnehmen</button>

        <input id="gallery" type="file" accept="image/*" multiple style="display:none" />
        <button id="galleryBtn" class="btn btn-secondary" type="button">Aus Galerie wählen</button>

        <div id="status" class="status"></div>
      </div>
    </div>
  </div>
  <script>
    (function(){
      const token = new URLSearchParams(window.location.search).get("t") || "";
      const camera = document.getElementById("camera");
      const gallery = document.getElementById("gallery");
      const cameraBtn = document.getElementById("cameraBtn");
      const galleryBtn = document.getElementById("galleryBtn");
      const statusEl = document.getElementById("status");

      function setStatus(text, kind) {
        statusEl.textContent = text || "";
        statusEl.className = "status" + (kind === "ok" ? " ok" : kind === "error" ? " error" : "");
      }

      async function uploadFiles(fileList) {
        if (!fileList || !fileList.length) return;
        setStatus("Upload läuft…", "");
        for (const file of fileList) {
          if (file.size > 20 * 1024 * 1024) {
            setStatus("Datei zu groß (max 20 MB). Bitte kleinere Auflösung wählen.", "error");
            return;
          }
          const fd = new FormData();
          fd.append("files", file);
          try {
            const response = await fetch("/api/incident-upload?t=" + encodeURIComponent(token), {
              method: "POST",
              body: fd,
            });
            if (response.status === 401 || response.status === 403) {
              setStatus("Link ungültig oder abgelaufen.", "error");
              return;
            }
            if (response.status === 413) {
              setStatus("Datei zu groß für den Server (max 20 MB).", "error");
              return;
            }
            if (!response.ok) {
              let msg = "Upload fehlgeschlagen";
              try {
                const data = await response.json();
                if (data?.error) msg += ": " + data.error;
              } catch { /* ignorieren */ }
              msg += " (HTTP " + response.status + ")";
              setStatus(msg, "error");
              return;
            }
            setStatus("✅ Hochgeladen: " + file.name, "ok");
          } catch (_err) {
            setStatus("Netzwerkfehler – Verbindung prüfen.", "error");
            return;
          }
        }
      }

      cameraBtn.addEventListener("click", () => camera.click());
      galleryBtn.addEventListener("click", () => gallery.click());

      camera.addEventListener("change", () => {
        uploadFiles(camera.files);
        camera.value = "";
      });

      gallery.addEventListener("change", () => {
        uploadFiles(gallery.files);
        gallery.value = "";
      });
    })();
  </script>
</body>
</html>`;

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(html);
});

router.post("/api/incident-upload", (req,res,next)=>{
  try{checkedToken(req);next();}catch(e){res.status(e.status||400).json({ok:false,error:e.message});}
}, upload.array("files", MAX_FILES_PER_REQUEST), async (req, res) => {
  try {
    const {incidentId,scope}=checkedToken(req);
    const files = Array.isArray(req.files) ? req.files : [];
    if (!files.length) {
      return res.status(400).json({ ok: false, error: "files_missing" });
    }

    if(domain){
      const actor={id:"system:incident-upload",label:"Mobiler Einsatzupload"};
      const uploaded=await domain.atomic({scope,board:true},async tx=>{
        const card=await tx.incidents.item({id:incidentId});
        if(card.archived)throw fail("Einsatzstelle archiviert",409);
        const result=[];
        for(const file of files){
          const originalName=sanitizeFileName(Buffer.from(file.originalname||"upload.bin","latin1").toString("utf8"));
          if(!originalName)throw fail("Dateiname ungültig");
          const row=await tx.payloads.publish({parent:parent(incidentId),originalName,
            source:Readable.from([file.buffer]),requestId:crypto.randomUUID(),actor,parentLabel:card.humanId});
          result.push(describe(row,incidentId,scope));
        }
        return result;
      });
      try{await onCommitted({scope,actor,result:uploaded,req});}catch(e){console.warn("[core incident upload notification]",e.message);}
      return res.json({ok:true,files:uploaded});
    }
    const incidentDir = safeJoin(INCIDENT_UPLOAD_DIR, incidentId);
    await fs.mkdir(incidentDir, { recursive: true });

    const uploaded = [];
    for (const file of files) {
      const sanitizedName = sanitizeFileName(file.originalname || file.fieldname || "upload.bin");
      if (!sanitizedName) continue;
      const uniqueName = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${sanitizedName}`;
      const targetFile = safeJoin(incidentDir, uniqueName);
      await fs.writeFile(targetFile, file.buffer);

      await appendIncidentAudit({
        actionLabel: "incident_upload_file_uploaded",
        incidentId,
        note: `incidentId=${incidentId}; filename=${uniqueName}; size=${file.size}`,
      }, req);

      uploaded.push({
        name: uniqueName,
        size: file.size,
        url: `/api/incidents/${encodeURIComponent(incidentId)}/uploads/${encodeURIComponent(uniqueName)}`,
      });
    }

    res.json({ ok: true, files: uploaded });
  } catch (err) {
    const status = Number(err?.status) || (String(err?.message).includes("expired") ? 403 : 400);
    res.status(status).json({ ok: false, error: err?.message || String(err) });
  }
});

router.get("/api/incidents/:incidentId/uploads", requireAuth, async (req, res) => {
  try {
    const incidentId = sanitizeIncidentId(req.params.incidentId);
    if (!incidentId) return res.status(400).json({ ok: false, error: "incident_id_invalid" });

    if(domain){
      const {scope,rows}=await readIncident(req,async(read,scope)=>({scope,rows:await read.payloads.list({parent:parent(req.params.incidentId)})}));
      res.set(scopeHeader,JSON.stringify(scope)).set("Cache-Control","private,no-store");
      return res.json(rows.map(row=>describe(row,req.params.incidentId,scope)));
    }
    const incidentDir = safeJoin(INCIDENT_UPLOAD_DIR, incidentId);
    let entries;
    try {
      entries = await fs.readdir(incidentDir, { withFileTypes: true });
    } catch (err) {
      if (err?.code === "ENOENT") return res.json([]);
      throw err;
    }

    const files = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const filePath = safeJoin(incidentDir, entry.name);
      const stat = await fs.stat(filePath);
      files.push({
        name: entry.name,
        size: stat.size,
        mtime: stat.mtimeMs,
        kind: detectKind(entry.name),
        url: `/api/incidents/${encodeURIComponent(incidentId)}/uploads/${encodeURIComponent(entry.name)}`,
      });
    }

    files.sort((a, b) => b.mtime - a.mtime);
    res.json(files);
  } catch (err) {
    res.status(err.status||500).json({ ok: false, error: err?.message || String(err) });
  }
});

router.get("/api/incidents/:incidentId/uploads/:filename", requireAuth, async (req, res) => {
  try {
    const incidentId = sanitizeIncidentId(req.params.incidentId);
    const safeFileName = sanitizeFileName(req.params.filename);
    if (!incidentId || !safeFileName) {
      return res.status(400).json({ ok: false, error: "invalid_parameters" });
    }

    if(domain){
      const opened=await readIncident(req,read=>read.payloads.openVerified({parent:parent(req.params.incidentId),id:req.params.filename}));
      try{
        const name=opened.ref.original_name;
        res.setHeader("X-Content-Type-Options","nosniff");
        res.setHeader("Content-Type",mimeTypeForFile(name));
        if(! /\.(jpg|jpeg|png|gif|webp|pdf|txt)$/i.test(name))res.attachment(name).type("application/octet-stream");
        await pipeline(opened.handle.createReadStream({start:0,autoClose:false}),res);
        return;
      }finally{await opened.handle.close().catch(()=>{});}
    }
    const incidentDir = safeJoin(INCIDENT_UPLOAD_DIR, incidentId);
    const filePath = safeJoin(incidentDir, safeFileName);

    try {
      await fs.access(filePath);
    } catch {
      return res.status(404).json({ ok: false, error: "not_found" });
    }

    res.setHeader("Content-Type", mimeTypeForFile(safeFileName));
    res.sendFile(filePath);
  } catch (err) {
    const status = Number(err?.status) || 500;
    res.status(status).json({ ok: false, error: err?.message || String(err) });
  }
});

// Multer-Fehlerhandler – muss als letztes vor export stehen
router.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({
        ok: false,
        error: `Datei zu groß (max ${MAX_FILE_SIZE_MB} MB)`,
        code: "FILE_TOO_LARGE",
      });
    }
    if (err.code === "LIMIT_FILE_COUNT") {
      return res.status(413).json({
        ok: false,
        error: `Zu viele Dateien (max ${MAX_FILES_PER_REQUEST})`,
        code: "TOO_MANY_FILES",
      });
    }
    return res.status(400).json({ ok: false, error: err.message, code: err.code });
  }
  res.status(500).json({ ok: false, error: err?.message || String(err) });
});

return router;
}
export default createIncidentUploadsRoutes();
