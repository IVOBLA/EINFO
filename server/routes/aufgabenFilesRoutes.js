// server/routes/aufgabenFilesRoutes.js – Task file attachments API
import express from "express";
import fsp from "fs/promises";
import path from "node:path";
import multer from "multer";
import { DATA_ROOT } from "../utils/pdfPaths.mjs";
import { withJsonFileLock } from "../utils/atomicFile.mjs";
import { appendCsvRow, resolveUserName } from "../auditLog.mjs";
import {
  AUFG_HEADERS,
  buildAufgabenLog,
  ensureAufgabenLogFile,
} from "../utils/aufgabenLog.mjs";
import {
  User_isAnyRoleOnline,
  USER_ONLINE_ROLE_ACTIVE_LIMIT_MS,
} from "../User_auth.mjs";

const router = express.Router();

// ========== Configuration ==========
const MAX_FILE_SIZE_MB = Number(process.env.AUFG_MAX_FILE_SIZE_MB) || 50;
const MAX_FILES_PER_REQUEST = Number(process.env.AUFG_MAX_FILES_PER_REQUEST) || 10;
const MAX_FILENAME_LENGTH = 120;
const BASE_DIR = path.join(DATA_ROOT, "task_files");

// ========== Security helpers ==========

/** Sanitize a filename: remove dangerous chars, trim, limit length. */
function sanitizeFileName(raw) {
  if (typeof raw !== "string") return "";
  // Remove path separators, traversal, and special chars
  let name = raw
    .replace(/[/\\]/g, "")       // no slashes
    .replace(/\.\./g, "")        // no traversal
    .replace(/[:*?"<>|]/g, "")   // no Windows-forbidden chars
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1f\x7f]/g, "") // no control chars
    .trim();

  // Collapse whitespace
  name = name.replace(/\s+/g, " ");

  if (!name || name === "." || name === "..") return "";

  // Limit length (preserve extension)
  if (name.length > MAX_FILENAME_LENGTH) {
    const ext = path.extname(name);
    const base = name.slice(0, MAX_FILENAME_LENGTH - ext.length);
    name = base + ext;
  }

  return name;
}

/**
 * Join paths safely and ensure the result is within the base directory.
 * Throws if path traversal is detected.
 */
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

// ========== Role helpers (same as aufgabenRoutes.js) ==========
const BAD = new Set(["", "NULL", "UNDEFINED", "NONE", "N/A"]);
const BOARD_ADMIN_ROLES = new Set(["LTSTB", "LTSTBSTV"]);

const normRole = (s) => {
  const v = String(s ?? "").trim().toUpperCase();
  const clean = v.replace(/[^A-Z0-9_-]/g, "");
  return BAD.has(clean) ? "" : clean;
};

function normalizeRoleList(values = []) {
  const list = [];
  const add = (value) => {
    const norm = normRole(value);
    if (norm && !list.includes(norm)) list.push(norm);
  };
  for (const entry of values) {
    if (!entry) continue;
    if (typeof entry === "string") add(entry);
    else if (typeof entry?.id === "string") add(entry.id);
    else if (typeof entry?.role === "string") add(entry.role);
  }
  return list;
}

function userRoleFromReq(req) {
  const u = req.user || {};
  const userRoles = normalizeRoleList([
    u.role,
    u?.role?.id,
    ...(Array.isArray(u.roles) ? u.roles : []),
  ]);
  const requested = normRole(req.query?.role ?? req.body?.role);
  if (requested && userRoles.includes(requested)) return requested;
  if (userRoles.length) return userRoles[0];
  return requested || normRole(req.get("X-Role-Id") || req.get("X-User-Role") || req.get("X-Auth-Role"));
}

/**
 * Resolve the target role for file operations.
 * Same logic as targetRoleOrSend in aufgabenRoutes.js but also uses
 * the :roleId URL param.
 */
function targetRoleFromParams(req, res) {
  const userRole = userRoleFromReq(req);
  const paramRole = normRole(req.params.roleId);
  const target = paramRole || userRole;

  if (!userRole) { res.status(401).json({ error: "unauthorized (no role)" }); return null; }
  if (!target) { res.status(400).json({ error: "role missing" }); return null; }
  if (target !== userRole) {
    const ltStbOnline = User_isAnyRoleOnline(
      ["LTSTB", "LTSTBSTV"],
      { activeWithinMs: USER_ONLINE_ROLE_ACTIVE_LIMIT_MS },
    );
    const s3FallbackActive = userRole === "S3" && !ltStbOnline;
    const canOverride = BOARD_ADMIN_ROLES.has(userRole) || s3FallbackActive;
    if (!canOverride) {
      res.status(403).json({ error: "forbidden (role mismatch)" });
      return null;
    }
  }
  return target;
}

