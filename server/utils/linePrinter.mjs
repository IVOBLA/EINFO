// utils/linePrinter.mjs
// Zeilendruck für Nadeldrucker (z. B. NEC Pinwriter P2200):
// Jede neue Meldung aus dem Core-Protokoll wird als Text (RAW, ohne Seitenvorschub)
// an eine CUPS-RAW-Warteschlange geschickt. Kein PDF, keine Grafik → schnell und leise.
// Drucker, Spaltenzahl und Prüfintervall kommen aus der Auto-Druck-Konfiguration (Admin-Panel).

import { spawn } from "child_process";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { discardText } from "./protocolDiscard.mjs";
import { sanitizePrinterName } from "./printerUtils.mjs";

const LINE_PRINT_COMMAND = process.env.KANBAN_PRINT_COMMAND || "lp";

export const LINE_COLS_MIN = 40;
export const LINE_COLS_MAX = 160;
export const LINE_COLS_DEFAULT = 80;
export const LINE_POLL_SEC_MIN = 5;
export const LINE_POLL_SEC_DEFAULT = 15;

export function sanitizeLineCols(value, fallback = LINE_COLS_DEFAULT) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(LINE_COLS_MAX, Math.max(LINE_COLS_MIN, Math.floor(n)));
}

export function sanitizeLinePollSec(value, fallback = LINE_POLL_SEC_DEFAULT) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(3600, Math.max(LINE_POLL_SEC_MIN, Math.floor(n)));
}

// ---------- Zeichensatz: UTF-8 → IBM Codepage 437 (Standard bei Nadeldruckern) ----------
const CP437_MAP = new Map([
  ["Ä", 0x8e], ["Ö", 0x99], ["Ü", 0x9a],
  ["ä", 0x84], ["ö", 0x94], ["ü", 0x81],
  ["ß", 0xe1], ["é", 0x82], ["è", 0x8a], ["à", 0x85], ["°", 0xf8],
]);
const TRANSLIT = new Map([
  ["–", "-"], ["—", "-"], ["„", '"'], ["“", '"'], ["”", '"'],
  ["‚", "'"], ["‘", "'"], ["’", "'"], ["…", "..."], ["•", "*"], ["€", "EUR"],
  ["\t", " "], [" ", " "],
]);

export function toCp437Buffer(text) {
  const bytes = [];
  for (const ch of String(text)) {
    if (ch === "\n") { bytes.push(0x0d, 0x0a); continue; } // CR+LF für den Drucker
    if (CP437_MAP.has(ch)) { bytes.push(CP437_MAP.get(ch)); continue; }
    const t = TRANSLIT.get(ch);
    if (t !== undefined) { for (const c of t) bytes.push(c.charCodeAt(0)); continue; }
    const code = ch.charCodeAt(0);
    bytes.push(code >= 0x20 && code < 0x7f ? code : 0x3f); // sonst "?"
  }
  return Buffer.from(bytes);
}

