/**
 * Hilfsfunktionen für sicheren Zugriff auf gemeinsam genutzte JSON-Dateien
 * (z. B. protocol.json), die von mehreren Stellen und mehreren Prozessen
 * (Kanban-Server, Chatbot-Worker) gelesen und geschrieben werden.
 *
 * Hintergrund: fs.writeFile() kürzt die Datei zuerst auf 0 Byte und schreibt
 * dann. Ein gleichzeitig lesender Prozess sieht eine leere/halbe Datei, der
 * JSON-Parse schlägt fehl und der Aufrufer fiel bisher still auf [] zurück –
 * die Protokollübersicht zeigte "0 Einträge", und ein folgender Schreibvorgang
 * konnte die gesamte Datei durch [] + 1 Eintrag ersetzen.
 *
 * Schreibvorgänge dürfen bei fehlender Sperre nicht ungeschützt weiterlaufen.
 */
import fsp from "fs/promises";
import { constants } from "node:fs";
import path from "path";
import { fileMutex } from "./fileMutex.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Schreibt atomar: erst in eine Temp-Datei im selben Verzeichnis, dann rename().
 * Leser sehen immer entweder den alten oder den neuen vollständigen Inhalt.
 */
export async function writeFileAtomic(file, data, enc = "utf8", { mode } = {}) {
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  let fh;
  try {
    fh = await fsp.open(tmp, "wx", mode ?? 0o666);
    await fh.writeFile(data, enc);
    await fh.sync();
    await fh.close();
    fh = null;
    await fsp.rename(tmp, file);
  } catch (err) {
    if (fh) await fh.close().catch(() => {});
    await fsp.unlink(tmp).catch(() => {});
    throw err;
  }
}

export class JsonReadError extends Error {
  constructor(file, cause) {
    super(`JSON-Datei nicht lesbar: ${file} (${cause?.message || cause})`);
    this.name = "JsonReadError";
    this.file = file;
    this.cause = cause;
  }
}

/**
 * Liest eine JSON-Datei, die ein Array enthalten muss.
 * - Datei fehlt (ENOENT)            -> [] (echter Neustart ohne Daten), außer allowMissing=false
 * - leer / defekt / kein Array      -> mehrere kurze Wiederholungen, danach
 *                                      JsonReadError. NIEMALS stillschweigend [].
 */
export async function readJsonArrayStrict(file, { retries = 4, delayMs = 40, allowMissing = true } = {}) {
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const txt = await fsp.readFile(file, "utf8");
      const parsed = JSON.parse(txt);
      if (!Array.isArray(parsed)) throw new Error("Inhalt ist kein JSON-Array");
      return parsed;
    } catch (err) {
      if (err?.code === "ENOENT") {
        if (allowMissing) return [];
        throw new JsonReadError(file, err);
      }
      lastErr = err;
      if (attempt < retries) await sleep(delayMs * (attempt + 1));
    }
  }
  throw new JsonReadError(file, lastErr);
}

const backupPath = (file) => `${file}.bak`;

/**
 * Schreibt das Protokoll atomar und legt danach (best effort) eine Kopie des
 * letzten guten Stands als <datei>.bak ab. Ein Fehler beim Backup lässt den
 * eigentlichen Schreibvorgang nie scheitern.
 */
