import fs from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { roleApps } from "./roleApps.mjs";
import { readVersionedJson } from "./versionedJson.mjs";
import { withProtocolLock } from "./atomicFile.mjs";
import { fileMutex } from "./fileMutex.mjs";
import { readBusinessCsv } from "./geschaeftsbuch.mjs";
import { etbCsv } from "./einsatztagebuch.mjs";
import { journalPeriod } from "./journalPeriod.mjs";

const roleId = v => String(typeof v === "string" ? v : v?.id ?? "").trim().toUpperCase();
export function mayDownloadJournals(user, raw) {
  const roles = Array.isArray(raw) ? raw : raw?.roles;
  if (!Array.isArray(roles)) throw new Error("Ungültige Rollenrichtlinie");
  const ids = new Set([user?.role, ...(Array.isArray(user?.roles) ? user.roles : [])].map(roleId).filter(Boolean));
  return roles.some(role => {
    const id = roleId(role);
    if (!ids.has(id)) return false;
    const level = roleApps(role).protokolle;
    return level === "view" || level === "edit" || (level == null && id === "ADMIN");
  });
}
export async function hasJournalEditPermission(user, dataDir) {
  const raw = await readVersionedJson(path.join(dataDir, "user", "User_roles.json"));
  const roles = Array.isArray(raw) ? raw : raw?.roles;
  if (!Array.isArray(roles)) throw new Error("Ungültige Rollenrichtlinie");
  const ids = new Set([user?.role, ...(Array.isArray(user?.roles) ? user.roles : [])].map(roleId).filter(Boolean));
  return roles.some(role => ids.has(roleId(role)) && roleApps(role).protokolle === "edit");
}
export async function hasJournalPermission(user, dataDir) {
  const roles = await readVersionedJson(path.join(dataDir, "user", "User_roles.json"));
  return mayDownloadJournals(user, roles);
}
const fixed = [
  { id: "etb", title: "Einsatztagebuch (ETB)", filename: "Einsatztagebuch.csv", source: null, description: "Eigenständige Chronologie wesentlicher Ereignisse, Entscheidungen und Maßnahmen (S3)." },
  { id: "geschaeftsbuch", title: "Geschäftsbuch – Übersicht", filename: "Geschaeftsbuch.csv", source: "protocol.json", description: "Eine Zeile je Geschäftszahl; aktueller Bearbeitungsstand." },
  { id: "meldungsverlauf", title: "Geschäftsbuch – Meldungshistorie", filename: "protocol.csv", source: "protocol.csv", description: "Fortlaufendes Meldungsjournal: eine Zeile je Anlage oder Änderung." },
  { id: "lage", title: "Lagejournal", filename: "Lage_log.csv", source: "Lage_log.csv", description: "Änderungen an Lage und Einsatzstellen." },
  { id: "kontakte", title: "Kontaktjournal", filename: "contacts_audit.csv", source: "contacts_audit.csv", description: "Änderungen an Kontakten." },
  { id: "einsatzimport", title: "Einsatzimport", filename: "Einsatz_upload_log.csv", source: "Einsatz_upload_log.csv", description: "Journal der Einsatzimporte." },
];
export async function listJournals(dataDir) {
  const entries = await fs.readdir(dataDir, { withFileTypes: true });
  const names = new Set(entries.filter(e => e.isFile()).map(e => e.name));
  const tasks = [...names].filter(n => /^Aufg_log_[A-Za-z0-9_-]+\.csv$/.test(n)).sort().map(n => ({
    id: n, title: "Aufgabenjournal – " + n.slice(9, -4), filename: n, source: n,
    description: "Änderungen im Aufgabenboard dieser Rolle."
  }));
  return [...fixed, ...tasks].map(j => ({ ...j, available: j.id === "etb" || names.has(j.source) }));
}
async function readRegularFile(file) {
  // Nur reguläre Dateien aus der Allowlist; insbesondere keine Symlinks.
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    if (!(await handle.stat()).isFile()) throw new Error("Keine reguläre Journaldatei");
    return await handle.readFile();
  } finally { await handle.close(); }
}
export async function downloadJournal(dataDir, id, withBoardLock, etb = null) {
  const j = (await listJournals(dataDir)).find(item => item.id === id && item.available);
  if (!j) return null;
  return readJournalEntry(dataDir, j, withBoardLock, etb);
}
async function readJournalEntry(dataDir, j, withBoardLock, etb) {
  if (j.id === "etb") {
    if (!etb) throw new Error("Einsatztagebuch-Dienst fehlt");
    const snapshot=await etb.list();
    return { filename: j.filename, body: Buffer.from(etbCsv(snapshot.entries),"utf8"), context: snapshot.context };
  }
  const file = path.join(dataDir, j.source);
  let body;
  if (j.id === "geschaeftsbuch") body = Buffer.from(await readBusinessCsv(dataDir), "utf8");
  else if (j.id === "meldungsverlauf") body = await withProtocolLock(path.join(dataDir, "protocol.json"),
    () => fileMutex.withLock("protocol-csv:" + path.resolve(file), () => readRegularFile(file)));
  else if (j.id === "lage") body = await withBoardLock(() => readRegularFile(file));
  else body = await fileMutex.withLock("csv:" + path.resolve(file), () => readRegularFile(file));
  return { filename: j.filename, body };
}

// Same snapshots and locks as the downloads; per-journal failure must not hide other cards.
export async function listJournalsWithPeriod(dataDir, withBoardLock, etb) {
  const journals = await listJournals(dataDir);
  const result = [];
  for (const j of journals) {
    let period = { status: "unavailable" };
    if (j.available) {
      try {
        const snapshot = await readJournalEntry(dataDir, j, withBoardLock, etb);
        period = journalPeriod(snapshot.body.toString("utf8"));
      } catch (error) {
        console.error("[protokolle] Zeitraum nicht verfügbar:", j.id, error.message);
      }
    }
    result.push({ ...j, period });
  }
  return result;
}
