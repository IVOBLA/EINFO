import fsPromises from "node:fs/promises";
import path from "node:path";
// Gemeinsame Sperre/atomares Schreiben mit dem Kanban-Server (gleiche Lock-Datei <board>.lock)
import { withJsonFileLock, writeFileAtomic } from "../../server/utils/atomicFile.mjs";

/**
 * Sperre für Read-Modify-Write auf ein Aufgaben-Board. Prozessübergreifend dieselbe
 * Lock-Datei wie im Kanban-Server (tasksService.withAufgBoardLock / aufgabenRoutes).
 * Wer die Sperre hält, ruft readAufgBoardFile mit { locked: true } auf.
 */
export function withAufgBoardFileLock(filePath, fn) {
  return withJsonFileLock(filePath, fn);
}

export function normalizeAufgBoard(raw) {
  if (Array.isArray(raw)) return { items: raw };
  if (!raw || typeof raw !== "object") throw new Error("Ungültiges Aufgabenboard");
  if (Array.isArray(raw.items)) return raw;
  if (!Object.hasOwn(raw, "items")) return { ...raw, items: [] }; // Legacy-Initialboard
  throw new Error("Ungültiges Aufgabenboard: items muss Array sein");
}

export function validateAufgBoard(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Board muss Objekt sein" };
  }
  if (!Array.isArray(raw.items)) {
    return { ok: false, error: "items muss Array sein" };
  }
  return { ok: true };
}

function buildBoardErrorMessage(filePath, roleId, message) {
  const fileName = path.basename(filePath);
  const roleLabel = roleId || "UNBEKANNT";
  return `Aufgabenboard ${fileName} (${roleLabel}): ${message}`;
}

async function backupBoardFile(filePath) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupPath = `${filePath}.bak-${stamp}`;
  await fsPromises.copyFile(filePath, backupPath);
}

export async function readAufgBoardFile(
  filePath,
  { roleId, logError, writeBack = true, backupOnChange = true, locked = false } = {}
) {
  let rawText;
  let parsed;
  let fileExists = true;

  try {
    rawText = await fsPromises.readFile(filePath, "utf8");
    parsed = JSON.parse(rawText);
  } catch (err) {
    if (err?.code === "ENOENT") {
      fileExists = false;
    } else {
      if (logError) {
        logError(buildBoardErrorMessage(filePath, roleId, "JSON nicht lesbar"), {
          error: String(err?.message || err)
        });
      }
      throw err;
    }
  }

  const normalized = fileExists ? normalizeAufgBoard(parsed) : { items: [] };
  const validation = parsed === undefined ? { ok: false } : validateAufgBoard(parsed);

  if (parsed !== undefined && !validation.ok && logError) {
    logError(buildBoardErrorMessage(filePath, roleId, validation.error));
  }

  // Zurückschreiben nur, wenn die Datei fehlt oder lesbar, aber im falschen Format ist.
  // NIE bei nicht lesbarer Datei: das kann ein Lesezeitpunkt mitten in einem fremden
  // Schreibvorgang sein – ein leeres Board zurückzuschreiben löschte sonst alle Aufgaben.
  const shouldPersist = writeBack && (!fileExists || (parsed !== undefined && !validation.ok));
  if (!shouldPersist) return normalized;

  const persist = async () => {
    // unter der Sperre erneut prüfen: ein anderer Schreiber kann die Datei inzwischen angelegt
    // bzw. korrigiert haben – dann dessen Stand verwenden statt ihn zu überschreiben
    let currentText = null;
    let current;
    try {
      currentText = await fsPromises.readFile(filePath, "utf8");
      current = JSON.parse(currentText);
    } catch (err) {
      if (err?.code !== "ENOENT") throw err; // niemals leeres Ersatzboard liefern
    }
    if (current !== undefined && validateAufgBoard(current).ok) return current;
    const next = currentText === null ? { items: [] } : normalizeAufgBoard(current);
    if (backupOnChange && currentText != null) {
      try {
        await backupBoardFile(filePath);
      } catch (err) {
        if (logError) {
          logError(buildBoardErrorMessage(filePath, roleId, "Backup fehlgeschlagen"), {
            error: String(err?.message || err)
          });
        }
        throw err;
      }
    }
    await writeFileAtomic(filePath, JSON.stringify(next, null, 2), "utf8");
    return next;
  };
  return locked ? persist() : withAufgBoardFileLock(filePath, persist);
}

// Atomar (Temp-Datei + rename): Leser im Server/Worker sehen nie eine halbe Datei.
// Für Read-Modify-Write muss der Aufrufer withAufgBoardFileLock halten.
export async function writeAufgBoardFile(filePath, board) {
  const normalized = normalizeAufgBoard(board);
  await writeFileAtomic(filePath, JSON.stringify(normalized, null, 2), "utf8");
  return normalized;
}
