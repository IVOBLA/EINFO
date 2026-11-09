// utils/printerUtils.mjs
// Gemeinsame Helfer für die Druckerauswahl (Admin-Panel, PDF-Druck, Zeilendruck)

import { execFile } from "child_process";
import os from "os";
import printer from "pdf-to-printer";

// CUPS-/Windows-Druckernamen: keine führenden "-" (würden als Option interpretiert),
// keine Steuerzeichen, max. 127 Zeichen. Leer = Systemstandard.
const PRINTER_NAME_RE = /^[^\s\-\/\\#\x00-\x1f][^\x00-\x1f\/\\#]{0,126}$/;

export function sanitizePrinterName(value) {
  if (value === null || value === undefined) return "";
  const name = String(value).trim();
  if (!name) return "";
  if (!PRINTER_NAME_RE.test(name)) {
    const err = new Error(`Ungültiger Druckername: "${name}"`);
    err.code = "INVALID_PRINTER_NAME";
    throw err;
  }
  return name;
}

/**
 * Liefert die am Server eingerichteten Drucker.
 * Linux/macOS: "lpstat -e" (CUPS-Warteschlangen) + "lpstat -d" (Standard)
 * Windows:     pdf-to-printer getPrinters()
 */
export async function listSystemPrinters() {
  if (os.platform() === "win32") {
    const list = await printer.getPrinters();
    let def = null;
    try { def = (await printer.getDefaultPrinter())?.name ?? null; } catch { /* optional */ }
    return { printers: list.map((p) => p.name).filter(Boolean), defaultPrinter: def };
  }

  const run = (args) => new Promise((resolve) => {
    execFile("lpstat", args, { timeout: 5000 }, (err, stdout) => resolve(err ? "" : String(stdout || "")));
  });
  const [names, def] = await Promise.all([run(["-e"]), run(["-d"])]);
  const printers = names.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const m = def.match(/:\s*(\S+)\s*$/m); // "system default destination: Name"
  return { printers, defaultPrinter: m ? m[1] : null };
}