// ---------- Formatierung einer Meldung ----------
function wrap(text, width) {
  const words = String(text).replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const lines = [];
  let line = "";
  for (let w of words) {
    while (w.length > width) { // überlange Wörter (URLs) hart umbrechen
      if (line) { lines.push(line); line = ""; }
      lines.push(w.slice(0, width));
      w = w.slice(width);
    }
    if (!line) line = w;
    else if (line.length + 1 + w.length <= width) line += " " + w;
    else { lines.push(line); line = w; }
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * Textblock für eine Meldung, z. B.:
 *   #0042    09.11.2026 09:01  EIN  bot  BH Feldkirchen           [Lagemeldung]
 *          Straße B95 bei Glanegg weiterhin gesperrt ...
 */
export function formatProtocolLines(item, { channel = "", direction = "", nrLabel = "", cols = LINE_COLS_DEFAULT } = {}) {
  const width = sanitizeLineCols(cols);
  const indent = "       ";
  const dir = /ausgang/i.test(direction) ? "AUS" : /eingang/i.test(direction) ? "EIN" : "   ";
  const typ = item?.infoTyp ?? item?.infotyp ?? "";
  const head = [
    `#${String(nrLabel || item?.nr || "?").padStart(4, "0")}`.padEnd(7),
    `${item?.datum ?? ""} ${item?.zeit ?? ""}`.trim(),
    dir,
    String(channel || "").slice(0, 8),
    String(item?.anvon ?? "").replace(/\s+/g, " "),
  ].filter(Boolean).join("  ");
  const typLabel = typ ? `[${typ}]` : "";
  const headLine = typLabel && head.length + 1 + typLabel.length <= width
    ? head.padEnd(width - typLabel.length) + typLabel
    : `${head} ${typLabel}`.trim().slice(0, width);

  const info = item?.information ?? item?.beschreibung ?? "";
  const body = wrap([item?.discarded && "*** VERWORFEN *** " + discardText(item.discarded) + ".", info].filter(Boolean).join(" "), width - indent.length).map((l) => indent + l);
  return [headLine, ...body].join("\n") + "\n";
}

// ---------- RAW an CUPS senden (Text über stdin, kein Seitenvorschub) ----------
export function sendRawText(text, { printerName }) {
  return new Promise((resolve, reject) => {
    if (os.platform() === "win32") {
      const err = new Error("Zeilendruck (RAW) wird nur unter Linux/CUPS unterstützt.");
      err.code = "LINE_PRINT_UNSUPPORTED";
      return reject(err);
    }
    let name;
    try { name = sanitizePrinterName(printerName); } catch (e) { return reject(e); }
    if (!name) {
      const err = new Error("Für den Zeilendruck ist kein Drucker ausgewählt.");
      err.code = "LINE_PRINTER_MISSING";
      return reject(err);
    }
    const child = spawn(LINE_PRINT_COMMAND, ["-d", name, "-o", "raw"], { stdio: ["pipe", "pipe", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (d) => { stderr += d.toString(); });
    child.on("error", (err) => reject(err));
    child.on("close", (code) => {
      if (code === 0) return resolve();
      const err = new Error(`Zeilendruck fehlgeschlagen (${LINE_PRINT_COMMAND} Exit ${code}): ${stderr.trim()}`);
      err.code = "LINE_PRINT_FAILED";
      reject(err);
    });
    child.stdin.end(toCp437Buffer(text));
  });
}

// ---------- Status: zuletzt gedruckte Meldungsnummer ----------
async function readState(stateFile) {
  try {
    const raw = JSON.parse(await fs.readFile(stateFile, "utf8"));
    const n = Number(raw?.lastPrintedNr);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}
async function writeState(stateFile, lastPrintedNr) {
  await fs.mkdir(path.dirname(stateFile), { recursive: true });
  const tmp = `${stateFile}.tmp`;
  await fs.writeFile(tmp, JSON.stringify({ lastPrintedNr, updatedAt: Date.now() }, null, 2), "utf8");
  await fs.rename(tmp, stateFile);
}

/** Status löschen → beim nächsten Lauf wird der aktuelle Stand gemerkt, nicht nachgedruckt. */
export async function resetLinePrintState(stateFile) {
  await fs.rm(stateFile, { force: true });
}

/**
 * Druckt alle Meldungen mit nr > lastPrintedNr, jede als eigenen Druckauftrag.
 * Erster Lauf (kein Status): Bestand wird NICHT gedruckt, nur der aktuelle Stand gemerkt.
 */
export async function printNewProtocolLines({
  entries, stateFile, printerName, cols,
  normalizeChannel, normalizeDirection, normalizeNr,
}) {
  const list = (Array.isArray(entries) ? entries : [])
    .filter((e) => Number.isFinite(Number(e?.nr)))
    .sort((a, b) => Number(a.nr) - Number(b.nr));
  const maxNr = list.length ? Number(list[list.length - 1].nr) : 0;

  const last = await readState(stateFile);
  if (last === null) {
    await writeState(stateFile, maxNr);
    return { printed: 0, initialized: true };
  }

  let printed = 0;
  for (const item of list) {
    const nr = Number(item.nr);
    if (nr <= last) continue;
    const text = formatProtocolLines(item, {
      channel: normalizeChannel?.(item) ?? "",
      direction: normalizeDirection?.(item) ?? "",
      nrLabel: normalizeNr?.(item) ?? String(nr),
      cols,
    });
    await sendRawText(text, { printerName });
    await writeState(stateFile, nr); // nach JEDER Meldung sichern → kein Doppeldruck nach Fehler
    printed++;
  }
  return { printed, initialized: false };
}
