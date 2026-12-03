// Independent assertions for the persisted audit journals of the isolated load test.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseCsvRecords } from "../../server/utils/protocolCsv.mjs";

export const PROTOCOL_COLUMNS = "ZEITPUNKT;AKTION;PROTOKOLL-NR;ZU;DRUCK;DATUM;ZEIT;BENUTZER;EING;AUSG;KANAL;AN/VON;PRIORITÄT;INFORMATION;RUECKMELDUNG1;LAGEBERICHT;TYP;ERGEHT_AN;EXT_EMPFAENGER;ERLEDIGT;M1;V1;X1;M2;V2;X2;M3;V3;X3;M4;V4;X4;M5;V5;X5;BESTÄTIGT_DURCH;ID;BETREFF;ANMERKUNGEN".split(";");
export const TASK_COLUMNS = "Zeitpunkt;Rolle;Benutzer;Aktion;Titel;Typ;Verantwortlich;Von Status;Nach Status;Einsatz;Notiz;ID".split(";");
export const CONTACT_COLUMNS = "timestamp;user;roles;action;contact_id;result;detail".split(";");

export function loadJournalDirectory() {
  if (process.env.E2E_PERF_FIXTURE !== "1" || !process.env.E2E_JOURNAL_MANIFEST)
    throw new Error("Journalprüfung benötigt den isolierten Testserver");
  const data = fs.realpathSync(fs.readFileSync(process.env.E2E_JOURNAL_MANIFEST, "utf8"));
  const root = path.dirname(data);
  if (path.basename(data) !== "data" || !path.basename(root).startsWith("esas-e2e-") ||
      path.dirname(root) !== fs.realpathSync(os.tmpdir()))
    throw new Error("Journalprüfung verweigert nicht-isolierten Datenordner");
  return data;
}

export function readJournal(data, name, columns, optional = false) {
  let raw;
  try { raw = fs.readFileSync(path.join(data, name), "utf8"); }
  catch (e) { if (optional && e.code === "ENOENT") return []; throw e; }
  const [header, ...rows] = parseCsvRecords(raw);
  if (JSON.stringify(header) !== JSON.stringify(columns)) throw new Error(name + ": falscher CSV-Header");
  if (!raw.endsWith("\n")) throw new Error(name + ": unvollständiger letzter Datensatz");
  for (const [i, row] of rows.entries()) {
    const validTimestamp = columns[0] === "timestamp" ? Number.isFinite(Date.parse(row[0])) : /^\d{2}\.\d{2}\.\d{4}[^\d]+\d{2}:\d{2}:\d{2}$/.test(row[0]);
    if (row.length !== columns.length || !validTimestamp)
      throw new Error(name + ": unvollständiger Datensatz " + (i + 2));
  }
  return rows;
}

const strings = row => row.map(v => String(v ?? "").replace(/\r?\n/g, "\r\n"));
const x = v => v ? "x" : "";
const dateFormat = new Intl.DateTimeFormat("de-AT", {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
});
export function protocolRows(items) {
  return items.flatMap(item => {
    if (!item.history?.length) throw new Error("Fehlende Meldungshistorie: " + item.id);
    return item.history.map(event => {
      if (!event.after || !Number.isFinite(event.ts) || !event.action || !event.by)
        throw new Error("Unvollständige Meldungshistorie: " + item.id);
      const s = { ...item, ...event.after }, u = s.uebermittlungsart || {};
      const measures = Array.from({ length: 5 }, (_, i) => {
        const m = s.massnahmen?.[i] || {};
        return [m.massnahme, m.verantwortlich, x(m.done)];
      }).flat();
      const confirmation = event.changes?.some(c => String(c.path).startsWith("otherRecipientConfirmation")) &&
        s.otherRecipientConfirmation?.confirmed ? event.by : "";
      return strings([dateFormat.format(new Date(event.ts)), event.action, item.nr, s.zu,
        x(Number(s.printCount) > 0), s.datum, s.zeit, event.action === "create" ? s.createdBy : event.by,
        x(u.ein), x(u.aus), u.kanalNr ?? u.kanal ?? u.art, s.anvon, x(s.prioritaet), s.information,
        s.rueckmeldung1, s.lagebericht, s.infoTyp, s.ergehtAn?.join(", "), s.ergehtAnText, x(s.DuMeBest),
        ...measures, confirmation, item.id, event.after.betreff, event.after.anmerkungen]);
    });
  });
}

// Compare multisets, not merely lengths. A duplicate cannot hide a missing row.
export function compareRows(label, expected, actual) {
  const counts = new Map();
  for (const row of expected) {
    const key = JSON.stringify(row);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  let unexpected = 0, missing = 0;
  for (const row of actual) {
    const key = JSON.stringify(row);
    if (!counts.get(key)) unexpected++;
    else counts.set(key, counts.get(key) - 1);
  }
  for (const count of counts.values()) missing += count;
  return missing || unexpected ? [label + ": " + missing + " fehlende/falsche, " + unexpected + " zusätzliche/falsche Zeilen (Soll " + expected.length + ", Ist " + actual.length + ")"] : [];
}
export function checkUnchangedPrefix(label, before, after) {
  return before.every((row, i) => JSON.stringify(row) === JSON.stringify(after[i])) ? [] :
    [label + ": vorhandene Journalzeilen wurden verändert, entfernt oder umsortiert"];
}

export function withoutTimestamp(rows) { return rows.map(row => row.slice(1)); }

const clean = v => String(v ?? "").replace(/\s+/g, " ").trim();
export function taskRow(role, actor, action, item, fromStatus, toStatus) {
  return [role, actor, action, item.title, item.type, item.responsible, fromStatus, toStatus,
    "", item.desc, item.id].map(clean);
}
