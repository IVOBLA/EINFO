// server/audioFileService.js
//
// Audiodateien (Funk-Mitschnitte, Handy-Sprachmemos) -> Text zum Übernehmen.
//   Upload -> ffmpeg (16 kHz mono WAV) -> Aufteilung an Sprechpausen (~60 s)
//   -> Abschnitte mit NIEDRIGER Priorität durch die Whisper-Warteschlange (Diktat hat Vorrang)
// Aufträge liegen nur im Arbeitsspeicher (1 h nach Fertigstellung weg); die Audiodatei wird sofort gelöscht.

import { spawn } from "child_process";
import crypto from "crypto";
import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";
import { JobQueue } from "./utils/jobQueue.js";
import { makeWav16kMono, splitAtSilence, wavDataOffset } from "./utils/wav.js";

export const AUDIO_EXTENSIONS = new Set([
  ".wav", ".mp3", ".m4a", ".aac", ".ogg", ".oga", ".opus", ".flac", ".wma", ".amr", ".3gp", ".mp4", ".webm", ".mka", ".caf",
]);
export const isAllowedAudioName = (name) => AUDIO_EXTENSIONS.has(path.extname(String(name || "")).toLowerCase());

const FFMPEG_TIMEOUT_MS = 5 * 60_000;
const JOB_TTL_MS = 60 * 60_000;
const fail = (status, message) => Object.assign(new Error(message), { status });

