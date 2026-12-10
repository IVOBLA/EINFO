import test from "node:test";
import assert from "node:assert/strict";
import { meldestellePrintMode, isSavedIncoming } from "../src/utils/protocolPrintAccess.js";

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
