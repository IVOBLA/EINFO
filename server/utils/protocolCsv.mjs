import fs from "node:fs/promises";
import { writeFileAtomic } from "./atomicFile.mjs";
import path from "node:path";
import { fileMutex } from "./fileMutex.mjs";
const withCsvLock = (file,fn) => fileMutex.withLock(`protocol-csv:${path.resolve(file)}`,fn);
import { directCommunicationText } from "./directCommunication.mjs";

const CSV_BOM = "\uFEFF";

export const CSV_HEADER = [
  "ZEITPUNKT","AKTION","PROTOKOLL-NR","ZU","DRUCK","DATUM","ZEIT","BENUTZER","EING","AUSG","KANAL",
  "AN/VON","PRIORITÄT","INFORMATION","RUECKMELDUNG1","LAGEBERICHT","TYP",
  "ERGEHT_AN","EXT_EMPFAENGER","ERLEDIGT",
  "M1","V1","X1","M2","V2","X2","M3","V3","X3","M4","V4","X4","M5","V5","X5","BESTÄTIGT_DURCH",
  "ID", "BETREFF", "ANMERKUNGEN"
];
const LEGACY_HEADER = CSV_HEADER.slice(0,-2);

export function joinCsvRow(cols) {
  return cols.map((c) => {
    const raw = String(c ?? "");
    const s = raw.replace(/\r?\n/g, "\r\n");
    return (s.includes(";") || s.includes('"') || s.includes("\r\n"))
      ? `"${s.replaceAll('"', '""')}"`
      : s;
  }).join(";");
}

export function toCsvRow(item, meta = {}) {
  const {
    timestamp = Date.now(),
    action = "",
    createdBy: createdByMeta,
    actor,
    confirmedBy = ""      // ← NEU: Bestätiger (nur bei Bestätigungs-Änderung)
  } = meta;

  const u  = item?.uebermittlungsart || {};
  const ms = (item?.massnahmen || []).slice(0, 5);
  const M  = (i) => ms[i] || {};
  const ergehtAn = Array.isArray(item?.ergehtAn) ? item.ergehtAn.join(", ") : "";
 // Bei "create": Creator, sonst Actor (letzter Änderer)
 const createdBy = String(
   action === "create"
     ? (createdByMeta ?? item.createdBy ?? "")
     : (actor ?? createdByMeta ?? item.createdBy ?? "")
 );

  const cols = [
 new Intl.DateTimeFormat("de-AT", {
   year: "numeric", month: "2-digit", day: "2-digit",
   hour: "2-digit", minute: "2-digit", second: "2-digit",
   hour12: false
 }).format(new Date(timestamp || Date.now())),
    action,
    item.nr,
    item.zu ?? "",
    Number(item?.printCount) > 0 ? "x" : "",

    item.datum ?? "",
    item.zeit ?? "",
    createdBy,
    u.ein ? "x" : "",
    u.aus ? "x" : "",
    (u.kanalNr ?? u.kanal ?? u.art ?? ""),

    item.anvon ?? "",
    item.prioritaet ? "x" : "",
    item.information ?? "",
    item.rueckmeldung1 ?? "",
    item.lagebericht ?? "",
    item.infoTyp ?? "",

    ergehtAn,
    item?.ergehtAnText ?? "",
    item?.DuMeBest ? "x" : "",

    M(0).massnahme ?? "", M(0).verantwortlich ?? "", M(0).done ? "x" : "",
    M(1).massnahme ?? "", M(1).verantwortlich ?? "", M(1).done ? "x" : "",
    M(2).massnahme ?? "", M(2).verantwortlich ?? "", M(2).done ? "x" : "",
    M(3).massnahme ?? "", M(3).verantwortlich ?? "", M(3).done ? "x" : "",
    M(4).massnahme ?? "", M(4).verantwortlich ?? "", M(4).done ? "x" : "",
	confirmedBy || "",         // ← NEU: nur befüllt, wenn eine Bestätigung geändert wurde
    item.id || "",
    item.betreff ?? "", item.anmerkungen ?? "",
  ];
  return joinCsvRow(cols);
}