// ========== Logging ==========
const AUFG_PREFIX = "Aufg";
const DATA_DIR = DATA_ROOT;

function logPath(roleId) {
  const r = String(roleId || "").toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  if (!r) throw new Error("roleId missing");
  return path.join(DATA_DIR, `${AUFG_PREFIX}_log_${r}.csv`);
}

async function appendAufgLog(roleId, { action, taskId, details }, req) {
  const LOG_FILE = logPath(roleId);
  await fsp.mkdir(path.dirname(LOG_FILE), { recursive: true });
  await ensureAufgabenLogFile(LOG_FILE);
  await appendCsvRow(
    LOG_FILE,
    AUFG_HEADERS,
    buildAufgabenLog({
      role: roleId,
      action: "edit",
      actionLabel: action,
      item: { id: taskId },
      note: details,
    }),
    req,
  );
}

// ========== Board load helper ==========
function boardPath(roleId) {
  const r = String(roleId || "").toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  if (!r) throw new Error("roleId missing");
  return path.join(DATA_DIR, `${AUFG_PREFIX}_board_${r}.json`);
}

async function loadAufgBoard(roleId) {
  try {
    const buf = await fsp.readFile(boardPath(roleId), "utf8");
    const json = JSON.parse(buf);
    return { items: Array.isArray(json?.items) ? json.items : [] };
  } catch {
    return { items: [] };
  }
}

async function saveAufgBoard(roleId, board) {
  const file = boardPath(roleId);
  const tmp = file + ".tmp-" + Date.now();
  await fsp.writeFile(tmp, JSON.stringify(board, null, 2), "utf8");
  try {
    await fsp.rename(tmp, file);
  } catch {
    await fsp.writeFile(file, await fsp.readFile(tmp, "utf8"), "utf8");
    try { await fsp.unlink(tmp); } catch { /* ignore */ }
  }
}

// ========== Multer setup ==========
const storage = multer.diskStorage({
  destination: (req, _file, cb) => {
    const role = normRole(req.params.roleId);
    const taskId = String(req.params.taskId || "").replace(/[^a-zA-Z0-9_-]/g, "");
    if (!role || !taskId) return cb(new Error("Invalid role or taskId"));
    try {
      const dir = safeJoin(BASE_DIR, role, taskId);
      fsp.mkdir(dir, { recursive: true }).then(() => cb(null, dir)).catch(cb);
    } catch (err) {
      cb(err);
    }
  },
  filename: (_req, file, cb) => {
    const name = sanitizeFileName(file.originalname);
    if (!name) return cb(new Error("Invalid filename"));
    cb(null, name);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: MAX_FILE_SIZE_MB * 1024 * 1024,
    files: MAX_FILES_PER_REQUEST,
  },
});

// ========== Param validation middleware ==========
function validateParams(req, res, next) {
  const role = normRole(req.params.roleId);
  const taskId = String(req.params.taskId || "").replace(/[^a-zA-Z0-9_-]/g, "");
  if (!role || !taskId) {
    return res.status(400).json({ ok: false, error: "invalid roleId or taskId" });
  }
  req._fileRole = role;
  req._fileTaskId = taskId;
  next();
}

// ========== Routes ==========

// LIST files
router.get("/:roleId/:taskId/files", validateParams, async (req, res) => {
  const role = targetRoleFromParams(req, res);
  if (!role) return;
  try {
    const dir = safeJoin(BASE_DIR, req._fileRole, req._fileTaskId);
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch (err) {
      if (err.code === "ENOENT") return res.json([]);
      throw err;
    }
    const files = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      try {
        const filePath = safeJoin(dir, entry.name);
        const stat = await fsp.stat(filePath);
        files.push({ name: entry.name, size: stat.size, mtimeMs: stat.mtimeMs });
      } catch { /* skip unreadable files */ }
    }
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    res.json(files);
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ ok: false, error: err.message });
    res.status(500).json({ ok: false, error: err.message });
  }
});

