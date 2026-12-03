import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import { CSV_HEADER, ensureCsvStructure, rewriteCsvFromJson, ensureCreateRowInCsv, parseCsvRecords, joinCsvRow, appendHistoryEntriesToCsv } from "../utils/protocolCsv.mjs";

const entryWithConfirmChange = () => ({
  nr: 3,
  id: "id-3",
  datum: "2026-11-19",
  zeit: "09:00",
  anvon: "Von: Florian Gnesau",
  infoTyp: "Information",
  information: "Test",
  uebermittlungsart: { kanalNr: "", ein: true, aus: false },
  otherRecipientConfirmation: { confirmed: true, by: "Leiter Stab", byRole: "LTSTB", at: 1 },
  history: [
    { ts: 1, action: "create", by: "MS1", after: { otherRecipientConfirmation: { confirmed: false } } },
    {
      ts: 2,
      action: "update",
      by: "Leiter Stab",
      changes: [{ path: "otherRecipientConfirmation.confirmed", before: false, after: true }],
      after: { otherRecipientConfirmation: { confirmed: true, by: "Leiter Stab" } },
    },
  ],
});

test("rewriteCsvFromJson: Bestätigungsänderung in der History wirft keinen Fehler", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "einfo-csv-"));
  const csv = path.join(dir, "protocol.csv");
  await assert.doesNotReject(rewriteCsvFromJson([entryWithConfirmChange()], csv));
  const lines = fs.readFileSync(csv, "utf8").trim().split(/\r?\n/);
  assert.equal(lines.length, 3); // Kopf + create + update
  assert.match(lines[2], /Leiter Stab/);
});

test("ensureCsvStructure: veralteter CSV-Kopf wird neu aufgebaut, Inhalt bleibt erhalten", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "einfo-csv-"));
  const csv = path.join(dir, "protocol.csv");
  fs.writeFileSync(csv, "ALTER;KOPF\r\nalte;zeile\r\n", "utf8");
  await ensureCsvStructure([entryWithConfirmChange()], csv);
  const content = fs.readFileSync(csv, "utf8").replace(/^﻿/, "");
  const lines = content.trim().split(/\r?\n/);
  assert.equal(lines[0], CSV_HEADER.join(";"));
  assert.equal(lines.length, 3);
});

test("ensureCreateRowInCsv: fehlende Anlage-Zeile wird einmalig nachgetragen", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "einfo-csv-"));
  const csv = path.join(dir, "protocol.csv");
  const item = entryWithConfirmChange();
  assert.equal(await ensureCreateRowInCsv(item, csv), true);   // CSV fehlt -> Kopf + create
  assert.equal(await ensureCreateRowInCsv(item, csv), false);  // ID vorhanden -> nichts
  const lines = fs.readFileSync(csv, "utf8").replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  assert.equal(lines.length, 2);
  assert.equal(lines[0], CSV_HEADER.join(";"));
  assert.match(lines[1], /;create;/);
  const row=parseCsvRecords(lines.join("\r\n"))[1];
  assert.equal(row[CSV_HEADER.indexOf("ID")],"id-3");
  assert.equal(row[CSV_HEADER.indexOf("BETREFF")],"");
  assert.equal(row[CSV_HEADER.indexOf("ANMERKUNGEN")],"");
});

test("ensureCreateRowInCsv: ohne create-Eintrag oder ID passiert nichts", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "einfo-csv-"));
  const csv = path.join(dir, "protocol.csv");
  assert.equal(await ensureCreateRowInCsv({ id: "x", history: [] }, csv), false);
  assert.equal(await ensureCreateRowInCsv({ history: [{ action: "create", ts: 1 }] }, csv), false);
  assert.equal(fs.existsSync(csv), false);
});

test("Codex P2: create-Zeile fehlt, spätere Zeile derselben Meldung vorhanden -> create wird nachgetragen", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "einfo-csv-"));
  const csv = path.join(dir, "protocol.csv");
  const item = entryWithConfirmChange();
  // nur die spätere update-Zeile ist in der CSV (create-Anhängen war fehlgeschlagen)
  await appendHistoryEntriesToCsv(item, [item.history[1]], csv);
  assert.ok(fs.readFileSync(csv, "utf8").includes("id-3"));
  assert.equal(await ensureCreateRowInCsv(item, csv), true);
  assert.equal(await ensureCreateRowInCsv(item, csv), false);
  const recs = parseCsvRecords(fs.readFileSync(csv, "utf8"));
  const actionCol = CSV_HEADER.indexOf("AKTION");
  const idCol = CSV_HEADER.indexOf("ID");
  assert.equal(recs.filter((r) => r[idCol] === "id-3" && r[actionCol] === "create").length, 1);
  assert.equal(recs.filter((r) => r[idCol] === "id-3").length, 2);
});

