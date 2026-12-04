import fs from "fs/promises";
import { constants as fsConstants } from "node:fs";
import path from "path";
import crypto from "node:crypto";

import { isMailLoggingEnabled as defaultMailLoggingEnabled, logMailEvent as defaultLogMailEvent } from "./mailLogger.mjs";

const MAIL_MODE_ALIASES = new Map([
  ["time", "time"],
  ["uhrzeit", "time"],
  ["clock", "time"],
  ["daily", "time"],
  ["daily-at", "time"],
  ["interval", "interval"],
]);

export function normalizeMailMode(value) {
  if (typeof value !== "string") return "interval";
  const normalized = value.trim().toLowerCase();
  if (MAIL_MODE_ALIASES.has(normalized)) return MAIL_MODE_ALIASES.get(normalized);
  return "interval";
}

export function normalizeTimeOfDay(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!match) return null;
  const hh = match[1].padStart(2, "0");
  const mm = match[2].padStart(2, "0");
  return `${hh}:${mm}`;
}

export function sanitizeMailScheduleEntry(entry, { defaultIntervalMinutes, minIntervalMinutes }) {
  const mode = normalizeMailMode(entry?.mode);
  const intervalRaw = Number(
    entry?.intervalMinutes ?? entry?.interval ?? defaultIntervalMinutes
  );
  const intervalMinutes = Number.isFinite(intervalRaw)
    ? Math.max(minIntervalMinutes, Math.floor(intervalRaw))
    : defaultIntervalMinutes;

  const textRaw = typeof entry?.text === "string"
    ? entry.text
    : (typeof entry?.body === "string" ? entry.body : "");

  return {
    id: typeof entry?.id === "string" && entry.id.trim() ? entry.id.trim() : crypto.randomUUID(),
    label: typeof entry?.label === "string" ? entry.label.trim() : "",
    to: typeof entry?.to === "string" ? entry.to.trim() : "",
    subject: typeof entry?.subject === "string" ? entry.subject.trim() : "",
    text: typeof textRaw === "string" ? textRaw : "",
    attachmentPath: typeof entry?.attachmentPath === "string" ? entry.attachmentPath.trim() : "",
    mode,
    intervalMinutes,
    timeOfDay: mode === "time" ? normalizeTimeOfDay(entry?.timeOfDay ?? entry?.time ?? entry?.clock) : null,
    enabled: entry?.enabled === false ? false : true,
    lastSentAt: (() => {
      if (entry?.lastSentAt == null) return null;
      const ts = Number(entry.lastSentAt);
      return Number.isFinite(ts) && ts > 0 ? ts : null;
    })(),
  };
}

export function validateMailScheduleEntry(entry, { minIntervalMinutes }) {
  if (!entry.to) return "Empfängeradresse fehlt.";
  if (!entry.subject) return "Betreff fehlt.";
  if (!String(entry.text || "").trim()) return "Mailtext fehlt.";
  if (entry.mode === "time" && !entry.timeOfDay) return "Uhrzeit im Format HH:MM benötigt.";
  if (entry.mode === "interval") {
    const minutes = Number(entry.intervalMinutes);
    if (!Number.isFinite(minutes) || minutes < minIntervalMinutes) {
      return `Intervall muss mindestens ${minIntervalMinutes} Minute(n) betragen.`;
    }
  }
  return null;
}

export function shouldSendMailNow(entry, { now = Date.now(), defaultIntervalMinutes, minIntervalMinutes }) {
  if (!entry?.enabled) return false;
  if (!entry.to || !entry.subject || !String(entry.text || "").trim()) return false;
  const normalizedMode = normalizeMailMode(entry.mode);
  if (normalizedMode === "time") {
    const timeValue = normalizeTimeOfDay(entry.timeOfDay);
    if (!timeValue) return false;
    const [hh, mm] = timeValue.split(":").map((v) => Number(v));
    const target = new Date(now);
    target.setHours(hh, mm, 0, 0);
    const targetMs = target.getTime();
    const last = Number(entry.lastSentAt);
    if (now >= targetMs && (!Number.isFinite(last) || last < targetMs)) return true;
    return false;
  }

  const intervalMinutes = Number.isFinite(Number(entry.intervalMinutes))
    ? Math.max(minIntervalMinutes, Math.floor(entry.intervalMinutes))
    : defaultIntervalMinutes;
  const intervalMs = intervalMinutes * 60_000;
  const last = Number(entry.lastSentAt);
  if (!Number.isFinite(last)) return true;
  return now - last >= intervalMs;
}