// UPLOAD files (multipart)
router.post("/:roleId/:taskId/files", validateParams, (req, res, next) => {
  const role = targetRoleFromParams(req, res);
  if (!role) return;
  req._resolvedRole = role;
  next();
}, upload.array("files", MAX_FILES_PER_REQUEST), async (req, res) => {
  try {
    const uploaded = (req.files || []).map((f) => ({ name: f.filename, size: f.size }));
    // Log each upload
    for (const f of uploaded) {
      await appendAufgLog(req._fileRole, {
        action: "Datei hochgeladen",
        taskId: req._fileTaskId,
        details: `name=${f.name}, size=${f.size}`,
      }, req);
    }
    res.json({ ok: true, uploaded });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// DOWNLOAD / OPEN file
router.get("/:roleId/:taskId/files/:fileName", validateParams, async (req, res) => {
  const role = targetRoleFromParams(req, res);
  if (!role) return;
  const rawName = req.params.fileName;
  const safeName = sanitizeFileName(rawName);
  if (!safeName || safeName !== rawName) {
    return res.status(400).json({ ok: false, error: "invalid filename" });
  }
  try {
    const filePath = safeJoin(BASE_DIR, req._fileRole, req._fileTaskId, safeName);
    await fsp.access(filePath);
    await appendAufgLog(req._fileRole, {
      action: "Datei geoeffnet",
      taskId: req._fileTaskId,
      details: `name=${safeName}`,
    }, req);
    res.download(filePath, safeName);
  } catch (err) {
    if (err.status === 400 || err.code === "ENOENT") {
      return res.status(404).json({ ok: false, error: "file not found" });
    }
    res.status(500).json({ ok: false, error: err.message });
  }
});

// DELETE file
router.delete("/:roleId/:taskId/files/:fileName", validateParams, async (req, res) => {
  const role = targetRoleFromParams(req, res);
  if (!role) return;
  const rawName = req.params.fileName;
  const safeName = sanitizeFileName(rawName);
  if (!safeName || safeName !== rawName) {
    return res.status(400).json({ ok: false, error: "invalid filename" });
  }
  try {
    const filePath = safeJoin(BASE_DIR, req._fileRole, req._fileTaskId, safeName);
    await fsp.unlink(filePath);
    await appendAufgLog(req._fileRole, {
      action: "Datei geloescht",
      taskId: req._fileTaskId,
      details: `name=${safeName}`,
    }, req);
    res.json({ ok: true });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ ok: false, error: err.message });
    if (err.code === "ENOENT") return res.status(404).json({ ok: false, error: "file not found" });
    res.status(500).json({ ok: false, error: err.message });
  }
});

// DELETE TASK (with status restriction: only "Neu")
router.delete("/:roleId/:taskId", validateParams, async (req, res) => {
  const role = targetRoleFromParams(req, res);
  if (!role) return;
  const taskId = req._fileTaskId;
  try {
    // Prüfen + Entfernen unter der Board-Sperre (gemeinsam mit allen Schreibern von Aufg_board_*.json)
    const result = await withJsonFileLock(boardPath(req._fileRole), async () => {
      const board = await loadAufgBoard(req._fileRole);
      const items = Array.isArray(board.items) ? board.items : [];
      const idx = items.findIndex((x) => (x?.id ?? x?._id ?? x?.key) === taskId);
      if (idx < 0) return { notFound: true };

      const task = items[idx];
      const status = String(task.status || "");
      if (status !== "Neu") return { forbiddenStatus: status };

      // Remove task from board
      board.items = items.filter((_, i) => i !== idx);
      await saveAufgBoard(req._fileRole, board);
      return { task };
    });
    if (result.notFound) return res.status(404).json({ ok: false, error: "task not found" });
    if (result.forbiddenStatus !== undefined) {
      const status = result.forbiddenStatus;
      await appendAufgLog(req._fileRole, {
        action: "Loeschen verweigert",
        taskId,
        details: `status=${status}`,
      }, req);
      return res.status(409).json({
        ok: false,
        error: "TASK_DELETE_FORBIDDEN_STATUS",
        status,
      });
    }

    // Remove task files folder
    try {
      const taskDir = safeJoin(BASE_DIR, req._fileRole, taskId);
      await fsp.rm(taskDir, { recursive: true, force: true });
    } catch { /* folder may not exist */ }

    await appendAufgLog(req._fileRole, {
      action: "Aufgabe geloescht",
      taskId,
      details: "",
    }, req);

    res.json({ ok: true });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ ok: false, error: err.message });
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Multer error handler
router.use((err, _req, res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({ ok: false, error: `File too large (max ${MAX_FILE_SIZE_MB} MB)` });
    }
    if (err.code === "LIMIT_FILE_COUNT") {
      return res.status(413).json({ ok: false, error: `Too many files (max ${MAX_FILES_PER_REQUEST})` });
    }
    return res.status(400).json({ ok: false, error: err.message });
  }
  next(err);
});

export default router;
