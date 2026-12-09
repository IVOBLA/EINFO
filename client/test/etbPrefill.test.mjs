// „Ins ETB übernehmen“: Vorbelegung aus Meldung und Einsatzstelle
import { test } from "node:test";
import assert from "node:assert/strict";
import { protocolEtbPrefill, incidentEtbPrefill, protocolEventTime } from "../src/utils/etbPrefill.js";

test("Meldung: Betreff + Information, Richtung, Absender, Ereigniszeit", () => {
  const p = protocolEtbPrefill({
    datum: "2026-12-09", zeit: "09:49", betreff: "Sandsäcke", information: "200 Stück zur Tiebelbrücke",
    uebermittlungsart: { richtung: "ein", kanalNr: "Funk" }, anvon: { richtung: "von", name: "FF Feldkirchen" },
  });
  assert.equal(p.direction, "ein");
  assert.equal(p.address, "FF Feldkirchen");
  assert.equal(p.information, "Sandsäcke\n200 Stück zur Tiebelbrücke");
  assert.equal(p.eventTime.getFullYear(), 2026);
  assert.deepEqual([p.eventTime.getMonth(), p.eventTime.getDate(), p.eventTime.getHours(), p.eventTime.getMinutes()], [11, 9, 9, 49]);
});

test("Meldung: Ausgang mit Empfänger, sonst ergeht an; Intern ohne Adresse", () => {
  assert.equal(protocolEtbPrefill({ uebermittlungsart: { richtung: "aus" }, anvon: { name: "BH Feldkirchen" }, information: "x" }).address, "BH Feldkirchen");
  assert.equal(protocolEtbPrefill({ uebermittlungsart: { richtung: "aus" }, anvon: { name: "" }, ergehtAn: ["S2", "S4"], information: "x" }).address, "S2, S4");
  const intern = protocolEtbPrefill({ uebermittlungsart: { richtung: "intern" }, anvon: { name: "S2" }, information: "x", betreff: "x" });
  assert.deepEqual([intern.direction, intern.address, intern.information], ["intern", "", "x"], "gleicher Betreff/Text nur einmal");
  assert.equal(protocolEtbPrefill({}).direction, "intern");
});

test("Ereigniszeit: beide Datumsformate, ohne Uhrzeit oder ungültig = keine", () => {
  assert.ok(protocolEventTime("09.12.2026", "07:05") instanceof Date);
  assert.equal(protocolEventTime("2026-12-09", ""), null);
  assert.equal(protocolEventTime("31.02.2026", "10:00"), null);
  assert.equal(protocolEventTime("", "10:00"), null);
});

test("Einsatzstelle: Typ – Titel, Adresse; Notiz als Anmerkung", () => {
  const p = incidentEtbPrefill({ typ: "T1", content: "Baum auf Straße", ort: "Feldkirchen, Hauptplatz 1", description: "Zufahrt gesperrt" });
  assert.deepEqual(p, { direction: "intern", address: "", information: "T1 – Baum auf Straße, Feldkirchen, Hauptplatz 1", notes: "Zufahrt gesperrt" });
});