export function resolveAttachmentPath(dataDir, filePath) {
  const cleaned = typeof filePath === "string" ? filePath.trim() : "";
  if (!cleaned) return null;

  const baseDir = path.resolve(dataDir);
  const resolved = path.isAbsolute(cleaned)
    ? path.normalize(cleaned)
    : path.resolve(baseDir, cleaned);

  const relative = path.relative(baseDir, resolved);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    return null;
  }

  return resolved;
}

export async function buildScheduledMailAttachments(
  dataDir,
  entry,
  { onMissingAttachment,resolveCentralFile } = {},
) {
  const resolved = resolveAttachmentPath(dataDir, entry?.attachmentPath || "");
  if (!resolved) return [];
  try {
    const relative=path.relative(dataDir,resolved).split(path.sep).join("/");
    if(relative.startsWith("files/")){
      if(!resolveCentralFile)throw Error("Dateiablage nicht verfügbar");
      return [await resolveCentralFile(relative.slice("files/".length))];
    }
    await fs.access(resolved, fsConstants.R_OK);
    const content = await fs.readFile(resolved);
    const filename = path.basename(resolved) || "Anhang";
    return [{ filename, content }];
  } catch (error) {
    await onMissingAttachment?.(resolved, error);
    return null;
  }
}

async function sendScheduledMail(entry, { dataDir, sendMail, logMailEvent, isMailLoggingEnabled, resolveCentralFile }) {
  const rawAttachmentPath = (entry?.attachmentPath || "").trim();

  if (rawAttachmentPath) {
    const resolved = resolveAttachmentPath(dataDir, rawAttachmentPath);

    if (!resolved) {
      if (isMailLoggingEnabled) {
        await logMailEvent("ATTACHMENT_MISSING: Geplanter Mail-Anhang fehlt oder ist nicht lesbar", {
          id: entry.id,
          label: entry.label,
          to: entry.to,
          subject: entry.subject,
          attachmentPath: rawAttachmentPath,
          resolvedPath: null,
          code: "INVALID_PATH",
        });
      }
      return false;
    }

    let centralAttachment=null;
    const relative=path.relative(dataDir,resolved).split(path.sep).join("/");
    try {
      if(relative.startsWith("files/")){
        // File-system object names are never an alternative route around SQL ACLs.
        if(!resolveCentralFile)throw Object.assign(Error("Dateiablage nicht verfügbar"),{code:"EINFO_FILE_UNAVAILABLE"});
        centralAttachment=await resolveCentralFile(relative.slice("files/".length));
      }else await fs.access(resolved, fsConstants.R_OK);
    } catch (err) {
      if (isMailLoggingEnabled) {
        await logMailEvent("ATTACHMENT_MISSING: Geplanter Mail-Anhang fehlt oder ist nicht lesbar", {
          id: entry.id,
          label: entry.label,
          to: entry.to,
          subject: entry.subject,
          attachmentPath: rawAttachmentPath,
          resolvedPath: resolved,
          code: err.code,
        });
      }
      return false;
    }

    const content = centralAttachment?.content ?? await fs.readFile(resolved);
    const filename = centralAttachment?.filename ?? (path.basename(resolved) || "Anhang");

    await sendMail({
      to: entry.to,
      subject: entry.subject || "Geplante Nachricht",
      text: entry.text || "",
      attachments: [{ filename, content }],
    });
    return true;
  }

  await sendMail({
    to: entry.to,
    subject: entry.subject || "Geplante Nachricht",
    text: entry.text || "",
    attachments: [],
  });
  return true;
}

