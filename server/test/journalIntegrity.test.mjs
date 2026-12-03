import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { compareRows, checkUnchangedPrefix, readJournal, protocolRows, PROTOCOL_COLUMNS, TASK_COLUMNS, taskRow } from "../../e2e/support/journal-integrity.mjs";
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
