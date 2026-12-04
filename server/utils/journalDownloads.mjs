import fs from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { roleApps } from "./roleApps.mjs";
import {contactJournal} from "../services/contactJournal.mjs";
import {configRoles} from "../services/configRoles.mjs";
import { withProtocolLock } from "./atomicFile.mjs";
import { fileMutex } from "./fileMutex.mjs";
import { businessCsv, readBusinessCsv } from "./geschaeftsbuch.mjs";
import { etbCsv } from "./einsatztagebuch.mjs";
import { protocolHistoryCsv } from "./protocolCsv.mjs";
import { projectLifecycleJournal } from "../services/operationalScenarioProjection.mjs";
import { BOARD_LOG_HEADERS } from "./boardTransaction.mjs";
import { AUFG_HEADERS,buildAufgabenLog } from "./aufgabenLog.mjs";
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
export async function hasJournalEditPermission(user, getRoles=configRoles.get) {
  const raw = await getRoles();
  const roles = Array.isArray(raw) ? raw : raw?.roles;
  if (!Array.isArray(roles)) throw new Error("Ungültige Rollenrichtlinie");
  const ids = new Set([user?.role, ...(Array.isArray(user?.roles) ? user.roles : [])].map(roleId).filter(Boolean));
  return roles.some(role => ids.has(roleId(role)) && roleApps(role).protokolle === "edit");
}
export async function hasJournalPermission(user, getRoles=configRoles.get) {
  const roles = await getRoles();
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
// SQL mode deliberately never opens retired operative CSV/JSON files.
const csvCell=value=>{
  let text=String(value??"");
  if(/^[\x00-\x20]*[=+\-@]/.test(text)||/^[\t\r\n]/.test(text))text="'"+text;
  return /[;"\r\n]/.test(text)?'"'+text.replaceAll('"','""')+'"':text;
};
const timeFormat=new Intl.DateTimeFormat("de-AT",{timeZone:"Europe/Vienna",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
function stamp(value){
  const p=Object.fromEntries(timeFormat.formatToParts(new Date(value)).map(part=>[part.type,part.value]));
  return p.day+"."+p.month+"."+p.year+" "+p.hour+":"+p.minute+":"+p.second;
}
const asCsv=(headers,rows)=>"\uFEFF"+[headers,...rows.map(row=>headers.map(h=>row[h]))].map(row=>row.map(csvCell).join(";")).join("\r\n")+"\r\n";
export function projectOperationalJournalRows(rows){
  const board=[],tasks=new Map(),uploads=[];
  for(const row of rows){
    const s=row.snapshot??{},p=row.previous??{},base={Zeitpunkt:stamp(row.recorded_at),Benutzer:row.actor_label};
    if(row.family==="attachment"&&s.parent?.kind==="incident"){
      uploads.push({...base,Aktion:row.action==="invite"?"incident_upload_invite_created":"incident_upload_file_uploaded",
        Einsatz:s.parentLabel??s.parent.id,Notiz:row.action==="invite"?`expiresAt=${s.expiresAt}`:`filename=${s.name}; size=${s.size}`});
    }else if(row.family==="attachment"&&s.parent?.kind==="task"){
      const role=s.role_id;
      if(typeof role!=="string"||!/^[A-Za-z0-9_-]+$/.test(role))continue;
      const records=tasks.get(role)??[];
      records.push({...buildAufgabenLog({role,user:row.actor_label,action:"edit",
        actionLabel:row.action==="delete"?"Datei geloescht":"Datei hochgeladen",
        item:{id:s.parent.id},note:`name=${s.name}, size=${s.size}`}),...base});
      tasks.set(role,records);
    }else if(row.family==="task"){
      const role=s.role_id;
      if(typeof role!=="string"||!/^[A-Za-z0-9_-]+$/.test(role))continue;
      const records=tasks.get(role)??[];
      records.push({...buildAufgabenLog({role,user:row.actor_label,action:row.action==="update"?"edit":row.action,
        item:{id:row.entity_id,title:s.title,type:s.details?.type,responsible:s.responsible_label,status:s.status,relatedIncidentId:s.incident_id,desc:s.description},
        fromStatus:["status","reorder"].includes(row.action)?p.status:"",toStatus:s.status,note:row.action==="link-protocol"?"Meldungsbezug hinzugefügt":undefined}), ...base});
      tasks.set(role,records);
    }else{
      const card=row.family==="incident";
      const prefix=s.card_kind!=="incident"?"B":s.origin==="import"?"E":"M";
      const columns={neu:"Neu","in-bearbeitung":"In Bearbeitung",erledigt:"Erledigt"};
      const created=row.action==="create",moved=row.action==="status";
      const action=card?(created?(s.origin==="import"?"Einsatz erstellt (Auto-Import)":"Einsatz erstellt"):
        ({status:"Status gewechselt",update:"Einsatz aktualisiert",reorder:"Position geändert",archive:"Einsatz archiviert"}[row.action]??row.action)):row.action;
      const note=created?[s.card_kind==="area"?"Freier Bereich":s.card_kind==="section"?"Abschnitt":"",s.details?.ort].filter(Boolean).join(" – "):"";
      board.push({...base,EinsatzID:card&&s.human_id?prefix+"-"+s.human_id:"",Einsatz:card?s.title:"",
        Aktion:action,Von:card?(created?columns[s.column_id]:moved?columns[p.column_id]:""):s.from,Nach:card?(moved?columns[s.column_id]:""):s.to,
        Einheit:card?"":[s.unit_label,s.organization_label].filter(Boolean).join(" ")||row.entity_id,
        Bemerkung:card?note:JSON.stringify(s),InternID:row.entity_id});
    }
  }
  return {lage:asCsv(BOARD_LOG_HEADERS,board),uploads:uploads.length?asCsv(["Zeitpunkt","Benutzer","Aktion","Einsatz","Notiz"],uploads):null,tasks:new Map([...tasks].map(([role,records])=>[role,asCsv(AUFG_HEADERS,records)]))};
}
async function operationalJournals(domain){
  const projected=await domain.snapshot(async(state,read)=>{
    if(!read)throw Object.assign(Error("Arbeitsbereich noch nicht eingerichtet"),{status:503});
    const [items,lifecycle,rows]=await Promise.all([read.protocolEntries(),read.lifecycleJournal(),read.operationalJournalRows()]);
    const journals=projectOperationalJournalRows(rows);
    return new Map([["geschaeftsbuch",businessCsv(items)],["meldungsverlauf",protocolHistoryCsv([...items,...projectLifecycleJournal(lifecycle)])],
      ["lage",journals.lage],...(journals.uploads?[["einsatzimport",journals.uploads]]:[]),...[...journals.tasks].map(([role,csv])=>["Aufg_log_"+role+".csv",csv])]);
  });
  return projected;
}
export async function listJournals(dataDir,sql=null) {
  const entries = await fs.readdir(dataDir, { withFileTypes: true });
  const names = new Set(entries.filter(e => e.isFile()).map(e => e.name));
  const tasks = [...(sql?sql.keys():names)].filter(n => /^Aufg_log_[A-Za-z0-9_-]+\.csv$/.test(n)).sort().map(n => ({
    id: n, title: "Aufgabenjournal – " + n.slice(9, -4), filename: n, source: n,
    description: "Änderungen im Aufgabenboard dieser Rolle."
  }));
  return [...fixed, ...tasks].map(j => ({ ...j, available: j.id === "etb" || (sql?sql.has(j.id):names.has(j.source)) }));
}
async function readRegularFile(file) {
  // Nur reguläre Dateien aus der Allowlist; insbesondere keine Symlinks.
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    if (!(await handle.stat()).isFile()) throw new Error("Keine reguläre Journaldatei");
    return await handle.readFile();
  } finally { await handle.close(); }
}
export async function downloadJournal(dataDir, id, withBoardLock, etb = null, domain=null,contactStore=contactJournal) {
  const sql=domain?(id==="kontakte"?new Map([["kontakte",await contactStore.csv()]]):await operationalJournals(domain)):null;
  const j = (await listJournals(dataDir,sql)).find(item => item.id === id && item.available);
  if (!j) return null;
  return readJournalEntry(dataDir, j, withBoardLock, etb,sql);
}
async function readJournalEntry(dataDir, j, withBoardLock, etb,sql=null) {
  if(sql?.has(j.id))return {filename:j.filename,body:Buffer.from(sql.get(j.id),"utf8")};
  if(sql&&j.id!=="etb")throw Error("Core-Journal nicht verfügbar");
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
export async function listJournalsWithPeriod(dataDir, withBoardLock, etb,domain=null,contactStore=contactJournal) {
  const sql=domain?await operationalJournals(domain):null;
  if(sql)sql.set("kontakte",await contactStore.csv());
  const journals = await listJournals(dataDir,sql);
  const result = [];
  for (const j of journals) {
    let period = { status: "unavailable" };
    if (j.available) {
      try {
        const snapshot = await readJournalEntry(dataDir, j, withBoardLock, etb,sql);
        period = journalPeriod(snapshot.body.toString("utf8"));
      } catch (error) {
        console.error("[protokolle] Zeitraum nicht verfügbar:", j.id, error.message);
      }
    }
    result.push({ ...j, period });
  }
  return result;
}