test("parseCsvRecords: Anführungszeichen, Semikolon und mehrzeilige Felder", async () => {
  const rows = [
    ["a", 'Text mit "Zitat"', "x;y"],
    ["b", "Zeile 1\nZeile 2", "z"],
  ];
  const content = "\uFEFF" + rows.map(joinCsvRow).join("\r\n") + "\r\n";
  const recs = parseCsvRecords(content);
  assert.equal(recs.length, 2);
  assert.deepEqual(recs[0], ["a", 'Text mit "Zitat"', "x;y"]);
  assert.deepEqual(recs[1], ["b", "Zeile 1\r\nZeile 2", "z"]);
});

test("Vergangene Zustände werden beim Wiederaufbau nicht mit späteren Feldern ergänzt", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "einfo-csv-"));
  try {
    const csv = path.join(dir, "protocol.csv");
    const base = {nr:42,id:"id-42",createdBy:"MS",information:"Erste Meldung",printCount:0};
    const created={ts:1000,action:"create",by:"MS",after:{...base}};
    const updated={ts:2000,action:"update",by:"MS",after:{...base,information:"Korrektur",prioritaet:true}};
    const final={...updated.after,DuMeBest:true};
    const done={ts:3000,action:"ms_done",by:"MS",after:final};
    const item={...final,history:[created,updated,done]};
    await appendHistoryEntriesToCsv(item,[created,updated,done],csv);
    const appended=fs.readFileSync(csv,"utf8");
    const rows=parseCsvRecords(appended).slice(1);
    assert.deepEqual(rows.map(r=>[r[2],r[12],r[13],r[19],r[36]]),[
      ["42","","Erste Meldung","","id-42"],["42","x","Korrektur","","id-42"],["42","x","Korrektur","x","id-42"]
    ]);
    await rewriteCsvFromJson([item],csv);
    assert.equal(fs.readFileSync(csv,"utf8"),appended);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

test("Legacy-Chatbot-Anlage mit leerem oder partiellem after behält Meldungsdaten", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "einfo-csv-chatbot-"));
  try {
    const csv = path.join(dir, "protocol.csv");
    const base = { id:"bot-1", nr:7, datum:"2026-12-03", zeit:"09:15", anvon:"S2",
      infoTyp:"Auftrag", information:"Pumpen", uebermittlungsart:{ein:true,kanalNr:"CHATBOT"},
      ergehtAn:["S3"], ergehtAnText:"S3", massnahmen:[{massnahme:"Prüfen",verantwortlich:"S3"}],
      DuMeBest:true, betreff:"Späterer Betreff", printCount:2 };
    const history = [
      {action:"create",ts:1000,by:"LTSTB",after:{}},
      {action:"update",ts:2000,by:"S2",after:{information:"Historischer Text"}}
    ];
    const item={...base,history};
    assert.equal(await ensureCreateRowInCsv(item,csv),true);
    await appendHistoryEntriesToCsv(item,[history[1]],csv);
    const content=fs.readFileSync(csv,"utf8");
    const [header,...rows]=parseCsvRecords(content);
    const record=Object.fromEntries(header.map((key,i)=>[key,rows[0][i]]));
    for(const [key,value] of Object.entries({
      DATUM:"2026-12-03", ZEIT:"09:15", "AN/VON":"S2", EING:"x", KANAL:"CHATBOT",
      INFORMATION:"Pumpen", ERGEHT_AN:"S3", M1:"Prüfen", V1:"S3", ERLEDIGT:"", DRUCK:"", BETREFF:""
    })) assert.equal(record[key],value,key);
    assert.equal(rows[1][header.indexOf("INFORMATION")],"Historischer Text");
    await rewriteCsvFromJson([item],csv);
    assert.equal(fs.readFileSync(csv,"utf8"),content);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
