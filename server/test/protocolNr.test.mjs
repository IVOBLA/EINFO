import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseProtocolNr, maxProtocolNr, allocateNextNr, findDuplicateNrs } from "../utils/protocolNr.mjs";
import { withProtocolLock, readJsonArrayWithBackup, writeJsonWithBackup } from "../utils/atomicFile.mjs";

test("parseProtocolNr: Zahl, numerischer String, Varianten, Ungültiges", () => {
  assert.equal(parseProtocolNr({ nr: 7 }), 7);
  assert.equal(parseProtocolNr({ nr: " 12 " }), 12);
  assert.equal(parseProtocolNr({ NR: "5" }), 5);
  assert.equal(parseProtocolNr({ Nr: 3 }), 3);
  for (const bad of [{}, { nr: "" }, { nr: null }, { nr: "abc" }, { nr: 0 }, { nr: -2 }, { nr: 1.5 }, { nr: "12/3" }, null, undefined])
    assert.equal(parseProtocolNr(bad), null, JSON.stringify(bad));
});

test("allocateNextNr: leer, Lücken, gemischte Typen, Müll – immer höchste + 1", () => {
  assert.equal(allocateNextNr([]), 1);
  assert.equal(allocateNextNr(null), 1);
  assert.equal(allocateNextNr([{ nr: 1 }, { nr: 2 }, { nr: 3 }]), 4);
  assert.equal(allocateNextNr([{ nr: 1 }, { nr: 10 }]), 11, "Lücken werden nicht aufgefüllt");
  assert.equal(allocateNextNr([{ nr: "9" }, { nr: 4 }]), 10, "String-Nummern (Mail-Import) zählen mit");
  assert.equal(allocateNextNr([{ nr: "x" }, {}, null, { nr: 2 }]), 3);
  assert.equal(allocateNextNr([{ nr: 5 }, { nr: 5 }]), 6, "bei Dubletten trotzdem frei");
  assert.equal(maxProtocolNr([{ nr: 2 }, { nr: "8" }]), 8);
});

test("findDuplicateNrs meldet Dubletten (auch Zahl vs. String), ändert nichts", () => {
  const list = [{ nr: 1 }, { nr: "1" }, { nr: 2 }, { nr: 3 }, { nr: 3 }, { nr: 3 }];
  const copy = JSON.parse(JSON.stringify(list));
  assert.deepEqual(findDuplicateNrs(list), [{ nr: 1, count: 2 }, { nr: 3, count: 3 }]);
  assert.deepEqual(list, copy);
  assert.deepEqual(findDuplicateNrs([{ nr: 1 }, { nr: 2 }]), []);
});

test("Parallele Anlage unter Protokoll-Sperre ergibt lückenlose, eindeutige Nummern ohne Verlust", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "esas-nr-"));
  const file = path.join(dir, "protocol.json");
  await fs.writeFile(file, JSON.stringify([{ nr: 1 }, { nr: "2" }]));
  const append = (src) => withProtocolLock(file, async () => {
    const list = await readJsonArrayWithBackup(file, { restore: true });
    list.push({ nr: allocateNextNr(list), src });
    await writeJsonWithBackup(file, JSON.stringify(list, null, 2));
  });
  // Kanban-Server, Worker und Mail-Import simuliert: 3 x 20 gleichzeitige Anlagen
  await Promise.all(["server", "worker", "mail"].flatMap((s) => Array.from({ length: 20 }, () => append(s))));
  const list = JSON.parse(await fs.readFile(file, "utf8"));
  assert.equal(list.length, 62);
  assert.deepEqual(findDuplicateNrs(list), []);
  const nrs = list.map((x) => Number(x.nr)).sort((a, b) => a - b);
  assert.deepEqual(nrs, Array.from({ length: 62 }, (_, i) => i + 1));
});

test("Unsichere/riesige Nummern: keine Endlosschleife, Müllwerte werden ignoriert", () => {
  const big = Number.MAX_SAFE_INTEGER + 1; // 9007199254740992
  assert.equal(parseProtocolNr({ nr: big }), null);
  assert.equal(parseProtocolNr({ nr: String(big) }), null);
  assert.equal(parseProtocolNr({ nr: 1e300 }), null);
  assert.equal(allocateNextNr([{ nr: big }, { nr: 4 }]), 5);
  // Zahlenbereich wirklich erschöpft: klarer Fehler statt Endlosschleife
  assert.throws(() => allocateNextNr([{ nr: Number.MAX_SAFE_INTEGER }]), /erschöpft/);
});

test("Ungültiges Hauptfeld: gültige Variante Nr/NR wird verwendet (kein Dublette)", () => {
  assert.equal(parseProtocolNr({ nr: "", NR: 5 }), 5);
  assert.equal(parseProtocolNr({ nr: "abc", Nr: "7", NR: 9 }), 7);
  assert.equal(parseProtocolNr({ nr: 0, NR: 3 }), 3);
  assert.equal(allocateNextNr([{ nr: 1 }, { nr: 2 }, { nr: 3 }, { nr: 4 }, { nr: "", NR: 5 }]), 6);
});
