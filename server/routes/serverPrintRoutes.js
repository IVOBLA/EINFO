// server/routes/serverPrintRoutes.js
import { Router } from "express";
import fs from "fs";
import path from "path";
import os from "os";
import { execFile } from "child_process";
import printer from "pdf-to-printer";
import {
  MELDUNG_PDF_DIR,
  PROTOKOLL_PDF_DIR,
  SERVER_PRINT_PDF_DIR,
  ensurePdfDirectories,
} from "../utils/pdfPaths.mjs";
import { sanitizePrinterName } from "../utils/printerUtils.mjs";
const { print: winPrint } = printer;

/**
 * Erzeugt einen Router, der PDFs direkt am Server auf den Standarddrucker schickt.
 *
 * Erwartet POST /api/print/server mit Body:
 *   { "file": "mein_protokoll.pdf" }
 *
 * Die Datei wird relativ zum Standardverzeichnis gesucht:
 *   - process.env.KANBAN_PRINT_OUTPUT_DIR
 *   - falls nicht gesetzt: process.env.PRINT_BASE_DIR
 *   - ansonsten <baseDir>/print-output (baseDir kommt aus server.js = DATA_DIR)
 */
export default function createServerPrintRoutes({ baseDir, printSubDir = "print-output" } = {}) {
  const router = Router();

  // Basisverzeichnis, in dem die druckbaren PDFs liegen
  const ROOT_BASE_DIR = baseDir ? path.resolve(baseDir) : process.cwd();
  const MELDUNG_PRINT_DIR = MELDUNG_PDF_DIR;
  const PROTOKOLL_PRINT_DIR = PROTOKOLL_PDF_DIR;
  const FALLBACK_PRINT_DIR = path.resolve(
    process.env.PRINT_BASE_DIR || path.join(ROOT_BASE_DIR, printSubDir),
  );

  const configuredPrintDir = process.env.KANBAN_PRINT_OUTPUT_DIR;
  const hasConfiguredPrintDir = typeof configuredPrintDir === "string" && configuredPrintDir.trim();

  const DEFAULT_PRINT_DIR = hasConfiguredPrintDir ? SERVER_PRINT_PDF_DIR : FALLBACK_PRINT_DIR;

  ensurePdfDirectories(DEFAULT_PRINT_DIR, MELDUNG_PRINT_DIR, PROTOKOLL_PRINT_DIR).catch((err) => {
    console.error("[server-print] failed to ensure PDF directories", err);
  });

  const SCOPE_DIRS = new Map([
    ["default", DEFAULT_PRINT_DIR],
    ["print", DEFAULT_PRINT_DIR],
    ["meldung", MELDUNG_PRINT_DIR],
    ["server", MELDUNG_PRINT_DIR],
    ["protocol", PROTOKOLL_PRINT_DIR],
    ["protokoll", PROTOKOLL_PRINT_DIR],
    ["auto", PROTOKOLL_PRINT_DIR],
  ]);

  if (FALLBACK_PRINT_DIR !== DEFAULT_PRINT_DIR) {
    SCOPE_DIRS.set("print-base", FALLBACK_PRINT_DIR);
  }

  function resolveScope(rawScope) {
    if (typeof rawScope === "string") {
      const key = rawScope.trim().toLowerCase();
      if (SCOPE_DIRS.has(key)) {
        return { key, dir: SCOPE_DIRS.get(key) };
      }
    }
    return { key: "default", dir: SCOPE_DIRS.get("default") };
  }

  /**
   * Sicherheits-Helper: liegt "child" innerhalb von "parent"?
   */
  function isPathInside(parent, child) {
    const rel = path.relative(parent, child);
    return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel);
  }

  /**
   * POST /api/print/server
   * Body: { "file": "protokoll_4711.pdf", "printer": "Laser_Stab" }
   *   printer ist optional – leer/fehlend = Standarddrucker des Systems
   */
  router.post("/", async (req, res, next) => {
    try {
      const { file } = req.body || {};

      let printerName = "";
      try {
        printerName = sanitizePrinterName(req.body?.printer);
      } catch (e) {
        return res.status(400).json({ ok: false, error: e.message });
      }

      if (!file || typeof file !== "string") {
        return res
          .status(400)
          .json({ ok: false, error: "Parameter 'file' fehlt oder ist ungültig" });
      }

      // Nur PDFs zulassen
      if (!file.toLowerCase().endsWith(".pdf")) {
        return res
          .status(400)
          .json({ ok: false, error: "Nur PDF-Dateien können gedruckt werden" });
      }

      const { key: scopeKey, dir: scopeDir } = resolveScope(req.body?.scope);

      // Absoluten Pfad bauen und auf scopeDir einschränken
      const absPath = path.resolve(scopeDir, file);

      if (!isPathInside(scopeDir, absPath)) {
        return res
          .status(400)
          .json({ ok: false, error: "Pfad ist nicht erlaubt", baseDir: scopeDir, scope: scopeKey });
      }

      if (!fs.existsSync(absPath)) {
        return res
          .status(404)
          .json({ ok: false, error: "Datei nicht gefunden", path: absPath, scope: scopeKey });
      }

      const platform = os.platform();

      // ---------------- Windows (win32) ----------------
      if (platform === "win32") {
        // pdf-to-printer → Standarddrucker, wenn kein "printer"-Name angegeben
        await winPrint(absPath, printerName ? { printer: printerName } : {});
        return res.json({
          ok: true,
          message: `Druck an ${printerName || "Standarddrucker"} unter Windows gesendet`,
          file,
          scope: scopeKey,
        });
      }

      // ---------------- Linux / macOS ----------------
      const printCommand = process.env.KANBAN_PRINT_COMMAND || "lp";

      // lp (oder alternativer Befehl) nutzt den Standarddrucker, wenn kein -d angegeben ist
      await new Promise((resolve, reject) => {
        const printArgs = printerName ? ["-d", printerName, absPath] : [absPath];
        execFile(printCommand, printArgs, (err, stdout, stderr) => {
          if (err) {
            if (err.code === "ENOENT") {
              const error = new Error(
                `Druckbefehl '${printCommand}' wurde nicht gefunden. Bitte CUPS installieren ` +
                  "oder die Umgebungsvariable KANBAN_PRINT_COMMAND auf einen gültigen Pfad setzen.",
              );
              error.code = "PRINT_COMMAND_NOT_FOUND";
              error.printCommand = printCommand;
              return reject(error);
            }

            const error = new Error(`${printCommand}-Aufruf fehlgeschlagen`);
            error.code = "PRINT_COMMAND_FAILED";
            error.stdout = stdout?.toString();
            error.stderr = stderr?.toString();
            error.printCommand = printCommand;
            error.cause = err;
            return reject(error);
          }
          resolve(stdout?.toString());
        });
      });

      return res.json({
        ok: true,
        message: `Druck an ${printerName || "Standarddrucker"} (${printCommand}) gesendet`,
        file,
        scope: scopeKey,
      });
    } catch (err) {
      return next(err); // zentrale Fehler-Middleware in server.js kümmert sich ums Logging
    }
  });

  // Kleine Info-Route zum Debuggen
  router.get("/info", (_req, res) => {
    res.json({
      ok: true,
      scopes: Object.fromEntries(SCOPE_DIRS.entries()),
      platform: os.platform(),
    });
  });

  return router;
}
