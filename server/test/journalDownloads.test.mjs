import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { businessCsv, BUSINESS_COLUMNS, captureBusinessContext, businessFieldsForMail } from "../utils/geschaeftsbuch.mjs";
import { parseCsvRecords, CSV_HEADER, ensureCsvStructure, appendHistoryEntriesToCsv, joinCsvRow } from "../utils/protocolCsv.mjs";
import { mayDownloadJournals, hasJournalPermission, listJournals, listJournalsWithPeriod, downloadJournal,projectOperationalJournalRows } from "../utils/journalDownloads.mjs";

const first = {
  nr: 1, id: "uuid-1", datum: "2026-12-03", zeit: "10:15", createdBy: "Meldestelle",
  businessContext: { scenarioId: "event-1", einsatztitel: "Hochwasser", stab: "Stab", userId: 7 },
  meta: { createdByRole: "MS", originTaskId: "task-1" },
  uebermittlungsart: { ein: true, kanalNr: "Funk 1" }, anvon: "Von: S2", infoTyp: "Auftrag",
  betreff: 'Brücke; "Nord"', information: "Erste Zeile\nZweite Zeile",
  zu: "3", prioritaet: true, ergehtAn: ["S2", "S3"], ergehtAnText: "Gemeinde",
  massnahmen: [{ massnahme: "Sperren", verantwortlich: "S3", done: true }],
  rueckmeldung1: "Erledigt", rueckmeldung2: "Kontrolle", lagebericht: "Sicher",
  otherRecipientConfirmation: { confirmed: true, by: "S3" }, msManualLtStbConfirmation: { by: "MS" },
  directCommunication: { role: "S2" }, DuMeBest: true, printCount: 2,
  dokumentReferenzen: ["doc-1"], anmerkungen: "=1+1",
  history: [{ action: "create", ts: 1000, by: "Meldestelle" }, { action: "update", ts: 2000 }, { action: "print", ts: 3000 }],
};

test("Geschäftsbuch: jede Geschäftszahl genau einmal mit aktuellem vollständigem Inhalt", () => {
  const second = { nr: 2, id: "uuid-2", information: "Altbestand", uebermittlungsart: { intern: true } };
  const csv = businessCsv([second, first]);
  const [header, ...rows] = parseCsvRecords(csv);
  assert.deepEqual(header, ["GZ", "DATUM", "UHRZEIT", "EIN", "AUS", "EINGEGANGEN VON / WEITERGELEITET AN", "BETREFF", "ANMERKUNGEN", "DIENSTSTELLE", "EREIGNIS"]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], ["1", "01.01.1970", "01:00:01", "x", "", "Von: S2", 'Brücke; "Nord"', "Weiterleitung: S2, S3; =1+1", "Stab", "Hochwasser"]);
  assert.deepEqual(rows[1], ["2", "", "", "", "", "", "Altbestand", "", "", ""]);
  assert.equal(rows[1].length, header.length);
  assert.equal(businessCsv([{ ...first, anmerkungen: "=2+2", ergehtAn: [] }]).includes("'=2+2"), true);
  assert.deepEqual(parseCsvRecords(businessCsv([])), [BUSINESS_COLUMNS]);
  assert.throws(() => businessCsv([first, { ...first, id: "other" }]), /doppelte/);
  assert.throws(() => businessCsv([first, { ...first, nr: 2 }]), /doppelte/);
  assert.throws(() => businessCsv([{ nr: 0 }]), /ungültige/);
});

test("Protokollrechte: Standard Admin, explizites none, view/edit, mehrere Rollen und alte capabilities", () => {
  const policy = { roles: [
    { id: "Admin", apps: {} }, { id: "MS", apps: { protokolle: "none" } },
    { id: "S2", apps: { protokolle: "view" } }, { id: "S3", capabilities: ["protokolle:edit"] }
  ] };
  assert.equal(mayDownloadJournals(null, policy), false);
  assert.equal(mayDownloadJournals({ role: "Admin" }, policy), true);
  assert.equal(mayDownloadJournals({ role: "MS" }, policy), false);
  assert.equal(mayDownloadJournals({ roles: ["MS", { id: "S2" }] }, policy), true);
  assert.equal(mayDownloadJournals({ role: "s3" }, policy), true);
  assert.equal(mayDownloadJournals({ role: "S9" }, policy), false);
  policy.roles[0].apps.protokolle = "none";
  assert.equal(mayDownloadJournals({ role: "Admin" }, policy), false);
  assert.throws(() => mayDownloadJournals({ role: "Admin" }, {}), /Rollenrichtlinie/);
});

