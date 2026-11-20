import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import { ensureCreateRowInAufgLog } from "../utils/tasksService.mjs";
import { parseCsvRecords } from "../utils/protocolCsv.mjs";
import { AUFG_HEADERS } from "../utils/aufgabenLog.mjs";

const card = (extra = {}) => ({
  id: "p-1795000000000-abcd",
  title: "Pumpen bereitstellen",
  desc: "Zeile 1\nZeile 2; mit \"Zitat\"",
  responsible: "S4",
  status: "Neu",
  meta: { source: "protokoll", protoNr: 133 },
  ...extra,
});
const tmpLog = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "einfo-aufglog-")), "Aufg_log_S4.csv");
const angelegt = (file, id) => {
  const a = AUFG_HEADERS.indexOf("Aktion"), i = AUFG_HEADERS.indexOf("ID");
  return parseCsvRecords(fs.readFileSync(file, "utf8")).filter((r) => r[i] === id && r[a] === "Angelegt").length;
};

test("ensureCreateRowInAufgLog: fehlende Angelegt-Zeile wird genau einmal nachgetragen", async () => {
  const log = tmpLog();
  const c = card();
  assert.equal(await ensureCreateRowInAufgLog(log, c, { role: "MS", user: "MS1" }), true);
  assert.equal(await ensureCreateRowInAufgLog(log, c, { role: "MS", user: "MS1" }), false);
  assert.equal(angelegt(log, c.id), 1);
});

test("ensureCreateRowInAufgLog: spätere Zeile derselben Karte zählt nicht als Anlage", async () => {
  const log = tmpLog();
  const c = card();
  // nur eine Statuswechsel-Zeile mit der ID vorhanden
  fs.writeFileSync(log, "﻿" + AUFG_HEADERS.join(";") + "\r\n" +
    `20.11.2026  16:00:00;S4;S4;Status geändert;x;;S4;Neu;In Bearbeitung;;;${c.id}\r\n`, "utf8");
  assert.equal(await ensureCreateRowInAufgLog(log, c, { role: "MS", user: "MS1" }), true);
  assert.equal(angelegt(log, c.id), 1);
});
