import test from "node:test";
import assert from "node:assert/strict";
import { meldestellePrintMode, isSavedIncoming, msMayCompleteChannel } from "../src/utils/protocolPrintAccess.js";

test("Eingang: Meldestelle darf vor Erledigt eine Kopie drucken", () => {
  const item = { DuMeBest: false, uebermittlungsart: { ein: true, aus: false } };
  assert.equal(meldestellePrintMode({ serverItem: item, isEditMode: true }), "single");
});

test("Eingang über richtung-Feld wird erkannt", () => {
  assert.equal(isSavedIncoming({ uebermittlungsart: { richtung: "ein" } }), true);
  assert.equal(isSavedIncoming({ uebermittlungsart: { richtung: "aus" } }), false);
  assert.equal(isSavedIncoming({}), false);
});

test("Ausgang: Druck bis Erledigt gesperrt", () => {
  const item = { DuMeBest: false, uebermittlungsart: { aus: true } };
  assert.equal(meldestellePrintMode({ serverItem: item, isEditMode: true }), "none");
});

test("Nach Erledigt: Mehrkopiendruck für Eingang und Ausgang", () => {
  for (const u of [{ ein: true }, { aus: true }]) {
    assert.equal(meldestellePrintMode({ serverItem: { DuMeBest: true, uebermittlungsart: u }, isEditMode: true }), "bundle");
  }
});

test("Neuer, ungespeicherter Eintrag: kein Druck", () => {
  assert.equal(meldestellePrintMode({ serverItem: null, isEditMode: false }), "none");
  assert.equal(meldestellePrintMode({ serverItem: { uebermittlungsart: { ein: true } }, isEditMode: false }), "none");
});

test("Meldestelle vervollständigt den Kanal bis Erledigt, nicht bei direkter Kommunikation", () => {
  const base = { isEditMode: true, isMeldestelle: true, directCommunication: false };
  assert.equal(msMayCompleteChannel({ ...base, serverItem: { DuMeBest: false, otherRecipientConfirmation: { confirmed: true } } }), true);
  assert.equal(msMayCompleteChannel({ ...base, serverItem: { DuMeBest: true } }), false);
  assert.equal(msMayCompleteChannel({ ...base, serverItem: {}, directCommunication: true }), false);
  assert.equal(msMayCompleteChannel({ ...base, isMeldestelle: false, serverItem: {} }), false);
  assert.equal(msMayCompleteChannel({ ...base, serverItem: { uebermittlungsart: { kanalNr: "Funk" } } }), false);
});

test("Verworfen: nur eine Kopie für die Ablage, Kanal gesperrt", () => {
  for (const u of [{ ein: true }, { aus: true }]) {
    const serverItem = { discarded: { by: "Huber" }, uebermittlungsart: u };
    assert.equal(meldestellePrintMode({ serverItem, isEditMode: true }), "single");
    assert.equal(msMayCompleteChannel({ isEditMode: true, isMeldestelle: true, directCommunication: false, serverItem }), false);
  }
});
