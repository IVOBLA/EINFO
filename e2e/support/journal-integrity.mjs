// Independent assertions for the persisted audit journals of the isolated load test.
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import assert from "node:assert/strict";


export const PROTOCOL_COLUMNS = "ZEITPUNKT;AKTION;PROTOKOLL-NR;ZU;DRUCK;DATUM;ZEIT;BENUTZER;EING;AUSG;KANAL;AN/VON;PRIORITÄT;INFORMATION;RUECKMELDUNG1;LAGEBERICHT;TYP;ERGEHT_AN;EXT_EMPFAENGER;ERLEDIGT;M1;V1;X1;M2;V2;X2;M3;V3;X3;M4;V4;X4;M5;V5;X5;BESTÄTIGT_DURCH;ID;BETREFF;ANMERKUNGEN".split(";");
export const TASK_COLUMNS = "Zeitpunkt;Rolle;Benutzer;Aktion;Titel;Typ;Verantwortlich;Von Status;Nach Status;Einsatz;Notiz;ID".split(";");
export const CONTACT_COLUMNS = "timestamp;user;roles;action;contact_id;result;detail".split(";");

export const BUSINESS_COLUMNS = ["GZ","DATUM","UHRZEIT","EIN","AUS","EINGEGANGEN VON / WEITERGELEITET AN","BETREFF","ANMERKUNGEN","DIENSTSTELLE","EREIGNIS"];
export const ETB_COLUMNS = ["LFD. NR.","DATUM","UHRZEIT","EIN","AUS","ABSENDER / EMPFÄNGER DER INFORMATION","INFORMATION","ANMERKUNGEN","DIENSTSTELLE","EREIGNIS"];
export const BOARD_COLUMNS = "Zeitpunkt;Benutzer;EinsatzID;Einsatz;Aktion;Von;Nach;Einheit;Bemerkung;InternID".split(";");
export const UPLOAD_COLUMNS = "Zeitpunkt;Benutzer;Aktion;Einsatz;Notiz".split(";");

// Independent, strict CSV parser: malformed quoting or partial records must not
// be silently accepted by the production parser used for recovery.
export function parseJournalCsv(raw, label = "CSV") {
  const source = String(raw).replace(/^\uFEFF/, "");
  if (!source.endsWith("\n")) throw new Error(label + ": unvollständiger letzter Datensatz");
  const rows = [];
  let row = [], field = "", state = "start";
  const endField = () => { row.push(field); field = ""; state = "start"; };
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (state === "quoted") {
      if (ch === '"') {
        if (source[i + 1] === '"') { field += '"'; i++; }
        else state = "closed";
      } else field += ch;
      continue;
    }
    if (ch === ";") { endField(); continue; }
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r") {
        if (source[i+1] !== "\n") throw new Error(label + ": ungültiger Zeilenumbruch");
        i++;
      }
      endField(); rows.push(row); row = []; continue;
    }
    if (state === "closed") throw new Error(label + ": Zeichen nach schließendem Anführungszeichen");
    if (ch === '"') {
      if (state !== "start") throw new Error(label + ": unerwartetes Anführungszeichen");
      state = "quoted";
    } else { field += ch; state = "plain"; }
  }
  if (state !== "start" || row.length || field) throw new Error(label + ": unvollständiger oder offener CSV-Datensatz");
  return rows;
}

// Future user-facing journals must receive an explicit, independently maintained
// contract and an actual action scenario in 10b-sql-journal-integrity.spec.mjs or 12-core-cutover.spec.mjs.
export function journalContract(name) {
  const columns = { "protocol.csv": PROTOCOL_COLUMNS, "Geschaeftsbuch.csv": BUSINESS_COLUMNS,
    "Einsatztagebuch.csv": ETB_COLUMNS, "Lage_log.csv": BOARD_COLUMNS, "contacts_audit.csv": CONTACT_COLUMNS, "Einsatz_upload_log.csv": UPLOAD_COLUMNS };
  if (/^Aufg_log_[A-Za-z0-9_-]+\.csv$/.test(name)) return TASK_COLUMNS;
  if (!Object.hasOwn(columns, name)) throw new Error("Journal ohne Prüfvertrag: " + name);
  return columns[name];
}
export function assertJournalCoverage(downloads, exercised) {
  for (const name of downloads) {
    journalContract(name);
    const family = /^Aufg_log_[A-Za-z0-9_-]+\.csv$/.test(name) ? "Aufg_log_<ROLLE>.csv" : name;
    if (!exercised.has(family)) throw new Error("Journal ohne ausgeführtes Inhaltsszenario: " + name);
  }
}

