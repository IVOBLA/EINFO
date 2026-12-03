import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { compareRows, checkUnchangedPrefix, readJournal, protocolRows, PROTOCOL_COLUMNS, TASK_COLUMNS, taskRow, BUSINESS_COLUMNS, verifyBusinessCsv, parseJournalCsv, validateJournalCsv, verifyJournalDelta, assertJournalCoverage } from "../../e2e/support/journal-integrity.mjs";
import { rewriteCsvFromJson, appendHistoryEntriesToCsv } from "../utils/protocolCsv.mjs";

test("Journalabgleich erkennt fehlende, zusätzliche, doppelte und inhaltlich falsche Zeilen", () => {
  const expected = [["a", "create"], ["b", "ms_done"]];
  assert.deepEqual(compareRows("CSV", expected, [["b", "ms_done"], ["a", "create"]]), []);
  for (const actual of [[], [expected[0]], [expected[0], expected[0]], [["a", "print"], expected[1]], [...expected, ["c", "create"]]])
    assert.notEqual(compareRows("CSV", expected, actual).length, 0);
  assert.deepEqual(checkUnchangedPrefix("CSV", expected, [...expected, ["c"]]), []);
  assert.notEqual(checkUnchangedPrefix("CSV", expected, [expected[1], expected[0]]).length, 0);
});

test("Original-CSV mit Unicode, Semikolon, Anführungszeichen und mehrzeiligem Inhalt stimmt mit vollständiger Historie überein", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "einfo-journal-test-"));
  const file = path.join(dir, "protocol.csv");
  try {
    const base = { id: "m1", nr: 1, createdBy: "Meldestelle", information: 'Überflutung; "Bach"\nZweite Zeile', datum: "03.12.2026", zeit: "10:00", printCount: 0, DuMeBest: false, ergehtAn: ["S2"], uebermittlungsart: { ein: true, kanalNr: "bot" } };
    const create = { ts: 100000, action: "create", by: base.createdBy, after: { ...base } };
    const done = { ts: 101000, action: "ms_done", by: base.createdBy, after: { ...base, DuMeBest: true } };
    const printed = { ts: 102000, action: "print", by: base.createdBy, after: { ...base, DuMeBest: true, printCount: 1 } };
    await rewriteCsvFromJson([{ ...base, history: [create] }], file);
    const final = { ...printed.after, history: [create, done, printed] };
    await appendHistoryEntriesToCsv(final, [done, printed], file);
    const rows = readJournal(dir, "protocol.csv", PROTOCOL_COLUMNS);
    assert.deepEqual(compareRows("protocol.csv", protocolRows([final]), rows), []);
    assert.notEqual(compareRows("protocol.csv", protocolRows([final]), rows.slice(1)).length, 0);
    rows[0][13] = "manipuliert";
    assert.notEqual(compareRows("protocol.csv", protocolRows([final]), rows).length, 0);
    fs.appendFileSync(file, "unvollständig");
    assert.throws(() => readJournal(dir, "protocol.csv", PROTOCOL_COLUMNS), /unvollständig/);
    assert.throws(() => readJournal(dir, "missing.csv", TASK_COLUMNS), { code: "ENOENT" });
    assert.deepEqual(readJournal(dir, "missing.csv", TASK_COLUMNS, true), []);
    assert.deepEqual(taskRow("S2", "Test", "Status geändert", { id: "t", title: "Hilfe", type: "Auftrag", desc: "A; B" }, "Neu", "In Bearbeitung"),
      ["S2", "Test", "Status geändert", "Hilfe", "Auftrag", "", "Neu", "In Bearbeitung", "", "A; B", "t"]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("Unabhängiger CSV-Prüfer verwirft abgeschnittene, vertauschte, zusätzliche und ungültig zitierte Daten", () => {
  assert.deepEqual(parseJournalCsv('\uFEFFa;b\r\n"m;""n""\r\nx";z\r\n'), [["a","b"],['m;"n"\r\nx',"z"]]);
  for (const bad of ['a;b\n"offen;z\n', 'a;b\n"ok"x;z\n', 'a;b\na"x;z\n', 'a;b\n1;2']) assert.throws(() => parseJournalCsv(bad));
  assert.throws(() => validateJournalCsv("DATUM;GZ\n", "Geschaeftsbuch.csv"), /Spaltenreihenfolge/);
  assert.throws(() => validateJournalCsv(BUSINESS_COLUMNS.join(";") + "\n1;x\n", "Geschaeftsbuch.csv"), /unvollständig/);
  const rows = [["a","b"],["c","d"]];
  assert.deepEqual(verifyJournalDelta("append", [rows[0]], rows, [["d"]]), []);
  for (const bad of [[rows[0]], [rows[0],rows[1],rows[1]], [rows[0],["c","f"]], [["A","b"],rows[1]]])
    assert.notEqual(verifyJournalDelta("append", [rows[0]], bad, [["d"]]).length, 0);
});
test("Geschäftsbuch: Sollwerte unabhängig von Exporter, alle Zellen und GZ-Reihenfolge", () => {
  const ts = Date.parse("2026-07-01T22:10:01Z");
  const items = [{nr:2,id:"intern",history:[{action:"create",ts}],betreff:"Interne Lage",uebermittlungsart:{intern:true}},
    {nr:1,id:"ein",history:[{action:"create",ts},{action:"update",ts:ts+1000}],betreff:'A; "B"',anvon:"FF",uebermittlungsart:{ein:true},ergehtAn:["S2"],anmerkungen:"S3 / S1 (S5)",businessContext:{stab:"Bezirk",einsatztitel:"Sturm"}},
    {nr:3,id:"aus",history:[{action:"create",ts}],betreff:"=Formel",uebermittlungsart:{aus:true},ergehtAnText:"Gemeinde"}];
  const header = BUSINESS_COLUMNS.join(";") + "\r\n";
  const r1 = '1;02.07.2026;00:10:01;x;;FF;"A; ""B""";"Weiterleitung: S2; S3 / S1 (S5)";Bezirk;Sturm\r\n';
  const r2 = '2;02.07.2026;00:10:01;;;;Interne Lage;;;\r\n';
  const r3 = "3;02.07.2026;00:10:01;;x;Gemeinde;'=Formel;;;\r\n";
  assert.deepEqual(verifyBusinessCsv(header+r1+r2+r3,items),[]);
  for(const bad of [header+r1+r2,header+r1+r1+r3,header+r2+r1+r3,header+r1.replace("FF","FALSCH")+r2+r3])
    assert.notEqual(verifyBusinessCsv(bad,items).length,0);
});
test("Neue Journale ohne Prüfvertrag oder Inhaltsszenario lassen CI scheitern", () => {
  assert.throws(() => assertJournalCoverage(["Neue_audit.csv"],new Set()), /Prüfvertrag/);
  assert.throws(() => assertJournalCoverage(["protocol.csv"],new Set()), /Inhaltsszenario/);
  assert.doesNotThrow(() => assertJournalCoverage(["Aufg_log_S6.csv"],new Set(["Aufg_log_<ROLLE>.csv"])));
});