export async function writeJsonWithBackup(file, text) {
  await writeFileAtomic(file, text, "utf8");
  try {
    const dest=backupPath(file);
    const tmp=`${dest}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
    try {
      await fsp.copyFile(file,tmp,constants.COPYFILE_EXCL|constants.COPYFILE_FICLONE);
      const handle=await fsp.open(tmp,"r+");
      try{await handle.sync();}finally{await handle.close();}
      await fsp.rename(tmp,dest);
    } catch(e) { await fsp.unlink(tmp).catch(()=>{}); throw e; }
  } catch (err) {
    console.warn("[atomicFile] Backup-Kopie nicht geschrieben:", err?.message || err);
  }
}

/**
 * Wie readJsonArrayStrict, fällt aber bei defekter ODER fehlender Hauptdatei auf
 * <datei>.bak zurück, damit die Anwendung weiterläuft statt auszufallen.
 * Nur wenn weder Hauptdatei noch Backup existieren, gilt das Protokoll als leer (Neuinstallation).
 * restore=true (nur unter Sperre verwenden): stellt die Hauptdatei aus dem Backup wieder her.
 */
export async function readJsonArrayWithBackup(file, { restore = false, requireRestore = false, ...opts } = {}) {
  let primaryErr;
  try {
    // fehlende Hauptdatei NICHT sofort als [] werten: es kann ein Backup geben
    return await readJsonArrayStrict(file, { ...opts, allowMissing: false });
  } catch (err) {
    if (!(err instanceof JsonReadError)) throw err;
    primaryErr = err;
  }

  const primaryMissing = primaryErr.cause?.code === "ENOENT";
  let fromBak = null;
  let bakMissing = false;
  try {
    fromBak = await readJsonArrayStrict(backupPath(file), { retries: 1, delayMs: 20, allowMissing: false });
  } catch (bakErr) {
    bakMissing = bakErr?.cause?.code === "ENOENT";
  }

  if (!fromBak) {
    // Neuinstallation: weder Hauptdatei noch Backup vorhanden -> leeres Protokoll
    if (primaryMissing && bakMissing) return [];
    // Hauptdatei defekt und kein brauchbares Backup (oder Haupt fehlt + Backup defekt): Fehler melden, nie [] vortäuschen
    throw primaryErr;
  }

  console.error(
    `[atomicFile] ${path.basename(file)} ${primaryMissing ? "fehlt" : "defekt"} (${primaryErr.message}) – ` +
      `verwende Backup-Kopie mit ${fromBak.length} Einträgen` + (restore ? " und stelle die Datei wieder her" : "")
  );
  if (restore) {
    try {
      await writeFileAtomic(file, JSON.stringify(fromBak, null, 2), "utf8");
    } catch (e) {
      console.error("[atomicFile] Wiederherstellung fehlgeschlagen:", e?.message || e);
      if(requireRestore)throw e;
    }
  }
  return fromBak;
}

/**
 * Entfernt eine veraltete Sperre – serialisiert über <lock>.steal.
 * Nur ein Prozess gleichzeitig darf prüfen+löschen. Unter der Steal-Sperre wird die
 * Sperre erneut angesehen und nur gelöscht, wenn sie unverändert dieselbe (ino + mtime)
 * UND weiterhin veraltet ist. Eine frische Sperre eines Dritten ist weder dieselbe noch
 * veraltet und wird deshalb nie gelöscht. Solange die veraltete Datei den Pfad belegt,
 * kann niemand sonst eine neue Sperre anlegen; gelöscht wird sie nur hier.
 * Rückgabe: true, wenn die veraltete Sperre entfernt wurde.
 */
async function breakStaleLock(lockPath, observed, staleMs) {
  const stealPath = `${lockPath}.steal`;
  let stealHandle;
  try {
    stealHandle = await fsp.open(stealPath, "wx");
  } catch (err) {
    if (err?.code === "EEXIST") {
      // anderer Prozess übernimmt gerade; eine sehr alte Steal-Sperre (Absturz) räumen wir weg
      const st = await fsp.stat(stealPath).catch(() => null);
      if (st && Date.now() - st.mtimeMs > 5_000) await fsp.unlink(stealPath).catch(() => {});
    }
    return false;
  }
  try {
    const cur = await fsp.stat(lockPath).catch(() => null);
    if (cur && cur.ino === observed.ino && cur.mtimeMs === observed.mtimeMs && Date.now() - cur.mtimeMs > staleMs) {
      console.warn(`[atomicFile] Veraltete Sperre ${lockPath} wird übernommen`);
      await fsp.unlink(lockPath).catch(() => {});
      return true;
    }
    return false;
  } finally {
    await stealHandle.close().catch(() => {});
    await fsp.unlink(stealPath).catch(() => {});
  }
}

/**
 * Prozessübergreifende Sperre (O_EXCL). Bei Fehler oder Timeout wird der
 * Schreibvorgang abgebrochen, damit keine konkurrierenden Updates verloren gehen.
 * Veraltete Sperren (Prozess abgestürzt) werden nach staleMs übernommen.
 */
export async function withFileLock(lockFile, fn, { timeoutMs = 5_000, staleMs = 15_000, pollMs = 25 } = {}) {

  const lockPath = path.resolve(lockFile);
  // Eindeutiges Token: nur die eigene Sperre darf wieder freigegeben werden
  const token = `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const startedAt = Date.now();
  let handle = null;
  while (!handle) {
    try {
      handle = await fsp.open(lockPath, "wx");
      await handle.writeFile(`${token} ${new Date().toISOString()}\n`).catch(() => {});
    } catch (err) {
      if (err?.code !== "EEXIST") {
        throw Object.assign(new Error("Dateisperre nicht verfügbar", { cause: err }), { status: 503, code: "LOCK_UNAVAILABLE" });
      }
      try {
        const st = await fsp.stat(lockPath);
        if (Date.now() - st.mtimeMs > staleMs) {
          // Übernahme einer veralteten Sperre läuft serialisiert (siehe breakStaleLock)
          if (await breakStaleLock(lockPath, st, staleMs)) continue;
        }
      } catch (err) {
        if (err?.code !== "ENOENT") throw Object.assign(new Error("Dateisperre nicht prüfbar", { cause: err }), { status: 503, code: "LOCK_UNAVAILABLE" });
      }
      if (Date.now() - startedAt > timeoutMs) {
        throw Object.assign(new Error("Dateisperre belegt; bitte erneut versuchen"), { status: 503, code: "LOCK_TIMEOUT" });
      }
      await sleep(pollMs);
    }
  }

  // Heartbeat: eine laufende (lange) Operation gilt nie als "veraltet"
  const heartbeat = setInterval(() => {
    const now = new Date();
    // Touch the opened inode, not a possibly replaced lock pathname.
    handle.utimes(now, now).catch(() => {});
  }, Math.max(50, Math.floor(staleMs / 3)));
  heartbeat.unref?.();

  try {
    return await fn();
  } finally {
    clearInterval(heartbeat);
    await handle.close().catch(() => {});
    // nur die EIGENE Sperre löschen (Token vergleichen)
    const current = await fsp.readFile(lockPath, "utf8").catch(() => null);
    if (current !== null && current.startsWith(token)) {
      await fsp.unlink(lockPath).catch(() => {});
    }
  }
}

/**
 * Serialisiert Read-Modify-Write auf protocol.json:
 * - im eigenen Prozess über fileMutex("protocol")
 * - zwischen Prozessen (Server <-> Chatbot-Worker) über <datei>.lock
 */
export function withProtocolLock(jsonFile, fn) {
  return fileMutex.withLock("protocol", () => withFileLock(`${jsonFile}.lock`, fn));
}

/**
 * Serialisiert Read-Modify-Write auf eine beliebige JSON-Datei (z. B. Aufg_board_<ROLLE>.json):
 * - im eigenen Prozess über fileMutex (Schlüssel = absoluter Dateipfad)
 * - zwischen Prozessen (Kanban-Server <-> Chatbot-Worker/Simulation) über <datei>.lock
 * Bei fehlender Sperre wird die Änderung abgelehnt.
 */
export function withJsonFileLock(file, fn, opts) {
  const abs = path.resolve(file);
  return fileMutex.withLock(`file:${abs}`, () => withFileLock(`${abs}.lock`, fn, opts));
}