export function readJournal(data, name, columns, optional = false) {
  let raw;
  try { raw = fs.readFileSync(path.join(data, name), "utf8"); }
  catch (e) { if (optional && e.code === "ENOENT") return []; throw e; }
  return validateJournalCsv(raw, name, columns);
}

export function validateJournalCsv(raw, name, columns = journalContract(name)) {
  const [header, ...rows] = parseJournalCsv(raw, name);
  if (JSON.stringify(header) !== JSON.stringify(columns)) throw new Error(name + ": falscher CSV-Header oder Spaltenreihenfolge");
  for (const [i, row] of rows.entries()) {
    const validTimestamp = ["GZ","LFD. NR."].includes(columns[0]) ? /^\d+$/.test(row[0]) && Number(row[0]) > 0
      : columns[0] === "timestamp" ? Number.isFinite(Date.parse(row[0])) : /^\d{2}\.\d{2}\.\d{4}[^\d]+\d{2}:\d{2}:\d{2}$/.test(row[0]);
    if (row.length !== columns.length || !validTimestamp) throw new Error(name + ": unvollständiger Datensatz " + (i + 2));
  }
  return rows;
}

// Compare complete append-only deltas and verify that existing evidence survives.
export function verifyJournalDelta(name, before, after, expectedWithoutTime) {
  return [...checkUnchangedPrefix(name, before, after),
    ...compareRows(name, expectedWithoutTime, withoutTimestamp(after.slice(before.length)))];
}