async function ensureCsvHeader(csvFile) {
  const header = CSV_BOM + CSV_HEADER.join(";");
  let fd;
  try {
    fd = await fs.open(csvFile, "r");
    const buf = Buffer.alloc(Buffer.byteLength(header + "\r\n"));
    const {bytesRead:n} = await fd.read(buf, 0, buf.length, 0);
    const prefix = buf.subarray(0,n).toString("utf8");
    if (prefix.startsWith(header + "\r\n") || prefix.startsWith(header + "\n")) return;
  } catch (e) { if (e.code !== "ENOENT") throw e; }
  finally { if (fd !== undefined) await fd.close(); }
  let content = "";
  try { content = await fs.readFile(csvFile,"utf8"); } catch (e) { if (e.code !== "ENOENT") throw e; }
  const end = content.indexOf("\n");
  const first = (end < 0 ? content : content.slice(0,end)).replace(/^\uFEFF/,"").trim();
  if (content && !first.startsWith("ZEITPUNKT;AKTION;")) throw new Error("Unbekannter CSV-Header");
  // Schemaerweiterung ohne Verlust der bisherigen Aktionszeilen (insb. Systemzeilen Nr. 0).
  if (first === LEGACY_HEADER.join(";")) {
    const [, ...rows] = parseCsvRecords(content);
    if (rows.some(row => row.length !== LEGACY_HEADER.length)) throw new Error("Ungültige bisherige Protokollzeile");
    await writeFileAtomic(csvFile, header + "\r\n" + rows.map(row => joinCsvRow([...row, "", ""])).map(row => row + "\r\n").join(""), "utf8");
    return;
  }
  const rest = end < 0 ? "" : content.slice(end+1);
  await writeFileAtomic(csvFile,header + "\r\n" + rest + (rest && !rest.endsWith("\n") ? "\r\n" : ""),"utf8");
}

function entryToRecord(item, entry) {
  if (!item || !entry) return null;

 // Bestätigungsänderung + Zustand NACH der Änderung
  const isConfirmChange = Array.isArray(entry?.changes)
    && entry.changes.some(ch => String(ch?.path || "").startsWith("otherRecipientConfirmation"));


  const snapshot = (entry?.after && typeof entry.after === "object")
    ? entry.after
    : item;
	
  const isConfirmedAfter = !!snapshot?.otherRecipientConfirmation?.confirmed;	

  const snapshotItem = {
    // A historical snapshot is the state at that action, not a patch of today's state.
    // Missing optional fields (e.g. DuMeBest before first completion) stay empty.
    ...snapshot,
    betreff: snapshot.betreff ?? "", anmerkungen: snapshot.anmerkungen ?? "",
    nr: item.nr,
    id: item.id,
  };

  const createdBy = snapshotItem.createdBy ?? item.createdBy ?? null;

  return {
    item: snapshotItem,
    meta: {
      timestamp: Number(entry?.ts) || Date.now(),
      action: entry?.action ?? "",
      actor: entry?.by ?? "",
      createdBy,
      confirmedBy: (isConfirmChange && isConfirmedAfter)
        ? (entry?.by || snapshotItem?.otherRecipientConfirmation?.by || "")
        : (entry?.action === "create" && snapshotItem?.directCommunication)
          ? directCommunicationText(snapshotItem.directCommunication)   // "Durch S2 direkt kommuniziert …"
          : ""   // ← bei Entfernen der Bestätigung bleibt die Spalte leer
    },
  };
}

async function appendHistoryEntriesUnlocked(item, entries, csvFile) {
  if (!csvFile || !item) return;
  const list = Array.isArray(entries) ? entries : [];
  const records = list
    .map((entry) => entryToRecord(item, entry))
    .filter(Boolean);

  if (!records.length) return;

  await ensureCsvHeader(csvFile);
  const lines = records.map(({ item: rowItem, meta }) => toCsvRow(rowItem, meta));
  await fs.appendFile(csvFile, lines.join("\r\n") + "\r\n", "utf8");
}

/**
 * Zerlegt CSV-Inhalt (";"-getrennt, Felder ggf. in Anführungszeichen mit "" als
 * Escape und eingebetteten Zeilenumbrüchen, wie joinCsvRow sie schreibt) in
 * Datensätze. Eine physische Zeile ist daher NICHT zwingend ein Datensatz.
 */
export function parseCsvRecords(content) {
  const text = String(content ?? "").replace(/^\uFEFF/, "");
  const records = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 1; }
        else inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') { inQuotes = true; continue; }
    if (ch === ";") { row.push(field); field = ""; continue; }
    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field); field = "";
      if (row.length > 1 || row[0] !== "") records.push(row);
      row = [];
      continue;
    }
    field += ch;
  }
  if (field !== "" || row.length) { row.push(field); records.push(row); }
  return records;
}

const ACTION_COL = CSV_HEADER.indexOf("AKTION");
const ID_COL = CSV_HEADER.indexOf("ID");

/**
 * Trägt die Anlage-Zeile ("create") eines Eintrags nach, falls die CSV noch
 * keinen create-Datensatz mit dessen ID enthält (z. B. wenn das Anhängen nach
 * dem Speichern von protocol.json fehlgeschlagen ist). Geprüft werden Aktion
 * UND ID gemeinsam – spätere Zeilen derselben Meldung (update, print, ms_done)
 * zählen nicht als Anlage. Nie doppelt. Liefert true, wenn nachgetragen wurde.
 */
