import test from "node:test";
import assert from "node:assert/strict";
import { isProtocolCoreFieldPath, msCanEditCoreFields, msCanCompleteChannel, isChannelOnlyChange } from "../utils/protocolCoreEdit.mjs";

test("Inhaltsfelder werden erkannt", () => {
  for (const p of ["datum", "zeit", "infoTyp", "anvon", "information", "uebermittlungsart.kanalNr", "uebermittlungsart.richtung"])
    assert.equal(isProtocolCoreFieldPath(p), true, p);
  for (const p of ["ergehtAn", "massnahmen.0.massnahme", "prioritaet", "zu"])
    assert.equal(isProtocolCoreFieldPath(p), false, p);
});

test("MS darf bis zum 1. Druck / Erledigt / Bestätigung ändern", () => {
  assert.equal(msCanEditCoreFields({ printCount: 0 }), true);
  assert.equal(msCanEditCoreFields({ printCount: 0, otherRecipientConfirmation: { confirmed: false } }), true);
  assert.equal(msCanEditCoreFields({ printCount: 2 }), false);
  // Einzeldruck zur Vorlage beim LtStb sperrt nicht; Mehrkopien-Druck schon
  assert.equal(msCanEditCoreFields({ printCount: 0, history: [{ action: "create" }, { action: "print_single_non_ms" }] }), true);
  assert.equal(msCanEditCoreFields({ printCount: 0, history: [{ action: "create" }, { action: "print" }] }), false);
  assert.equal(msCanEditCoreFields({ printCount: 0, history: [{ action: "create" }, { action: "update" }] }), true);
  assert.equal(msCanEditCoreFields({ DuMeBest: true }), false);
  assert.equal(msCanEditCoreFields({ otherRecipientConfirmation: { confirmed: true } }), false);
  assert.equal(msCanEditCoreFields({ msManualLtStbConfirmation: { confirmed: true } }), false);
  assert.equal(msCanEditCoreFields({ directCommunication: { role: "S1" } }), false);
});

test("Meldestelle vervollständigt nur den Kanal bis Erledigt", () => {
  const prev = { uebermittlungsart: { kanalNr: "", ein: false, aus: true } };
  assert.equal(isChannelOnlyChange(prev, { uebermittlungsart: { kanalNr: "Telefon", ein: false, aus: true } }), true);
  assert.equal(isChannelOnlyChange(prev, { uebermittlungsart: { kanalNr: "Telefon", ein: true, aus: false } }), false);
  assert.equal(isChannelOnlyChange(prev, { uebermittlungsart: { kanalNr: "", ein: false, aus: true } }), false);
  // ein eingetragener Kanal wird nicht überschrieben
  assert.equal(isChannelOnlyChange({ uebermittlungsart: { kanalNr: "Funk" } }, { uebermittlungsart: { kanalNr: "Telefon" } }), false);
  assert.equal(msCanCompleteChannel({ otherRecipientConfirmation: { confirmed: true }, printCount: 3 }), true);
  assert.equal(msCanCompleteChannel({ DuMeBest: true }), false);
  assert.equal(msCanCompleteChannel({ directCommunication: { role: "S6" } }), false);
});