test("Downloads: gespeicherter Bestand, unveränderte Originalhistorie, erlaubte Dateien und aktuelle Rechte", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "einfo-journal-download-"));
  const jsonFile = path.join(dir, "protocol.json");
  const rolesFile = path.join(dir, "user", "User_roles.json");
  const raw = Buffer.from("Original;Historie\r\n");
  const direct = fn => fn();
  try {
    await fs.mkdir(path.dirname(rolesFile));
    await fs.writeFile(rolesFile, JSON.stringify({ roles: [{ id: "MS", apps: { protokolle: "view" } }] }));
    assert.equal(await hasJournalPermission({ role: "MS" }, ()=>fs.readFile(rolesFile,"utf8").then(JSON.parse)), true);
    await fs.writeFile(rolesFile, JSON.stringify({ roles: [{ id: "MS", apps: { protokolle: "none" } }] }));
    assert.equal(await hasJournalPermission({ role: "MS" }, ()=>fs.readFile(rolesFile,"utf8").then(JSON.parse)), false);
    await fs.writeFile(jsonFile, JSON.stringify([first]));
    await fs.writeFile(path.join(dir, "protocol.csv"), raw);
    await fs.writeFile(path.join(dir, "Aufg_log_S2.csv"), "Aufgaben\r\n");
    await fs.writeFile(path.join(dir, "password.csv"), "geheim");
    await fs.writeFile(path.join(dir, "scenario_config.json"), '{"scenarioId":"new","einsatztitel":"Neu"}');
    assert.deepEqual(await captureBusinessContext(dir), { scenarioId: "new", einsatztitel: "Neu", stab: null });
    if (process.platform !== "win32") await fs.symlink(path.join(dir, "password.csv"), path.join(dir, "Aufg_log_SECRET.csv"));
    assert.deepEqual((await listJournals(dir)).filter(j => j.available).map(j => j.id), ["etb", "geschaeftsbuch", "meldungsverlauf", "Aufg_log_S2.csv"]);
    const output = await downloadJournal(dir, "geschaeftsbuch", direct);
    assert.equal(output.filename, "Geschaeftsbuch.csv");
    assert.deepEqual(parseCsvRecords(output.body.toString("utf8")), parseCsvRecords(businessCsv([first])));
    assert.deepEqual(await downloadJournal(dir, "meldungsverlauf", direct), { filename: "protocol.csv", body: raw });
    assert.deepEqual(await fs.readFile(path.join(dir, "protocol.csv")), raw);
    assert.equal((await downloadJournal(dir, "Aufg_log_S2.csv", direct)).body.toString(), "Aufgaben\r\n");
    for (const forbidden of ["password.csv", "../protocol.json", "Aufg_log_SECRET.csv", "kontakte"])
      assert.equal(await downloadJournal(dir, forbidden, direct), null);
    await fs.writeFile(jsonFile, "{");
    await assert.rejects(downloadJournal(dir, "geschaeftsbuch", direct), /JSON-Datei nicht lesbar/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("Upgrade von protocol.csv: jede bisherige Zeile bleibt erhalten; neue Änderungen enthalten Betreff und Anmerkungen", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "einfo-gz-migration-"));
  const file = path.join(dir, "protocol.csv");
  try {
    const header = CSV_HEADER.slice(0, -2);
    const old = header.map((_, i) => i === 1 ? "create" : i === 2 ? "0" : i === 13 ? "Stab; gestartet" : i === 36 ? "sys-id" : "");
    await fs.writeFile(file, "\uFEFF" + header.join(";") + "\r\n" + joinCsvRow(old) + "\r\n");
    await ensureCsvStructure([], file);
    const before = parseCsvRecords(await fs.readFile(file, "utf8"));
    assert.deepEqual(before, [CSV_HEADER, [...old, "", ""]]);
    const created = { ...first, betreff: "Alt", anmerkungen: "" };
    const changed = { ...first, betreff: "Neu", anmerkungen: "S3" };
    await appendHistoryEntriesToCsv(changed, [
      { action: "create", ts: 1000, by: "MS", after: created },
      { action: "update", ts: 2000, by: "MS", after: changed },
    ], file);
    const after = parseCsvRecords(await fs.readFile(file, "utf8"));
    assert.deepEqual(after.slice(0,2), before);
    assert.deepEqual(after.slice(2).map(r => [r[1], r[2], ...r.slice(-2)]), [["create", "1", "Alt", ""], ["update", "1", "Neu", "S3"]]);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("ETB und Geschäftsbuch: unabhängige Daten, Spalten, Nummern, Zeiträume und kein Fallback", async () => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"etb-separate-"));
  const read=fn=>fn(), original={...first, nr:42, betreff:"Nur Geschäftsbuch"};
  let entries=[];
  const etb={list:async()=>({entries})};
  try {
    await fs.writeFile(path.join(dir,"protocol.json"),JSON.stringify([original]));
    await fs.writeFile(path.join(dir,"protocol.csv"),"ZEITPUNKT;AKTION\r\n03.12.2026, 08:00:00;create\r\n03.12.2026, 11:23:45;update\r\n");
    const gz=await downloadJournal(dir,"geschaeftsbuch",read,etb);
    const empty=await downloadJournal(dir,"etb",read,etb);
    assert.equal(empty.filename,"Einsatztagebuch.csv");
    assert.deepEqual(parseCsvRecords(empty.body.toString()),[["LFD. NR.","DATUM","UHRZEIT","EIN","AUS","ABSENDER / EMPFÄNGER DER INFORMATION","INFORMATION","ANMERKUNGEN","DIENSTSTELLE","EREIGNIS"]]);
    entries=[{nr:1,registered_at:"2026-12-03T10:00:00Z",direction:"intern",actor_name:"Anna",actor_roles:["S3"],information:"Nur ETB: Entscheidung",notes:"Grund",gz:42,stab:"Stab",event:"Hochwasser"}];
    const filled=await downloadJournal(dir,"etb",read,etb);
    assert.deepEqual(parseCsvRecords(filled.body.toString())[1],["1","03.12.2026","11:00:00","","","S3 – Anna","Nur ETB: Entscheidung","siehe Ablage GZ 42; Grund","Stab","Hochwasser"]);
    assert.ok(!filled.body.toString().includes("Nur Geschäftsbuch"));
    assert.deepEqual(await downloadJournal(dir,"geschaeftsbuch",read,etb),gz);
    assert.ok(!gz.body.toString().includes("Nur ETB"));
    const periods=Object.fromEntries((await listJournalsWithPeriod(dir,read,etb)).map(j=>[j.id,j.period]));
    assert.deepEqual(periods.etb,{status:"complete",from:"03.12.2026 11:00:00",to:"03.12.2026 11:00:00",entryCount:1});
    assert.deepEqual(periods.geschaeftsbuch,{status:"complete",from:"01.01.1970 01:00:01",to:"01.01.1970 01:00:01",entryCount:1});
    assert.deepEqual(periods.meldungsverlauf,{status:"complete",from:"03.12.2026 08:00:00",to:"03.12.2026 11:23:45",entryCount:2});
    await assert.rejects(downloadJournal(dir,"etb",read,{list:async()=>({entries:[original]})}),/Ungültige Einsatztagebuch/);
    await assert.rejects(downloadJournal(dir,"etb",read,{list:async()=>{throw new Error("DB unavailable")}}),/DB unavailable/);
    assert.deepEqual(await downloadJournal(dir,"geschaeftsbuch",read,etb),gz);
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
});