async function ensureCreateRowUnlocked(item, csvFile) {
  if (!csvFile || !item?.id) return false;
  const createEntry = (Array.isArray(item.history) ? item.history : []).find((h) => h?.action === "create");
  if (!createEntry) return false;
  let content = "";
  try {
    content = await fs.readFile(csvFile, "utf8");
  } catch (err) {
    if (err?.code !== "ENOENT") throw err;
  }
  const id = String(item.id);
  // schneller Ausschluss: ID kommt gar nicht vor -> sicher nachtragen
  if (content.includes(id)) {
    const hasCreate = parseCsvRecords(content).some(
      (rec) => rec[ID_COL] === id && rec[ACTION_COL] === "create"
    );
    if (hasCreate) return false;
  }
  await appendHistoryEntriesUnlocked(item, [createEntry], csvFile);
  return true;
}

async function rewriteCsvUnlocked(arr, csvFile) {
  const list = Array.isArray(arr) ? arr : [];
  const records = [];

  for (const item of list) {
    const historyEntries = Array.isArray(item.history) ? item.history : [];
    if (!historyEntries.length) {
      records.push({
        item,
        timestamp: Date.now(),
        action: "snapshot",
        actor: item.lastBy || "",
        createdBy: item.createdBy ?? ""
      });
      continue;
    }

    for (const entry of historyEntries) {
      const snapshot = (entry?.after && typeof entry.after === "object")
        ? entry.after
        : item;

      const creator = item.createdBy ?? snapshot?.createdBy ?? null;
      const snapshotItem = {
        ...snapshot,
        betreff: snapshot.betreff ?? "", anmerkungen: snapshot.anmerkungen ?? "",
        nr: item.nr,
        id: item.id,
        createdBy: creator
      };

      const confirmChange = Array.isArray(entry?.changes)
        && entry.changes.some(ch => String(ch?.path || "").startsWith("otherRecipientConfirmation"));
      // Bestätigungsstatus NACH dieser Änderung (war bisher undefiniert -> ReferenceError,
      // CSV wurde im catch-Zweig von ensureCsvStructure auf die Kopfzeile geleert)
      const confirmedAfter = !!snapshotItem?.otherRecipientConfirmation?.confirmed;
      records.push({
        item: snapshotItem,
        timestamp: entry?.ts ?? Date.now(),
        action: entry?.action ?? "",
        actor: entry?.by ?? "",
        createdBy: snapshotItem.createdBy ?? "",
        confirmedBy: (confirmChange && confirmedAfter)
          ? (entry?.by || snapshotItem?.otherRecipientConfirmation?.by || "")
          : (entry?.action === "create" && snapshotItem?.directCommunication)
            ? directCommunicationText(snapshotItem.directCommunication)
            : ""   // ← bei „Bestätigung entfernt“ wird die Spalte geleert
      });
    }
  }

  records.sort((a, b) => {
    const ta = Number(a.timestamp) || 0;
    const tb = Number(b.timestamp) || 0;
    if (ta !== tb) return ta - tb;
    const na = Number(a?.item?.nr) || 0;
    const nb = Number(b?.item?.nr) || 0;
    return na - nb;
  });

  const lines = [
    CSV_HEADER.join(";"),
    ...records.map(({ item, ...meta }) => toCsvRow(item, meta))
  ];

  let content = CSV_BOM + lines.join("\r\n");
  if (!content.endsWith("\r\n")) content += "\r\n";
  await writeFileAtomic(csvFile, content, "utf8");
}

async function ensureCsvStructureUnlocked(arr, csvFile) {
  const expected=CSV_BOM+CSV_HEADER.join(";");
  let handle;
  let prefix="";
  try {
    handle=await fs.open(csvFile,"r");
    const buf=Buffer.alloc(Buffer.byteLength(expected+"\r\n"));
    const {bytesRead}=await handle.read(buf,0,buf.length,0);
    prefix=buf.subarray(0,bytesRead).toString("utf8");
  } catch(e) { if(e.code!=="ENOENT")throw e; }
  finally { if(handle)await handle.close(); }
  if(prefix.startsWith(expected+"\r\n")||prefix.startsWith(expected+"\n"))return;
  const legacy = CSV_BOM + LEGACY_HEADER.join(";");
  const plainLegacy = LEGACY_HEADER.join(";");
  if ([legacy, plainLegacy].some(h => prefix.startsWith(h+"\r\n") || prefix.startsWith(h+"\n"))) {
    await ensureCsvHeader(csvFile);
    return;
  }
  // Atomic rewrite; I/O failures must not empty an existing log.
  await rewriteCsvUnlocked(arr,csvFile);
}

export async function appendHistoryEntriesToCsv(item,entries,file) {
  if(!file||!item)return;
  return withCsvLock(file,()=>appendHistoryEntriesUnlocked(item,entries,file));
}
export async function ensureCreateRowInCsv(item,file) {
  if(!file||!item?.id)return false;
  return withCsvLock(file,()=>ensureCreateRowUnlocked(item,file));
}
export async function rewriteCsvFromJson(arr,file) {
  return withCsvLock(file,()=>rewriteCsvUnlocked(arr,file));
}
export async function ensureCsvStructure(arr,file) {
  return withCsvLock(file,()=>ensureCsvStructureUnlocked(arr,file));
}
