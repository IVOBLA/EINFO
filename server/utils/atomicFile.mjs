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
 * Grundsatz dieser Datei: VERFÜGBARKEIT VOR PERFEKTION. Die Protokollfunktion
 * ist zentral; weder die Sperre noch die Backup-Kopie dürfen sie je blockieren.
 */
import fsp from "fs/promises";
import path from "path";
import { fileMutex } from "./fileMutex.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Schreibt atomar: erst in eine Temp-Datei im selben Verzeichnis, dann rename().
 * Leser sehen immer entweder den alten oder den neuen vollständigen Inhalt.
 */
export async function writeFileAtomic(file, data, enc = "utf8") {
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  let fh;
  try {
    fh = await fsp.open(tmp, "w");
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
    await writeFileAtomic(backupPath(file), text, "utf8");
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
export async function readJsonArrayWithBackup(file, { restore = false, ...opts } = {}) {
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
    }
  }
  return fromBak;
}

/**
 * Prozessübergreifende Sperre über eine Lock-Datei (O_EXCL), FAIL-OPEN:
 * Kann die Sperre nicht erlangt werden (Timeout, Rechte-/Dateisystemfehler),
 * läuft fn trotzdem – mit Warnung im Log. Die Sperre verhindert Lost Updates,
 * darf aber nie die Protokollfunktion blockieren.
 * Notschalter: Umgebungsvariable PROTOCOL_FILE_LOCK=off deaktiviert die Datei-Sperre.
 * Veraltete Sperren (Prozess abgestürzt) werden nach staleMs übernommen.
 */
export async function withFileLock(lockFile, fn, { timeoutMs = 5_000, staleMs = 15_000, pollMs = 25 } = {}) {
  if (String(process.env.PROTOCOL_FILE_LOCK || "").toLowerCase() === "off") return fn();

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
        console.warn(`[atomicFile] Sperre ${lockPath} nicht möglich (${err?.code || err?.message}) – fahre ohne Sperre fort`);
        return fn();
      }
      try {
        const st = await fsp.stat(lockPath);
        if (Date.now() - st.mtimeMs > staleMs) {
          // Nur entfernen, wenn es unverändert dieselbe (veraltete) Sperre ist – nicht die
          // frische Sperre eines Dritten, der sie gerade übernommen hat.
          const st2 = await fsp.stat(lockPath).catch(() => null);
          if (st2 && st2.ino === st.ino && st2.mtimeMs === st.mtimeMs) {
            console.warn(`[atomicFile] Veraltete Sperre ${lockPath} wird übernommen`);
            await fsp.unlink(lockPath).catch(() => {});
          }
          continue;
        }
      } catch {
        continue; // Sperre wurde inzwischen freigegeben
      }
      if (Date.now() - startedAt > timeoutMs) {
        console.warn(`[atomicFile] Sperre ${lockPath} nach ${timeoutMs} ms nicht erhalten – fahre ohne Sperre fort`);
        return fn();
      }
      await sleep(pollMs);
    }
  }

  // Heartbeat: eine laufende (lange) Operation gilt nie als "veraltet"
  const heartbeat = setInterval(() => {
    const now = new Date();
    fsp.utimes(lockPath, now, now).catch(() => {});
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