export function createAudioFileService({ whisper, getConfig, env = process.env, spawnFn = spawn, logger = console, segmentSeconds = 60 }) {
  const ffmpegBin = env.FFMPEG_BIN || "ffmpeg";
  const workDir = path.join(os.tmpdir(), "einfo-audio");
  const jobs = new Map();
  const runQueue = new JobQueue({ concurrency: 1, maxQueue: 3 });
  let ffmpegCache = { at: 0, ok: false };

  function ensureWorkDir() {
    fs.mkdirSync(workDir, { recursive: true, mode: 0o700 });
    return workDir;
  }

  /** Reste früherer Läufe (Absturz) entfernen */
  function cleanLeftovers() {
    try { for (const f of fs.readdirSync(ensureWorkDir())) fs.rmSync(path.join(workDir, f), { force: true }); } catch { /* egal */ }
  }

  async function ffmpegAvailable() {
    if (Date.now() - ffmpegCache.at < 60_000) return ffmpegCache.ok;
    const ok = await new Promise((resolve) => {
      try {
        const p = spawnFn(ffmpegBin, ["-version"], { stdio: "ignore" });
        p.on("error", () => resolve(false));
        p.on("exit", (code) => resolve(code === 0));
      } catch { resolve(false); }
    });
    ffmpegCache = { at: Date.now(), ok };
    return ok;
  }

  function convert(input, output, maxSec) {
    return new Promise((resolve, reject) => {
      const args = [
        "-hide_banner", "-nostdin", "-loglevel", "error", "-y",
        "-protocol_whitelist", "file", "-i", input,
        "-vn", "-t", String(maxSec + 1), "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", "-f", "wav", output,
      ];
      const p = spawnFn(ffmpegBin, args, { stdio: ["ignore", "ignore", "pipe"] });
      try { os.setPriority(p.pid, 10); } catch { /* egal */ }
      let err = "";
      p.stderr?.on("data", (d) => { err = (err + d).slice(-400); });
      const t = setTimeout(() => { try { p.kill("SIGKILL"); } catch { /* weg */ } }, FFMPEG_TIMEOUT_MS);
      p.on("error", (e) => { clearTimeout(t); reject(fail(503, `ffmpeg nicht verfügbar: ${e.message}`)); });
      p.on("exit", (code) => {
        clearTimeout(t);
        if (code === 0) resolve();
        else reject(fail(400, "Datei konnte nicht gelesen werden (kein gültiges Audioformat?)"));
      });
    });
  }

  async function run(job) {
    const out = `${job.tmpPath}.wav`;
    try {
      if (job.cancelled) return;
      const checkPermission=async()=>{
        const cfg=await getConfig();
        if(job.authorize&&(!cfg.whisper.enabled||!job.authorize(cfg)))throw fail(403,"Audiodateien sind für Ihre Rolle nicht mehr freigegeben");
        return cfg;
      };
      const maxSec = (await checkPermission()).files.maxMinutes * 60;
      job.status = "converting";
      await convert(job.tmpPath, out, maxSec);
      const wav = await fsp.readFile(out);
      const off = wavDataOffset(wav);
      if (off < 0) throw fail(400, "Datei enthält keine Audiodaten");
      const bytes = wav.length - off - ((wav.length - off) % 2);
      const pcm = new Int16Array(wav.buffer.slice(wav.byteOffset + off, wav.byteOffset + off + bytes));
      job.seconds = Math.round((pcm.length / 16000) * 10) / 10;
      if (job.seconds > maxSec) throw fail(413, `Aufnahme zu lang (max. ${(await getConfig()).files.maxMinutes} Minuten)`);
      if (job.seconds < 0.5) throw fail(400, "Aufnahme zu kurz");

      const segments = splitAtSilence(pcm, { targetSec: segmentSeconds });
      job.progress = { done: 0, total: segments.length };
      job.status = "transcribing";
      const texts = [];
      for (const [a, b] of segments) {
        if (job.cancelled) return;
        await checkPermission();
        texts.push(await whisper.transcribe(makeWav16kMono(pcm.subarray(a, b)), { low: true, authorize:job.authorize }));
        job.progress.done++;
      }
      job.text = texts.filter(Boolean).join(" ");
      job.status = "done";
    } catch (e) {
      if (job.cancelled) return;
      job.status = "error";
      job.error = e?.message || "Erkennung fehlgeschlagen";
      logger.warn?.("[speech] Audiodatei fehlgeschlagen:", job.error);
    } finally {
      job.finishedAt = Date.now();
      delete job.authorize;
      fsp.rm(job.tmpPath, { force: true }).catch(() => {});
      fsp.rm(out, { force: true }).catch(() => {});
    }
  }

  const view = (j) => ({
    id: j.id, name: j.name, status: j.status, progress: j.progress, seconds: j.seconds ?? null,
    text: j.status === "done" ? j.text : undefined, error: j.status === "error" ? j.error : undefined,
  });

  function submit({ userId, tmpPath, name, authorize }) {
    for (const j of jobs.values()) {
      if (j.userId === userId && (j.status === "queued" || j.status === "converting" || j.status === "transcribing")) {
        throw fail(429, "Es läuft bereits eine Audiodatei – bitte warten oder abbrechen");
      }
    }
    // Voll? Dann ablehnen, BEVOR ein Auftrag registriert wird (Aufrufer löscht die hochgeladene Datei)
    const { running, waiting } = runQueue.stats;
    if (running >= runQueue.concurrency && waiting >= runQueue.maxQueue) {
      throw fail(429, "Zu viele Audiodateien in Bearbeitung – bitte später versuchen");
    }
    const job = {
      id: crypto.randomBytes(12).toString("hex"), userId, name: String(name || "Audio").slice(0, 120), tmpPath,
      authorize, status: "queued", progress: { done: 0, total: 0 }, text: "", error: "", cancelled: false, createdAt: Date.now(), finishedAt: null,
    };
    jobs.set(job.id, job);
    // run() fängt Fehler selbst ab; sollte der Auftrag trotzdem nie laufen, wird er sauber beendet (Datei löschen)
    runQueue.push(() => run(job)).catch((e) => {
      job.status = "error"; job.error = e?.message || "Auftrag konnte nicht gestartet werden"; job.finishedAt = Date.now();
      delete job.authorize;
      fsp.rm(job.tmpPath, { force: true }).catch(() => {});
    });
    return view(job);
  }

  /** Letzter (noch vorhandener) Auftrag des Benutzers – ermöglicht Fortsetzen nach Seitenwechsel/Neuladen */
  function latestFor(userId) {
    let last = null;
    for (const j of jobs.values()) if (j.userId === userId && (!last || j.createdAt >= last.createdAt)) last = j;
    return last ? view(last) : null;
  }

  const own = (id, userId) => { const j = jobs.get(id); return j && j.userId === userId ? j : null; };
  const get = (id, userId) => { const j = own(id, userId); return j ? view(j) : null; };
  function remove(id, userId) {
    const j = own(id, userId);
    if (!j) return false;
    j.cancelled = true;
    if (j.status === "queued") fsp.rm(j.tmpPath, { force: true }).catch(() => {});
    jobs.delete(id);
    return true;
  }

  const timer = setInterval(() => {
    const now = Date.now();
    for (const [id, j] of jobs) if (j.finishedAt && now - j.finishedAt > JOB_TTL_MS) jobs.delete(id);
  }, 10 * 60_000);
  timer.unref?.();

  cleanLeftovers();
  return { ensureWorkDir, workDir: () => ensureWorkDir(), ffmpegAvailable, submit, get, latestFor, remove, stats: () => ({ jobs: jobs.size, ...runQueue.stats }) };
}
