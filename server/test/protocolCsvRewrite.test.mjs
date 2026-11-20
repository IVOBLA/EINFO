import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import { CSV_HEADER, ensureCsvStructure, rewriteCsvFromJson } from "../utils/protocolCsv.mjs";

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

test("rewriteCsvFromJson: Bestätigungsänderung in der History wirft keinen Fehler", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "einfo-csv-"));
  const csv = path.join(dir, "protocol.csv");
  assert.doesNotThrow(() => rewriteCsvFromJson([entryWithConfirmChange()], csv));
  const lines = fs.readFileSync(csv, "utf8").trim().split(/\r?\n/);
  assert.equal(lines.length, 3); // Kopf + create + update
  assert.match(lines[2], /Leiter Stab/);
});

test("ensureCsvStructure: veralteter CSV-Kopf wird neu aufgebaut, Inhalt bleibt erhalten", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "einfo-csv-"));
  const csv = path.join(dir, "protocol.csv");
  fs.writeFileSync(csv, "ALTER;KOPF\r\nalte;zeile\r\n", "utf8");
  ensureCsvStructure([entryWithConfirmChange()], csv);
  const content = fs.readFileSync(csv, "utf8").replace(/^﻿/, "");
  const lines = content.trim().split(/\r?\n/);
  assert.equal(lines[0], CSV_HEADER.join(";"));
  assert.equal(lines.length, 3);
});
