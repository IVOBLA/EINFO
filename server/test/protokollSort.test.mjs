import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SORT,
  normalizeSort,
  nextSort,
  isDefaultSort,
  isPinnedPriority,
  sortProtocols,
  dateKey,
  timeKey,
} from "../../client/src/utils/protokollSort.js";

const p = (nr, extra = {}) => ({ nr, datum: "2026-11-19", zeit: "10:00", infoTyp: "Info", ...extra });
const nrs = (list) => list.map((x) => x.nr);

test("Standard: Protokollnummer absteigend (neueste zuerst)", () => {
  assert.deepEqual(DEFAULT_SORT, { key: "nr", dir: "desc" });
  assert.deepEqual(nrs(sortProtocols([p(1), p(3), p(2)], DEFAULT_SORT)), [3, 2, 1]);
});

test("Nr. aufsteigend; Nummern als Zahl, auch wenn als String gespeichert (10 > 9)", () => {
  const list = [p("10"), p("9"), p("100"), p(2)];
  assert.deepEqual(nrs(sortProtocols(list, { key: "nr", dir: "asc" })), [2, "9", "10", "100"]);
  assert.deepEqual(nrs(sortProtocols(list, { key: "nr", dir: "desc" })), ["100", "10", "9", 2]);
});

test("nextSort: gleiche Spalte kehrt um, neue Spalte beginnt aufsteigend, ungültig bleibt", () => {
  assert.deepEqual(nextSort(DEFAULT_SORT, "nr"), { key: "nr", dir: "asc" });
  assert.deepEqual(nextSort({ key: "nr", dir: "asc" }, "nr"), { key: "nr", dir: "desc" });
  assert.deepEqual(nextSort(DEFAULT_SORT, "von"), { key: "von", dir: "asc" });
  assert.deepEqual(nextSort(DEFAULT_SORT, "gibt-es-nicht"), DEFAULT_SORT);
});

test("normalizeSort: ungültige/fremde Werte (z. B. aus localStorage) -> Standard", () => {
  for (const bad of [null, undefined, "x", 5, {}, { key: "nr" }, { key: "foo", dir: "asc" }, { key: "nr", dir: "up" }]) {
    assert.deepEqual(normalizeSort(bad), DEFAULT_SORT);
  }
  assert.deepEqual(normalizeSort({ key: "datum", dir: "asc" }), { key: "datum", dir: "asc" });
  assert.equal(isDefaultSort(DEFAULT_SORT), true);
  assert.equal(isDefaultSort({ key: "nr", dir: "asc" }), false);
});

test("Priorität: nur bis zur Erledigung ganz oben (DuMeBest beendet die Fixierung)", () => {
  const list = [
    p(1),
    p(2, { prioritaet: true }),               // offen + prio -> oben
    p(3),
    p(4, { prioritaet: true, DuMeBest: true }), // erledigt + prio -> normal einsortiert
    p(5, { prioritaet: true }),               // offen + prio -> oben
  ];
  assert.equal(isPinnedPriority(list[1]), true);
  assert.equal(isPinnedPriority(list[3]), false);
  // Standard (Nr. absteigend): erst offene Priorität (5,2), dann der Rest normal (4,3,1)
  assert.deepEqual(nrs(sortProtocols(list, DEFAULT_SORT)), [5, 2, 4, 3, 1]);
  // gilt unabhängig von der gewählten Spalte/Richtung
  assert.deepEqual(nrs(sortProtocols(list, { key: "nr", dir: "asc" })), [2, 5, 1, 3, 4]);
  assert.deepEqual(nrs(sortProtocols(list, { key: "von", dir: "desc" })).slice(0, 2).sort(), [2, 5]);
});

test("Priorität: wird ein priorisiertes Protokoll erledigt, verliert es die Fixierung", () => {
  const open = [p(1), p(2, { prioritaet: true }), p(3)];
  assert.deepEqual(nrs(sortProtocols(open, DEFAULT_SORT)), [2, 3, 1]);
  const done = open.map((x) => (x.nr === 2 ? { ...x, DuMeBest: true } : x));
  assert.deepEqual(nrs(sortProtocols(done, DEFAULT_SORT)), [3, 2, 1]);
});

test("Datum: ISO und dd.mm.yyyy chronologisch, innerhalb gleichen Datums nach Uhrzeit", () => {
  const list = [
    p(1, { datum: "2026-11-19", zeit: "09:30" }),
    p(2, { datum: "18.11.2026", zeit: "23:00" }),
    p(3, { datum: "2026-11-19", zeit: "08:00" }),
    p(4, { datum: "01.12.26", zeit: "00:10" }),
  ];
  assert.deepEqual(nrs(sortProtocols(list, { key: "datum", dir: "asc" })), [2, 3, 1, 4]);
  assert.deepEqual(nrs(sortProtocols(list, { key: "datum", dir: "desc" })), [4, 1, 3, 2]);
});