export function createMailScheduleRunner({
  runBackground = fn => fn(),
  dataDir,
  scheduleFile,
  configStore,
  resolveCentralFile,
  defaultIntervalMinutes,
  minIntervalMinutes,
  sweepIntervalMs,
  sendMail,
  logMailEvent = defaultLogMailEvent,
  isMailLoggingEnabled = defaultMailLoggingEnabled,
  isMailConfigured,
  appendError,
  readJson,
  writeJson,
  nowProvider = () => Date.now(),
}) {
  let mailScheduleTimer = null;
  let mailScheduleRunning = false;

  const sanitize = (entry) =>
    sanitizeMailScheduleEntry(entry, { defaultIntervalMinutes, minIntervalMinutes });

  function normalize(raw) {
    if(!Array.isArray(raw))throw Object.assign(new Error("Ungültiger Zeitplan"),{status:503});
    const seen=new Set();
    return raw.map(entry=>{
      const next=sanitize(entry);
      if(seen.has(next.id))throw Object.assign(new Error("Doppelte Zeitplan-ID"),{status:503});
      seen.add(next.id);
      return next;
    });
  }
  async function readMailSchedule() {
    return normalize(configStore?await configStore.get():await readJson(scheduleFile,[]));
  }
  async function updateMailSchedule(transform,actor) {
    if(configStore)return configStore.update(raw=>normalize(transform(normalize(raw))),actor);
    // Explicit injected storage for independent runner tests, never a runtime fallback.
    const next=normalize(transform(await readMailSchedule()));
    await writeJson(scheduleFile,next);
    return next;
  }

  async function runMailScheduleSweep() {
    if (mailScheduleRunning) return;
    mailScheduleRunning = true;
    try {
      const schedules = await readMailSchedule();
      if (!schedules.length) return;
      if (!(await isMailConfigured())) return;
      const now = nowProvider();
      let changed = false;
      const outcomes = new Map();
      for (const entry of schedules) {
        const normalized = sanitize(entry);
        if (shouldSendMailNow(normalized, { now, defaultIntervalMinutes, minIntervalMinutes })) {
          try {
            const sent = await sendScheduledMail(normalized, {
              dataDir,
              resolveCentralFile,
              sendMail,
              logMailEvent,
              isMailLoggingEnabled,
            });
            if (sent) {
              normalized.lastSentAt = now;
              changed = true;
            }
          } catch (err) {
            await appendError("mail-schedule/send", err, { id: normalized.id, to: normalized.to });
          }
        }
        if(JSON.stringify(entry)!==JSON.stringify(normalized))outcomes.set(entry.id,{before:entry,after:normalized});
      }
      if (changed) {
        await updateMailSchedule(current=>current.map(entry=>{
          const result=outcomes.get(entry.id);
          return result&&JSON.stringify(result.before)===JSON.stringify(entry)?result.after:entry;
        }),"system:mail-schedule");
      }
    } finally {
      mailScheduleRunning = false;
    }
  }

  function clearMailScheduleTimer() {
    if (mailScheduleTimer) {
      clearInterval(mailScheduleTimer);
      mailScheduleTimer = null;
    }
  }

  async function startMailScheduleTimer({ immediate = false } = {}) {
    clearMailScheduleTimer();
    const runner = async () => {
      try {
        await runBackground(runMailScheduleSweep);
      } catch (err) {
        await appendError("mail-schedule/run", err);
      }
    };
    mailScheduleTimer = setInterval(runner, sweepIntervalMs);
    mailScheduleTimer.unref?.();
    if (immediate) await runner();
  }

  return {
    readMailSchedule,
    updateMailSchedule,
    runMailScheduleSweep,
    startMailScheduleTimer,
    clearMailScheduleTimer,
    sanitize,
  };
}

