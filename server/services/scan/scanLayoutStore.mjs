// server/services/scan/scanLayoutStore.mjs
//
// Gemessene Feldpositionen je gedrucktem Meldezettel (Blatt-ID aus dem QR-Code).
// Ablage: <DATA_DIR>/scan/layouts/<blattId>.json – klein, wird nach 60 Tagen entfernt.
// Leerformulare haben ein festes Layout; fehlt dessen Datei (z. B. anderer Server, Rücksicherung),
// misst der Scan-Dienst das Leerformular neu (siehe scanService.blankLayout).
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { isSheetId, SCAN_LAYOUT_VERSION } from "../../utils/scanForm.mjs";

const MAX_AGE_MS = 60 * 24 * 60 * 60 * 1000;

export function createScanLayoutStore({ dir, now = Date.now }) {
  const file = (sheetId) => {
    if (!isSheetId(sheetId)) throw Object.assign(new Error("Ungültige Blatt-ID"), { status: 400 });
    return path.join(dir, `${sheetId}.json`);
  };

  async function save(layout) {
    await fs.mkdir(dir, { recursive: true });
    // Eindeutiger Zwischenname: das gemeinsame Leerformular-Layout kann von zwei Druckaufträgen gleichzeitig
    // gespeichert werden – ein fester Name würde sich gegenseitig überschreiben bzw. beim rename fehlen (ENOENT).
    const tmp = `${file(layout.sheetId)}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
    await fs.writeFile(tmp, JSON.stringify({ ...layout, v: SCAN_LAYOUT_VERSION, savedAt: now() }));
    await fs.rename(tmp, file(layout.sheetId));
  }

  async function load(sheetId) {
    try {
      const data = JSON.parse(await fs.readFile(file(sheetId), "utf8"));
      return data?.v === SCAN_LAYOUT_VERSION ? data : null;
    } catch (err) {
      if (err?.code === "ENOENT") return null;
      throw err;
    }
  }

  /** Alte Layouts entfernen (nach dem Druck aufgerufen, Fehler unkritisch). */
  async function prune() {
    let names = [];
    try { names = await fs.readdir(dir); } catch { return 0; }
    let removed = 0;
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      const full = path.join(dir, name);
      try {
        const st = await fs.stat(full);
        if (now() - st.mtimeMs > MAX_AGE_MS) { await fs.rm(full, { force: true }); removed++; }
      } catch { /* bereits entfernt */ }
    }
    return removed;
  }

  return Object.freeze({ save, load, prune, dir });
}