test("Zeit: nach Uhrzeit (tagesübergreifend), bei gleicher Uhrzeit nach Datum", () => {
  const list = [
    p(1, { datum: "2026-11-19", zeit: "09:30" }),
    p(2, { datum: "2026-11-18", zeit: "09:30" }),
    p(3, { datum: "2026-11-20", zeit: "7:05" }),
    p(4, { datum: "2026-11-19", zeit: "0905" }),
  ];
  assert.deepEqual(nrs(sortProtocols(list, { key: "zeit", dir: "asc" })), [3, 4, 2, 1]);
});

test("Leere/ungültige Werte stehen immer am Ende - auch bei absteigender Sortierung", () => {
  const list = [p(1, { anvon: "S2" }), p(2, { anvon: "" }), p(3, { anvon: "LtStb" }), p(4, {})];
  assert.deepEqual(nrs(sortProtocols(list, { key: "von", dir: "asc" })), [3, 1, 4, 2]);
  assert.deepEqual(nrs(sortProtocols(list, { key: "von", dir: "desc" })), [1, 3, 4, 2]);
  const bad = [p(1, { datum: "Müll" }), p(2, { datum: "2026-01-01" })];
  assert.deepEqual(nrs(sortProtocols(bad, { key: "datum", dir: "asc" })), [2, 1]);
  assert.deepEqual(nrs(sortProtocols(bad, { key: "datum", dir: "desc" })), [2, 1]);
});

test("Texte: deutsche Sortierung, Groß-/Kleinschreibung egal, Zahlen natürlich", () => {
  const list = [
    p(1, { anvon: "Zugführer" }),
    p(2, { anvon: "ärzte" }),
    p(3, { anvon: "S10" }),
    p(4, { anvon: "S2" }),
    p(5, { anvon: "anton" }),
  ];
  assert.deepEqual(nrs(sortProtocols(list, { key: "von", dir: "asc" })), [5, 2, 4, 3, 1]);
});

test("Gleiche Werte: stabil nach Protokollnummer absteigend", () => {
  const list = [p(1, { infoTyp: "Info" }), p(2, { infoTyp: "Info" }), p(3, { infoTyp: "Auftrag" }), p(4, { infoTyp: "Info" })];
  assert.deepEqual(nrs(sortProtocols(list, { key: "typ", dir: "asc" })), [3, 4, 2, 1]);
  assert.deepEqual(nrs(sortProtocols(list, { key: "typ", dir: "desc" })), [4, 2, 1, 3]);
});

test("Kanal und Richtung", () => {
  const list = [
    p(1, { uebermittlungsart: { kanal: "Mail", ein: true } }),
    p(2, { uebermittlungsart: { kanalNr: "Funk", aus: true } }),
    p(3, { uebermittlungsart: { art: "Telefon", ein: true, aus: true } }),
  ];
  assert.deepEqual(nrs(sortProtocols(list, { key: "kanal", dir: "asc" })), [2, 1, 3]);
  // alphabetisch: "Ausgang" < "Eingang" < "Eingang / Ausgang"
  assert.deepEqual(nrs(sortProtocols(list, { key: "richtung", dir: "asc" })), [2, 1, 3]);
});

test("Status (✓): erledigt > durch LtStb bestätigt > offen", () => {
  const list = [
    p(1),
    p(2, { DuMeBest: true }),
    p(3, { otherRecipientConfirmation: { confirmed: true, byRole: "LTSTB" } }),
    p(4, { otherRecipientConfirmation: { confirmed: true, byRole: "S3" } }),
  ];
  assert.deepEqual(nrs(sortProtocols(list, { key: "done", dir: "desc" })), [2, 3, 4, 1]);
});

test("Druck: nutzt die von der Übersicht gelieferte Druckanzahl", () => {
  const list = [p(1, { printCount: 0 }), p(2, { printCount: 3 }), p(3, { printCount: 1 })];
  assert.deepEqual(nrs(sortProtocols(list, { key: "druck", dir: "desc" })), [2, 3, 1]);
  assert.deepEqual(nrs(sortProtocols(list, { key: "druck", dir: "asc" }, { printCount: (x) => 10 - x.nr })), [3, 2, 1]);
});

test("Robust: Originalliste bleibt unverändert, kaputte Eingaben stürzen nicht ab", () => {
  const list = [p(1), p(3), p(2)];
  const copy = JSON.parse(JSON.stringify(list));
  sortProtocols(list, { key: "nr", dir: "asc" });
  assert.deepEqual(list, copy);
  assert.deepEqual(sortProtocols(null, DEFAULT_SORT), []);
  assert.doesNotThrow(() => sortProtocols([null, undefined, {}, p(1)], { key: "von", dir: "asc" }));
  assert.equal(dateKey("31.12.2025"), 20251231);
  assert.equal(dateKey("1.2.26"), 20260201);
  assert.equal(dateKey("1.2.20261"), null, "5-stelliges Jahr ist ungültig");
  assert.equal(timeKey("24:00"), null);
});