test("Codex P1/P2: Altbestand ohne ID und Mail-Betreff mit Ereigniskontext",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"journal-legacy-mail-"));
  try {
    const file=path.join(dir,"protocol.json");
    const legacy={nr:7,information:"Alt",history:[{action:"create",ts:1000}]};
    await fs.writeFile(file,JSON.stringify([legacy]));
    const first=await downloadJournal(dir,"geschaeftsbuch",fn=>fn());
    const migrated=JSON.parse(await fs.readFile(file,"utf8"))[0];
    assert.ok(migrated.id);assert.equal(migrated.nr,7);assert.deepEqual(migrated.history,legacy.history);
    assert.deepEqual(await downloadJournal(dir,"geschaeftsbuch",fn=>fn()),first);
    assert.equal(JSON.parse(await fs.readFile(file,"utf8"))[0].id,migrated.id);
    assert.equal(parseCsvRecords(first.body.toString())[1][0],"7");
    await fs.writeFile(path.join(dir,"scenario_config.json"),JSON.stringify({scenarioId:"event-7",einsatztitel:"Hochwasser",dienststelle:"Stab"}));
    const fields=await businessFieldsForMail(dir,"Wichtiger E-Mail-Betreff","Davon abweichender Mailtext");
    assert.deepEqual(fields,{betreff:"Wichtiger E-Mail-Betreff",anmerkungen:"",businessContext:{scenarioId:"event-7",einsatztitel:"Hochwasser",stab:"Stab"}});
    const row=parseCsvRecords(businessCsv([{...migrated,...fields}]))[1];
    assert.equal(row[6],"Wichtiger E-Mail-Betreff");assert.deepEqual(row.slice(8),["Stab","Hochwasser"]);
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test("SQL journal mode uses one scoped snapshot and does not inspect legacy operative contents",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-core-journal-"));
  try{
    for(const file of ["protocol.json","protocol.csv","Lage_log.csv","Aufg_log_S4.csv","Einsatz_upload_log.csv","contacts_audit.csv"])
      await fs.writeFile(path.join(dir,file),"LEGACY_NOT_READ");
    let count=0;
    const at="2026-12-04T10:00:00Z";
    const domain={snapshot:async fn=>{count++;return fn({scenario_id:"workspace"},{protocolEntries:async()=>[first],
      lifecycleJournal:async()=>[],operationalJournalRows:async()=>[
        {family:"incident",entity_id:"incident",action:"create",recorded_at:at,actor_label:"CI",snapshot:{human_id:1,card_kind:"incident",origin:"manual",title:"Test",column_id:"neu"}},
        {family:"task",entity_id:"task",action:"status",recorded_at:at,actor_label:"CI",snapshot:{role_id:"S3",title:"Aufgabe",status:"Erledigt"},previous:{status:"Neu"}},
        {family:"attachment",entity_id:"attachment",action:"upload",recorded_at:at,actor_label:"CI",snapshot:{role_id:"S3",parent:{kind:"task",id:"task"},name:"plan.pdf",size:123}}
      ]});}};
    const contacts={csv:async()=> "timestamp;user;roles;action;contact_id;result;detail\n"}, etb={list:async()=>({entries:[]})}, boardLock=()=>{throw Error("legacy lock used")};
    const items=await listJournalsWithPeriod(dir,boardLock,etb,domain,contacts);
    assert.equal(count,1);
    assert.ok(items.find(j=>j.id==="kontakte").available);
    assert.doesNotMatch((await downloadJournal(dir,"kontakte",boardLock,etb,domain,contacts)).body.toString(),/LEGACY_NOT_READ/);
    assert.ok(items.some(j=>j.id==="Aufg_log_S3.csv"&&j.available));
    assert.ok(!items.some(j=>j.id==="Aufg_log_S4.csv"));
    assert.equal(items.find(j=>j.id==="einsatzimport").available,false);
    const result=await downloadJournal(dir,"lage",boardLock,etb,domain,contacts);
    assert.match(result.body.toString(),/M-1;Test;Einsatz erstellt/);
    assert.doesNotMatch(result.body.toString(),/LEGACY_NOT_READ/);
    assert.equal(await downloadJournal(dir,"einsatzimport",boardLock,etb,domain,contacts),null);
    const task=await downloadJournal(dir,"Aufg_log_S3.csv",boardLock,etb,domain,contacts);
    assert.match(task.body.toString(),/Neu;Erledigt/);
    assert.match(task.body.toString(),/Datei hochgeladen/);
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test("SQL incident upload journal preserves human incident labels and action names",()=>{
  const at="2026-12-04T10:00:00Z";
  const rows=[{family:"attachment",entity_id:"uuid",recorded_at:at,actor_label:"MS",action:"invite",
    snapshot:{parent:{kind:"incident",id:"uuid"},parentLabel:"E-42",expiresAt:at}},
    {family:"attachment",entity_id:"file",recorded_at:at,actor_label:"Mobil",action:"upload",
    snapshot:{parent:{kind:"incident",id:"uuid"},parentLabel:"E-42",name:"plan.pdf",size:51}}];
  const {uploads,lage}=projectOperationalJournalRows(rows);
  assert.match(uploads,/incident_upload_invite_created;E-42/);
  assert.match(uploads,/incident_upload_file_uploaded;E-42/);
  assert.match(uploads,/plan.pdf/);
  assert.doesNotMatch(lage,/plan.pdf/);
});

test("SQL Lagejournal retains historic German status names, creation location and immutable IDs",()=>{
  const at="2026-12-04T10:00:00Z",snapshot={human_id:7,card_kind:"incident",origin:"manual",title:"Wasser",column_id:"neu",details:{ort:"Feldkirchen"}};
  const base={family:"incident",entity_id:"uuid",recorded_at:at,actor_label:"S2"};
  const {lage}=projectOperationalJournalRows([{...base,action:"create",snapshot},{...base,action:"status",snapshot:{...snapshot,column_id:"in-bearbeitung"},previous:snapshot}]);
  const rows=parseCsvRecords(lage);
  assert.deepEqual(rows.slice(1).map(r=>r.slice(1)),[
    ["S2","M-7","Wasser","Einsatz erstellt","Neu","","","Feldkirchen","uuid"],
    ["S2","M-7","Wasser","Status gewechselt","Neu","In Bearbeitung","","","uuid"]
  ]);
});
