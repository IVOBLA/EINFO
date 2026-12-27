import path from "node:path";
import { randomUUID } from "node:crypto";
import { readVersionedJson } from "./versionedJson.mjs";
import { discardText } from "./protocolDiscard.mjs";
import { readJsonArrayStrict, withProtocolLock, writeJsonWithBackup } from "./atomicFile.mjs";

// Info E-31, Abschnitt C/3 und Formular S6: ausschließlich fachliche Geschäftsbuchfelder.
// Die acht Tabellenspalten folgen der Reihenfolge des S6-Formulars; die beiden
// Kopfangaben folgen am Ende der CSV-Zeile, damit jede Zeile selbstständig bleibt.
export const BUSINESS_COLUMNS = ["GZ", "DATUM", "UHRZEIT", "EIN", "AUS",
  "EINGEGANGEN VON / WEITERGELEITET AN", "BETREFF", "ANMERKUNGEN", "DIENSTSTELLE", "EREIGNIS"];
const date = new Intl.DateTimeFormat("de-AT", { timeZone: "Europe/Vienna", day: "2-digit", month: "2-digit", year: "numeric" });
const time = new Intl.DateTimeFormat("de-AT", { timeZone: "Europe/Vienna", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
function csvCell(value) {
  let s = String(value ?? "").replace(/\r\n|\r|\n/g, "\r\n");
  if (/^[\x00-\x20]*[=+\-@]/.test(s) || /^[\t\r\n]/.test(s)) s = "'" + s;
  return /[;"\r\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
}
export const sanitizeZu = value => typeof value === "string" ? value.trim() : "";
export function subjectFromInformation(information) {
  return String(information ?? "").split(/\r?\n/).find(line => line.trim())?.trim().slice(0, 160) || "";
}
export function businessCsv(items) {
  if (!Array.isArray(items)) throw new Error("Ungültiges Geschäftsbuch");
  const numbers = new Set(), ids = new Set();
  for (const item of items) {
    const nr = Number(item?.nr), id = String(item?.id ?? "").trim();
    if (!Number.isSafeInteger(nr) || nr <= 0 || !id || numbers.has(nr) || ids.has(id))
      throw new Error("Geschäftsbuch enthält ungültige oder doppelte Kennungen");
    numbers.add(nr); ids.add(id);
  }
  const rows = [...items].sort((a,b) => Number(a.nr)-Number(b.nr)).map(item => {
    const creation = item.history?.find?.(h => h?.action === "create");
    const ts = creation?.ts;
    const registered = ts != null && Number.isFinite(new Date(ts).getTime()) ? new Date(ts) : null;
    const u = item.uebermittlungsart || {}, context = item.businessContext || {};
    const incoming = u.ein === true, outgoing = u.aus === true;
    const sender = incoming ? item.anvon : "";
    const recipient = outgoing ? item.ergehtAnText || (/^an\s*:/i.test(item.anvon || "") ? item.anvon : "") : "";
    const forwarded = Array.isArray(item.ergehtAn) ? item.ergehtAn.filter(Boolean).join(", ") : "";
    const responsible = [...new Set((Array.isArray(item.massnahmen) ? item.massnahmen : [])
      .map(m => String(m?.verantwortlich ?? "").trim()).filter(Boolean))].join(", ");
    const notes = [item.discarded && "VERWORFEN – " + discardText(item.discarded), forwarded && "Weiterleitung: " + forwarded,
      responsible && "Bearbeitung: " + responsible, item.anmerkungen].filter(Boolean).join("; ");
    return [item.nr, registered ? date.format(registered) : "",
      registered ? time.format(registered) : "", incoming ? "x" : "", outgoing ? "x" : "",
      [sender, recipient].filter(Boolean).join(" / "), item.betreff || subjectFromInformation(item.information), notes, context.stab, context.einsatztitel];
  });
  return "\uFEFF" + [BUSINESS_COLUMNS, ...rows].map(row => row.map(csvCell).join(";")).join("\r\n") + "\r\n";
}
export async function readBusinessCsv(dataDir) {
  const file = path.join(dataDir, "protocol.json");
  return withProtocolLock(file, async () => {
    const items=await readJsonArrayStrict(file,{allowMissing:false});
    // Same missing-ID migration as the protocol writer. Persist under its lock;
    // never renumber a GZ or manufacture historical journal events.
    let migrated=false;
    for(const item of items) if(item && !item.id){item.id=randomUUID();migrated=true;}
    const csv=businessCsv(items); // validate before any write
    if(migrated) await writeJsonWithBackup(file,JSON.stringify(items,null,2));
    return csv;
  });
}
export async function captureBusinessContext(dataDir) {
  let scenario = {};
  try { scenario = await readVersionedJson(path.join(dataDir, "scenario_config.json")); }
  catch (err) { if (err.code !== "ENOENT") throw err; }
  return { scenarioId: scenario?.scenarioId ?? null, einsatztitel: scenario?.einsatztitel ?? null,
    stab: scenario?.dienststelle ?? scenario?.stab ?? null };
}

export async function businessFieldsForMail(dataDir,subject,information) {
  return {betreff:String(subject??"").trim()||subjectFromInformation(information),anmerkungen:"",businessContext:await captureBusinessContext(dataDir)};
}