// Independent E-31 projection of the persisted current state. Neither the
// production BUSINESS_COLUMNS nor businessCsv() are used to produce expectations.
export function businessRows(items) {
  const dateTime = new Intl.DateTimeFormat("de-AT", { timeZone: "Europe/Vienna", day: "2-digit", month: "2-digit",
    year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  const cell = v => {
    const s = String(v ?? "").replace(/\r\n|\r|\n/g, "\r\n");
    return /^\s*[=+\-@]/.test(s) || /^[\t\r\n]/.test(s) ? "'" + s : s;
  };
  return [...items].sort((a,b) => Number(a.nr)-Number(b.nr)).map(item => {
    const first = item.history?.find(h => h.action === "create");
    const parts = first && Number.isFinite(new Date(first.ts).getTime())
      ? Object.fromEntries(dateTime.formatToParts(new Date(first.ts)).map(p => [p.type, p.value])) : null;
    const incoming = item.uebermittlungsart?.ein === true, outgoing = item.uebermittlungsart?.aus === true;
    const addresses = [];
    if (incoming && item.anvon) addresses.push(item.anvon);
    if (outgoing) {
      const recipient = item.ergehtAnText || (/^an\s*:/i.test(item.anvon || "") ? item.anvon : "");
      if (recipient) addresses.push(recipient);
    }
    const forwarding = (item.ergehtAn || []).filter(Boolean);
    const responsibility = [];
    for (const measure of item.massnahmen || []) {
      const name = String(measure?.verantwortlich ?? "").trim();
      if (name && !responsibility.includes(name)) responsibility.push(name);
    }
    const notes = [forwarding.length ? "Weiterleitung: " + forwarding.join(", ") : "",
      responsibility.length ? "Bearbeitung: " + responsibility.join(", ") : "", item.anmerkungen].filter(Boolean).join("; ");
    const subject = item.betreff || (String(item.information ?? "").split(/\r?\n/).map(s => s.trim()).find(Boolean) || "").slice(0, 160);
    return [item.nr, parts ? [parts.day, parts.month, parts.year].join(".") : "",
      parts ? [parts.hour, parts.minute, parts.second].join(":") : "", incoming ? "x" : "", outgoing ? "x" : "",
      addresses.join(" / "), subject, notes, item.businessContext?.stab, item.businessContext?.einsatztitel].map(cell);
  });
}
// Independent ETB projection of SQL rows. The same contract is used for
// functional and load acceptance, not the production CSV generator.
export function etbRows(stored) {
  const date=new Intl.DateTimeFormat("de-AT",{timeZone:"Europe/Vienna",day:"2-digit",month:"2-digit",year:"numeric"});
  const time=new Intl.DateTimeFormat("de-AT",{timeZone:"Europe/Vienna",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
  // Der Lasttest liest über psql/JSON: Zeitwerte kommen dort als Text statt als Date.
  return stored.map(e=>({...e,registered_at:new Date(e.registered_at),event_time:e.event_time?new Date(e.event_time):null})).map(e=>[
    String(e.nr),date.format(e.registered_at),time.format(e.registered_at),
    e.direction==="ein"?"x":"",e.direction==="aus"?"x":"",
    e.direction==="aus"?e.sender+" → "+e.address:e.sender,e.information,
    [e.gz!=null?"siehe Ablage GZ "+e.gz:"",e.event_time?"Ereigniszeit: "+date.format(e.event_time)+" "+time.format(e.event_time):"",
      e.source_mode==="auto"?"Automatischer ETB-Eintrag":"",e.incident_id?"Einsatzstelle "+e.incident_label:"",
      e.correction_of?"Korrektur zu ETB "+e.correction_of:"",e.notes].filter(Boolean).join("; "),e.stab,e.event
  ]);
}

export function verifyBusinessCsv(raw, items) {
  const rows = validateJournalCsv(raw, "Geschaeftsbuch.csv");
  const expected = businessRows(items);
  const errors = compareRows("Geschaeftsbuch.csv", expected, rows);
  if (new Set(rows.map(row => row[0])).size !== rows.length) errors.push("Geschaeftsbuch.csv: doppelte GZ");
  if (rows.some((row,i) => i > 0 && Number(row[0]) <= Number(rows[i-1][0]))) errors.push("Geschaeftsbuch.csv: GZ nicht aufsteigend");
  return errors;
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
      // after is a complete historical snapshot; never fill its missing optional
      // fields with values that were added during a later action.
      const s = event.after, u = s.uebermittlungsart || {};
      const measures = Array.from({ length: 5 }, (_, i) => {
        const m = s.massnahmen?.[i] || {};
        return [m.massnahme, m.verantwortlich, x(m.done)];
      }).flat();
      // Eingänge durch eine Stabsstelle (Telefon, Funk …) tragen in der Anlagezeile den Vermerk „Durch <Stelle> direkt kommuniziert …".
      const direct = event.action === "create" && s.directCommunication?.role
        ? (String(s.directCommunication.text || "").trim() || `Durch ${s.directCommunication.role} direkt kommuniziert`) : "";
      const confirmation = event.changes?.some(c => String(c.path).startsWith("otherRecipientConfirmation")) &&
        s.otherRecipientConfirmation?.confirmed ? event.by : direct;
      return strings([dateFormat.format(new Date(event.ts)), event.action, item.nr, s.zu,
        x(Number(s.printCount) > 0 || event.action==="print"), s.datum, s.zeit, event.action === "create" ? (s.createdBy ?? item.createdBy) : event.by,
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

// Compare only this exercise's IDs (plus its marker so an incorrectly assigned ID
// cannot hide a row). Rows must match the entire, ordered history per message.
// The server and remote test client may use different time zones; the CSV
// timestamp syntax is validated, while all other fields are compared exactly.
export function verifyProtocolRunCsv(raw, expected, run) {
  const rows = validateJournalCsv(raw, "protocol.csv");
  const ids = new Set(expected.map(e => String(e.item.id)));
  const tests = new Map();
  const errors = [];
  for (const row of rows) {
    if (!ids.has(row[36]) && !row[13].includes(`[${run}#`)) continue;
    if (!ids.has(row[36])) {
      errors.push(`protocol.csv: unerwartete Meldungs-ID ${row[36]} (GZ ${row[2]})`);
      continue;
    }
    const list = tests.get(row[36]) || [];
    list.push(row);
    tests.set(row[36], list);
  }
  for (const {item, expectDone, expectConfirmed, responsibleRoles = []} of expected) {
    const label = `GZ ${item.nr} (${item.id})`;
    const history = item.history || [];
    const actual = tests.get(String(item.id)) || [];
    // Independent exercise expectations: CSV and JSON could both omit an action.
    if (history[0]?.action !== "create" || history.filter(h => h.action === "create").length !== 1)
      errors.push(label + ": genau eine Anlage als erste Aktion erforderlich");
    const done = history.filter(h => h.action === "ms_done");
    if (done.length !== (expectDone ? 1 : 0) || done.some(h=>h.after?.DuMeBest!==true))
      errors.push(label + ": fehlender oder zusätzlicher Erledigt-Historieneintrag");
    if (expectConfirmed && !history.some(h => h.action === "update" &&
      h.changes?.some(c => String(c.path).startsWith("otherRecipientConfirmation")) &&
      h.after?.otherRecipientConfirmation?.confirmed === true &&
      h.after.otherRecipientConfirmation.byRole === "LTSTB"))
      errors.push(label + ": Bestätigungsänderung durch LtStb fehlt in Historie");
    for (const role of new Set(responsibleRoles)) {
      const matches = s => (s?.massnahmen || []).filter(m => String(m.verantwortlich).toUpperCase() === role);
      const allDone = state => matches(state).length>0 && matches(state).every(m=>m.done===true);
      if (!allDone(item) || !history.some((h,i) => i > 0 && h.action === "update" &&
        matches(history[i-1].after).some(m => !m.done) && allDone(h.after)))
        errors.push(label + ": Maßnahmenstatus " + role + " fehlt in Historie/Endstand");
    }
    if (Number(item.printCount) > 0 && !history.some(h => h.action === "print" && Number(h.printCount ?? h.pages) > 0))
      errors.push(label + ": Druckaktion fehlt in Historie");
    let want;
    try { want = withoutTimestamp(protocolRows([item])); }
    catch (error) { errors.push(label + ": " + error.message); continue; }
    if (JSON.stringify(want) !== JSON.stringify(withoutTimestamp(actual))) {
      errors.push(label + ": CSV-Historie Soll " + want.map(r=>r[0]).join(", ") +
        " / Ist " + actual.map(r=>r[1]).join(", "));
      const n = Math.min(want.length, actual.length);
      for (let i=0; i<n; i++) {
        const columns = want[i].map((v,j) => v===actual[i][j+1] ? null : PROTOCOL_COLUMNS[j+1]).filter(Boolean);
        if (columns.length) errors.push(label + ": Zeile " + (i+1) + " abweichende Spalten: " + columns.join(", "));
      }
    }
  }
  return {errors, rowCount: [...tests.values()].reduce((sum,list)=>sum+list.length,0)};
}


// Decode the actual ZIP workbook using an independent XML parser; compare every
// exported data cell (including hidden ETB context columns) against the CSV.
export function assertJournalWorkbook(bytes,csv,name,{etb=false,stab,event}={}){
  const expected=validateJournalCsv(csv,name);
  const rows=JSON.parse(execFileSync("python3",["-c",`
import io,sys,zipfile,json,xml.etree.ElementTree as ET
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as z:
    root=ET.fromstring(z.read("xl/worksheets/sheet1.xml"))
ns={"x":"http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
assert not root.findall(".//x:f",ns)
rows=[[c.findtext("x:is/x:t",default="",namespaces=ns) for c in r.findall("x:c",ns)] for r in root.findall(".//x:sheetData/x:row",ns)]
print(json.dumps({"rows":rows,"merges":[m.get("ref") for m in root.findall(".//x:mergeCell",ns)]}))
`],{input:bytes,encoding:"utf8",maxBuffer:32*1024*1024}));
  if(etb){
    assert.equal(rows.rows[0][0],"S3 - EINSATZTAGEBUCH");
    assert.deepEqual(rows.rows[1],["Dienststelle: "+stab,"Ereignis: "+event]);
    assert.ok(rows.merges.includes("A1:H1"));
    assert.deepEqual(rows.rows.slice(3),expected);
  }else assert.deepEqual(rows.rows,[journalContract(name),...expected]);
}
