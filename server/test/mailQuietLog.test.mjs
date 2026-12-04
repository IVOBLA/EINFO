// Mail-Log: ruhige Läufe (nichts Neues) nur noch als eine Zeile höchstens alle quietLogMinutes
import test from "node:test";
import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const base = await fsp.mkdtemp(path.join(os.tmpdir(), "mail-quiet-"));
const mailDir = path.join(base, "inbox");
const logDir = path.join(base, "logs");
process.env.MAIL_LOG = "1";            // Logger liest die Umgebung beim Laden
process.env.KANBAN_LOG_DIR = logDir;
const { readAndEvaluateInbox: evaluateInbox, resetQuietMailLog } = await import("../utils/mailEvaluator.mjs");
import {createProcessedMailTracker} from "./fixtures/mailTracker.mjs";
const readAndEvaluateInbox=options=>evaluateInbox({...options,trackerFactory:createProcessedMailTracker});

const logLines = async () => {
  try { return (await fsp.readFile(path.join(logDir, "MAIL.log"), "utf8")).trim().split("\n").filter(Boolean); }
  catch { return []; }
};
const clearLog = () => fsp.rm(path.join(logDir, "MAIL.log"), { force: true });

test.after(() => fsp.rm(base, { recursive: true, force: true }));

test("Mail-Log: neue Mail ausführlich, danach ruhige Läufe kompakt und selten", async () => {
  await fsp.mkdir(mailDir, { recursive: true });
  await fsp.writeFile(path.join(mailDir, "20261202-0001.eml"), "Subject: Test\nFrom: a@b.at\n\nInhalt", "utf8");
  resetQuietMailLog();
  let t = Date.UTC(2026, 11, 2, 8, 0);
  const run = (opts = {}) => readAndEvaluateInbox({ mailDir, allowedFrom: [], deleteAfterRead: false, useImap: false, usePop3: false, now: () => t, ...opts });

  const r1 = await run();
  assert.equal(r1.mails.length, 1);
  let lines = await logLines();
  assert.ok(lines.some((l) => l.includes("Starte Inbox-Auswertung")));
  assert.ok(lines.some((l) => l.includes("Mail verarbeitet")));
  assert.ok(lines.some((l) => l.includes("Inbox-Auswertung abgeschlossen")));

  await clearLog();
  await run();                                   // nichts Neues: eine kompakte Zeile
  lines = await logLines();
  assert.equal(lines.length, 1);
  assert.match(lines[0], /Inbox geprüft – keine neuen Mails .*"bereitsVerarbeitet":1/);

  t += 10e3;
  await run();                                   // 10 s später: gar nichts
  t += 30 * 60e3;
  await run();                                   // 30 min: noch nichts
  assert.equal((await logLines()).length, 1);
  t += 31 * 60e3;
  await run();                                   // nach > 60 min: wieder eine Zeile
  assert.equal((await logLines()).length, 2);

  await clearLog();
  await run({ quietLogMinutes: 0 });             // 0 = ausführlich wie bisher
  lines = await logLines();
  assert.ok(lines.some((l) => l.includes("Mail übersprungen")));
  assert.ok(lines.some((l) => l.includes("Inbox-Auswertung abgeschlossen")));
});
