// server/services/scan/scanInbox.mjs
//
// „Scan-Eingang“ der Meldestelle: eingelesene Seiten bis zur Übernahme ins Protokoll.
// Ablage: <DATA_DIR>/scan/inbox/<id>/ mit item.json, page.png (entzerrte Seite bzw. Vorschau) und
// crops/<feld>.png (Handschrift-Ausschnitte). Einträge sind an Arbeitsbereich + Startgeneration gebunden;
// veraltete Einträge (Initialsetup, neuer Stab) und Einträge älter als 7 Tage werden entfernt.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const ID = /^[a-f0-9]{24}$/;
const IMAGE = /^(page|crops\/[a-z0-9_-]{1,40})\.png$/;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

/** Feldschlüssel (z. B. "m0.massnahme") als Dateiname */
export const cropName = (key) => `crops/${String(key).replace(/[^a-zA-Z0-9-]/g, "_").toLowerCase()}.png`;

export function createScanInbox({ dir, now = Date.now }) {
  const itemDir = (id) => {
    if (!ID.test(String(id))) throw fail("Ungültige Scan-ID");
    return path.join(dir, id);
  };

  async function writeJson(id, item) {
    const file = path.join(itemDir(id), "item.json"), tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(item));
    await fs.rename(tmp, file);
  }

  /** Neuer Eintrag. images: { "page.png": Buffer, "crops/x.png": Buffer } */
  async function create(item, images = {}) {
    const id = crypto.randomBytes(12).toString("hex");
    const base = itemDir(id);
    await fs.mkdir(path.join(base, "crops"), { recursive: true, mode: 0o750 });
    for (const [name, buf] of Object.entries(images)) {
      if (!IMAGE.test(name)) throw fail("Ungültiger Bildname");
      await fs.writeFile(path.join(base, name), buf);
    }
    const full = { ...item, id, createdAt: now() };
    await writeJson(id, full);
    return full;
  }

  async function get(id) {
    try { return JSON.parse(await fs.readFile(path.join(itemDir(id), "item.json"), "utf8")); }
    catch (err) { if (err?.code === "ENOENT") return null; throw err; }
  }

  /** Teil-Aktualisierung (z. B. KI-Ergebnisse); fn(item) → neues item */
  const locks = new Map();
  async function update(id, fn) {
    const prev = locks.get(id) || Promise.resolve();
    const run = prev.then(async () => {
      const item = await get(id);
      if (!item) return null;
      const next = await fn(structuredClone(item));
      if (next) await writeJson(id, { ...next, id: item.id, createdAt: item.createdAt });
      return next;
    });
    locks.set(id, run.catch(() => {}));
    try { return await run; } finally { if (locks.get(id) === run) locks.delete(id); }
  }

  async function list() {
    let names = [];
    try { names = await fs.readdir(dir); } catch { return []; }
    const items = [];
    for (const name of names) {
      if (!ID.test(name)) continue;
      const item = await get(name).catch(() => null);
      if (item) items.push(item);
    }
    return items.sort((a, b) => a.createdAt - b.createdAt);
  }

  async function readImage(id, name) {
    if (!IMAGE.test(String(name))) throw fail("Ungültiger Bildname");
    try { return await fs.readFile(path.join(itemDir(id), name)); }
    catch (err) { if (err?.code === "ENOENT") throw fail("Bild nicht vorhanden", 404); throw err; }
  }

  async function remove(id) {
    await fs.rm(itemDir(id), { recursive: true, force: true });
  }

  /** Entfernt veraltete Einträge; keep(item) = false → löschen */
  async function prune(keep = () => true) {
    let removed = 0;
    for (const item of await list()) {
      if (now() - item.createdAt > MAX_AGE_MS || !keep(item)) { await remove(item.id); removed++; }
    }
    return removed;
  }

  return Object.freeze({ create, get, update, list, readImage, remove, prune, dir });
}
